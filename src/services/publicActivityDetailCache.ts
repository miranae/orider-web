import { doc, onSnapshot } from "firebase/firestore";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { activityMapWorldEndpoint, subscribeActivityMapSignals } from "../features/ride-world/activityMapSignalPool";
import { discardPublicAthleteActivity } from "./publicAthleteReadCache";
import { revokeCachedNativeActivityPhoto } from "./nativeActivityPhotoCache";
import { isPermissionDeniedError } from "../utils/firebaseErrors";
import { logClientError } from "./errorLogger";
import type { PublicActivityDetail } from "./publicActivityDetail";

export const PUBLIC_ACCESS_VERIFIED_TTL_MS = 5 * 60_000;
const MAX_CACHED_DETAILS = 8;
const SIGNAL_BASELINE_WAIT_MS = 250;

type Viewer = FirebaseServices["auth"]["currentUser"];
export type PublicActivityReceipt = { detail: PublicActivityDetail; verifiedAt: number };
type Entry = {
  version: number;
  revokedAt?: number;
  receipt?: PublicActivityReceipt;
  reusableReceipt: boolean;
  pending?: { version: number; promise: Promise<PublicActivityReceipt> };
  listeners: Set<(change?: "revoked") => void>;
  stopSignals?: () => void;
  timeout?: ReturnType<typeof setTimeout>;
  watching: boolean;
  firestoreBaselinesNeeded: number;
  worldReady: boolean;
  worldDenied: boolean;
  baselineWaiters: Set<() => void>;
};
type Scope = {
  services: FirebaseServices;
  contextUid: string | null;
  viewer: Viewer;
  signedInAt: string | undefined;
  entries: Map<string, Entry>;
  stopAuth?: () => void;
};

const scopes = new WeakMap<FirebaseServices, Scope>();
const isFresh = ({ verifiedAt }: PublicActivityReceipt) => {
  const age = Date.now() - verifiedAt;
  return age >= 0 && age < PUBLIC_ACCESS_VERIFIED_TTL_MS;
};
const signalsReady = (entry: Entry) => entry.watching && !entry.firestoreBaselinesNeeded && entry.worldReady;
function releaseBaselineWaiters(entry: Entry) {
  for (const done of entry.baselineWaiters) done();
}
function waitForBaselines(entry: Entry) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); entry.baselineWaiters.delete(done); resolve(); };
    const timer = setTimeout(done, SIGNAL_BASELINE_WAIT_MS);
    entry.baselineWaiters.add(done);
  });
}
function isCurrent(scope: Scope) {
  const viewer = scope.services.auth.currentUser;
  return scopes.get(scope.services) === scope && viewer === scope.viewer && viewer?.metadata?.lastSignInTime === scope.signedInAt
    && (scope.services.scope === "embedded" ? scope.services.isSessionApproved?.(viewer) === true : scope.services.isSessionApproved?.(viewer) !== false);
}
function remove(scope: Scope, id: string, entry: Entry) {
  if (scope.entries.get(id) !== entry) return;
  scope.entries.delete(id);
  clearTimeout(entry.timeout);
  releaseBaselineWaiters(entry);
  entry.stopSignals?.();
}
export function clearPublicActivityDetails(services: FirebaseServices) {
  const scope = scopes.get(services);
  if (!scope) return;
  scopes.delete(services);
  scope.stopAuth?.();
  for (const [id, entry] of scope.entries) remove(scope, id, entry);
}
function trim(scope: Scope) {
  for (const [id, entry] of scope.entries) {
    if (scope.entries.size <= MAX_CACHED_DETAILS) break;
    if (!entry.pending && !entry.listeners.size) remove(scope, id, entry);
  }
}
function invalidate(entry: Entry, notify = true) {
  entry.version++;
  entry.receipt = undefined;
  if (notify) for (const listener of entry.listeners) listener();
}
export function forgetPublicActivityDetail(services: FirebaseServices, id: string, revoked = false) {
  const entry = scopes.get(services)?.entries.get(id);
  if (!entry || (revoked && entry.revokedAt === entry.version)) return;
  invalidate(entry, false);
  if (revoked) {
    entry.revokedAt = entry.version;
    revokeCachedNativeActivityPhoto(services, id);
    discardPublicAthleteActivity(services, id);
    for (const listener of entry.listeners) listener("revoked");
  }
}

