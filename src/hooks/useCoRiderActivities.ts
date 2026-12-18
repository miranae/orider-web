import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import type { Activity } from "@shared/types";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { activityMapWorldEndpoint, subscribeActivityMapSignals } from "../features/ride-world/activityMapSignalPool";
import { loadActivityDiscovery } from "../services/activityDiscovery";
import { logClientError } from "../services/errorLogger";
import { selectActualCoRiders } from "../utils/coRiders";
import { isPermissionDeniedError } from "../utils/firebaseErrors";

const EMPTY: Activity[] = [];
const MAX_ROSTERS = 4;
const MAX_REUSE_MS = 30_000;

type Roster = ReturnType<typeof createRoster>;
const rosters = new WeakMap<FirebaseServices, Map<string, Roster>>();
type Signal = { ready: boolean; stop(): void };
type Snapshot = { rows: Activity[]; expiresAt: number };

function createRoster(services: FirebaseServices, viewer: User, anchor: Activity, rideId: string, remove: () => void) {
  let alive = true, generation = 0, pending = false, queued = false, requestedAt = 0;
  let result: Snapshot | null = null, awaitingPermission: Snapshot | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const signedInAt = viewer.metadata?.lastSignInTime;
  const watchers = new Map<string, Signal>();
  const consumers = new Set<(value: Snapshot | null) => void>();
  const endpoint = activityMapWorldEndpoint(services.firestore.app?.options?.projectId, viewer);
  let worldIds = "", worldReady = !endpoint, worldDenied = false, stopWorld = () => {};
  const current = () => alive && services.auth.currentUser === viewer && viewer.metadata?.lastSignInTime === signedInAt
    && services.isSessionApproved?.(viewer) !== false;
  const publish = (snapshot: Snapshot | null) => {
    result = snapshot;
    for (const notify of consumers) notify(snapshot);
  };
  const retainable = () => !!result && result.expiresAt > Date.now() && worldReady && [...watchers.values()].every(signal => signal.ready);

  function invalidate(reload = true) {
    generation++;
    pending = false;
    awaitingPermission = null;
    publish(null);
    if (!reload || queued || !consumers.size) return;
    queued = true;
    queueMicrotask(() => { queued = false; if (consumers.size) load(); });
  }

  function observe(collection: string, id: string, lateBaseline = false) {
    const key = `${collection}/${id}`;
    if (watchers.has(key)) return;
    const signal: Signal = { ready: false, stop: () => {} };
    watchers.set(key, signal);
    let previous: number | undefined;
    signal.stop = onSnapshot(doc(services.firestore, collection, id), { includeMetadataChanges: true }, snapshot => {
      if (!current() || watchers.get(key) !== signal || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      const data = snapshot.data();
      const revision = data?.seq ?? 0;
      // Discovery supplies the peer IDs. A change known to have occurred while
      // that result was being obtained invalidates the first authorization too.
      const newer = previous === undefined && lateBaseline && (data?.changedAt?.toMillis?.() ?? 0) > requestedAt;
      const changed = previous !== undefined && previous !== revision;
      previous = revision;
      signal.ready = true;
      if (newer || changed) invalidate();
    }, () => { if (current() && watchers.get(key) === signal) { signal.ready = false; invalidate(false); } });
  }

  function observeWorld(ids: string[]) {
    const nextIds = [...ids].sort().join("|");
    if (!endpoint || worldIds === nextIds) return;
    worldIds = nextIds;
    worldReady = false;
    let deniedBefore = false;
    const previous = stopWorld;
    stopWorld = subscribeActivityMapSignals(services, viewer, endpoint, ids, (ready, _failed, denied, changed, fullyAllowed) => {
      if (!current() || worldIds !== nextIds) return;
      const missingAccess = !!denied || fullyAllowed === false;
      if (missingAccess) {
        worldReady = false;
        worldDenied = true;
        if (!deniedBefore || changed) invalidate();
        deniedBefore = true;
      } else if (ready && fullyAllowed) {
        // The anchor, viewer and authorized peers remain protected by their
        // Firestore signals while World reconnects.
        if (deniedBefore || changed) invalidate();
        worldReady = true;
        worldDenied = false;
        deniedBefore = false;
        if (awaitingPermission) {
          if (awaitingPermission.expiresAt > Date.now()) publish(awaitingPermission);
          awaitingPermission = null;
        }
      }
    }, true);
    previous();
  }

  function load() {
    if (!current() || pending || document.visibilityState === "hidden") return;
    pending = true;
    requestedAt = Date.now();
    const request = ++generation;
    void loadActivityDiscovery(services, { scope: "groupRide", rideId, anchorActivityId: anchor.id, limit: 20 }).then(page => {
      if (!current() || request !== generation) return;
      const rows = selectActualCoRiders(anchor, page.items, { serverVerifiedAnchorId: anchor.id });
      const observed = new Set([anchor.id, ...rows.map(activity => activity.id)]);
      for (const [key, signal] of watchers) {
        if (!key.startsWith("activity_map_viewer_signals/") && !observed.has(key.slice(key.indexOf("/") + 1))) {
          watchers.delete(key);
          signal.stop();
        }
      }
      for (const row of rows) observe("activity_map_signals", row.id, true);
      observeWorld([...observed]);
      if (request !== generation) return;
      const expiresAt = Math.min(requestedAt + MAX_REUSE_MS, page.expiresAt);
      const snapshot = { rows, expiresAt };
      if (worldDenied) awaitingPermission = snapshot;
      else publish(snapshot);
      clearTimeout(timer);
      timer = setTimeout(() => { if (!consumers.size) close(); }, Math.max(0, expiresAt - Date.now()));
    }).catch(error => {
      if (!current() || request !== generation) return;
      publish(null);
      if (!isPermissionDeniedError(error)) logClientError("ActivityPage.coRiders", error, { activityId: anchor.id }, services, viewer);
    }).finally(() => {
      if (request === generation) {
        pending = false;
        if (!consumers.size && !retainable()) close();
      }
    });
  }

  function changed(event: Event) {
    const detail = (event as CustomEvent<{ uid?: string; activityId?: string; targetUid?: string; groupRideId?: string | null; membershipMayChange?: boolean }>).detail;
    if (detail?.uid && detail.uid !== viewer.uid) return;
    if (event.type === "orider:activity-content-changed") {
      if (detail?.membershipMayChange === false || detail?.groupRideId && detail.groupRideId !== rideId) return;
      if (detail?.activityId && !detail.groupRideId && !detail.membershipMayChange
        && detail.activityId !== anchor.id && !result?.rows.some(row => row.id === detail.activityId)) return;
    }
    invalidate();
  }
  const visibility = () => {
    if (document.visibilityState !== "hidden" && consumers.size && !result && !awaitingPermission) load();
  };
  function close() {
    if (!alive) return;
    alive = false;
    clearTimeout(timer);
    publish(null);
    stopAuth();
    stopWorld();
    for (const signal of watchers.values()) signal.stop();
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("orider:activity-content-changed", changed);
    window.removeEventListener("orider:activity-safety-changed", changed);
    remove();
  }
  const stopAuth = onAuthStateChanged(services.auth, () => { if (!current()) queueMicrotask(close); });
  observe("activity_map_signals", anchor.id);
  observe("activity_map_viewer_signals", viewer.uid);
  observeWorld([anchor.id]);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("orider:activity-content-changed", changed);
  window.addEventListener("orider:activity-safety-changed", changed);

  return {
    current,
    get attached() { return consumers.size > 0; },
    close,
    subscribe(notify: (value: Snapshot | null) => void) {
      if (!consumers.size && !retainable()) publish(null);
      consumers.add(notify);
      notify(result);
      if (!result) load();
      return () => {
        consumers.delete(notify);
        if (!consumers.size && !pending && !retainable()) close();
      };
    },
  };
}

/** An anchored co-rider query is allowed only for the signed-in anchor owner. */
export function useCoRiderActivities(activity: Activity | null, isOwner: boolean) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const rideId = activity?.groupRideId;
  const key = isOwner && viewer && !viewer.isAnonymous && viewer.uid === activity?.userId && rideId && activity?.id
    ? JSON.stringify([viewer.uid, activity.id, rideId, activity.groupRideMatchState, activity.groupRideMatchVersion,
      activity.groupRideConfirmedPeerUserIds, activity.type, activity.startTime, activity.endTime, activity.summary?.ridingTimeMillis, activity.trainer])
    : null;
  const context = useMemo(() => ({ services, viewer, signedInAt, key }), [services, viewer, signedInAt, key]);
  const [value, setValue] = useState<{ context: typeof context; rows: Activity[] } | null>(null);

  useEffect(() => {
    if (!key || !viewer || !activity || !rideId || services.isSessionApproved?.(viewer) === false) return;
    const entries = rosters.get(services) ?? new Map<string, Roster>();
    rosters.set(services, entries);
    let existing = entries.get(key);
    if (existing && !existing.current()) { existing.close(); existing = undefined; }
    const roster: Roster = existing ?? createRoster(services, viewer, activity, rideId, () => {
      if (entries.get(key) === roster) entries.delete(key);
    });
    entries.delete(key);
    entries.set(key, roster);
    const unsubscribe = roster.subscribe(snapshot => setValue(snapshot ? { context, rows: snapshot.rows } : null));
    for (const entry of entries.values()) {
      if (entries.size <= MAX_ROSTERS) break;
      if (!entry.attached) entry.close();
    }
    return unsubscribe;
  // The key contains the anchor fields used for the authorized query and peer eligibility.
  }, [context]);

  return key && value?.context === context && services.isSessionApproved?.(viewer) !== false ? value.rows : EMPTY;
}