function watchSignals(scope: Scope, id: string, entry: Entry) {
  const { services, viewer } = scope;
  const endpoint = activityMapWorldEndpoint(services.firestore.app?.options?.projectId, viewer);
  entry.worldReady = !endpoint;
  entry.firestoreBaselinesNeeded = viewer && !viewer.isAnonymous ? 2 : 1;
  const watch = (collection: string, key: string) => {
    let previous: number | undefined;
    return onSnapshot(doc(services.firestore, collection, key), { includeMetadataChanges: true }, snapshot => {
      if (!isCurrent(scope) || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      const revision = snapshot.data()?.seq ?? 0;
      if (previous === undefined) entry.firestoreBaselinesNeeded--;
      if (previous !== undefined && revision !== previous) invalidate(entry);
      previous = revision;
      if (signalsReady(entry)) releaseBaselineWaiters(entry);
    }, error => {
      if (!isCurrent(scope)) return;
      if (error) logClientError("publicActivityDetailCache.signal", error, { collection, activityId: id }, services);
      if (isPermissionDeniedError(error)) forgetPublicActivityDetail(services, id, true);
      entry.watching = false;
      releaseBaselineWaiters(entry);
    });
  };
  const stopActivity = watch("activity_map_signals", id);
  const stopViewer = viewer && !viewer.isAnonymous ? watch("activity_map_viewer_signals", viewer.uid) : undefined;
  const stopWorld = endpoint ? subscribeActivityMapSignals(services, viewer, endpoint, [id], (ready, _failed, denied, changed) => {
    if (!isCurrent(scope)) return;
    entry.worldReady = ready;
    if (denied) {
      if (!entry.worldDenied) {
        entry.worldDenied = true;
        forgetPublicActivityDetail(services, id, true);
      }
      releaseBaselineWaiters(entry);
    } else if (ready) {
      const accessRestored = entry.worldDenied;
      entry.worldDenied = false;
      if (accessRestored || changed) invalidate(entry);
      if (signalsReady(entry)) releaseBaselineWaiters(entry);
    }
  }) : undefined;
  const changed = (event: Event) => {
    if (!isCurrent(scope)) return;
    const detail = (event as CustomEvent<{ activityId?: string; uid?: string | null }>).detail;
    if (detail?.uid && detail.uid !== viewer?.uid) return;
    if (!detail?.activityId || detail.activityId === id) invalidate(entry);
  };
  window.addEventListener("orider:activity-content-changed", changed);
  window.addEventListener("orider:activity-safety-changed", changed);
  return () => {
    stopActivity(); stopViewer?.(); stopWorld?.();
    window.removeEventListener("orider:activity-content-changed", changed);
    window.removeEventListener("orider:activity-safety-changed", changed);
  };
}

function getEntry(services: FirebaseServices, id: string, contextUid: string | null): { scope: Scope; entry: Entry } {
  let scope = scopes.get(services);
  if (scope && (scope.contextUid !== contextUid || !isCurrent(scope))) { clearPublicActivityDetails(services); scope = undefined; }
  if (!scope) {
    const viewer = services.auth.currentUser;
    const created: Scope = { services, contextUid, viewer, signedInAt: viewer?.metadata?.lastSignInTime, entries: new Map() };
    scope = created;
    scopes.set(services, created);
    if (!isCurrent(created)) { clearPublicActivityDetails(services); throw Error("account_changed"); }
    created.stopAuth = services.auth.onAuthStateChanged?.(() => {
      if (scopes.get(services) === created && !isCurrent(created)) clearPublicActivityDetails(services);
    });
  }
  const existing = scope.entries.get(id);
  const entry: Entry = existing ?? {
    version: 0, listeners: new Set(), watching: true, reusableReceipt: false,
    firestoreBaselinesNeeded: 0, worldReady: false, worldDenied: false, baselineWaiters: new Set(),
  };
  scope.entries.delete(id);
  scope.entries.set(id, entry);
  if (!existing) entry.stopSignals = watchSignals(scope, id, entry);
  return { scope, entry };
}

export function subscribePublicActivityDetailChanges(services: FirebaseServices, id: string, listener: (change?: "revoked") => void, contextUid = services.auth.currentUser?.uid ?? null) {
  if (services.isSessionApproved?.(services.auth.currentUser) === false) return () => {};
  const { scope, entry } = getEntry(services, id, contextUid);
  entry.listeners.add(listener);
  if (entry.worldDenied || entry.revokedAt === entry.version) listener("revoked");
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size && !entry.pending && (!entry.receipt || !isFresh(entry.receipt))) remove(scope, id, entry);
    else trim(scope);
  };
}

function remember(scope: Scope, id: string, entry: Entry, receipt: PublicActivityReceipt, reusable: boolean) {
  entry.receipt = receipt;
  entry.reusableReceipt = reusable;
  clearTimeout(entry.timeout);
  entry.timeout = setTimeout(() => {
    entry.receipt = undefined;
    if (!entry.listeners.size && !entry.pending) remove(scope, id, entry);
  }, Math.max(0, receipt.verifiedAt + PUBLIC_ACCESS_VERIFIED_TTL_MS - Date.now()));
}

/** Use the last server-verified receipt without extending its lifetime on a revisit. */
export async function readPublicActivityDetail(
  services: FirebaseServices, id: string, load: () => Promise<PublicActivityDetail>,
  options: { force?: boolean; seed?: PublicActivityReceipt; handoff?: PublicActivityReceipt; contextUid?: string | null } = {},
): Promise<PublicActivityReceipt> {
  const contextUid = options.contextUid === undefined ? services.auth.currentUser?.uid ?? null : options.contextUid;
  const { scope, entry } = getEntry(services, id, contextUid);
  if (options.force) invalidate(entry, false);
  else if (entry.receipt && isFresh(entry.receipt)
    && (entry.receipt === options.handoff || (entry.reusableReceipt && entry.watching))) return entry.receipt;
  if (entry.pending?.version === entry.version) return entry.pending.promise;
  if (!options.force && options.seed && entry.version === 0 && isFresh(options.seed)) {
    remember(scope, id, entry, options.seed, false);
    trim(scope);
    return options.seed;
  }
  const version = entry.version;
  const promise = (async () => {
    try {
      if (!signalsReady(entry) && entry.watching) await waitForBaselines(entry);
      if (!isCurrent(scope)) throw Error("account_changed");
      if ((!options.force && entry.worldDenied) || (entry.revokedAt ?? 0) > version) throw Object.assign(new Error("activity_access_changed"), { code: "functions/permission-denied" });
      if (entry.version !== version) return readPublicActivityDetail(services, id, load, { contextUid });
      const reusable = signalsReady(entry);
      const detail = await load();
      if (!isCurrent(scope)) throw Error("account_changed");
      if ((!options.force && entry.worldDenied) || (entry.revokedAt ?? 0) > version) throw Object.assign(new Error("activity_access_changed"), { code: "functions/permission-denied" });
      if (entry.version !== version) return readPublicActivityDetail(services, id, load, { contextUid });
      if (options.force) {
        entry.worldDenied = false;
        entry.revokedAt = undefined;
      }
      const receipt = { detail, verifiedAt: Date.now() };
      remember(scope, id, entry, receipt, reusable && signalsReady(entry));
      return receipt;
    } finally {
      if (entry.pending?.version === version) entry.pending = undefined;
      if (!entry.receipt && !entry.pending && !entry.listeners.size && !entry.version) remove(scope, id, entry);
      trim(scope);
    }
  })();
  entry.pending = { version, promise };
  return promise;
}
