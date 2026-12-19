import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { User } from "firebase/auth";
import type { Activity } from "@shared/types";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadActivityDiscovery } from "../services/activityDiscovery";
import { logClientError } from "../services/errorLogger";

const MAX_PAGES = 10;
const EMPTY: Activity[] = [];
type Context = { services: FirebaseServices; rideId: string; user: User | null; revision: number };
type PageState = {
  context: Context; activities: Activity[]; cursor: string | null; pages: number;
  hiddenIds?: ReadonlySet<string>; blockedAuthors?: ReadonlySet<string>;
};
/** Bounded public observations; raw activity documents never enter the group view. */
export function useGroupRideActivities(rideId: string | undefined, user: User | null) {
  const services = useFirebaseServices();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<PageState | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const active = useRef<Context | null>(null);
  const pending = useRef(false);
  const current = state && state.context.rideId === rideId && state.context.services === services && state.context.user === user && state.context.revision === revision ? state : null;
  const onActivityChanged = useEffectEvent((event: Event) => {
    const { uid, activityId, targetUid, hidden, blocked, membershipMayChange, groupRideId } = (event as CustomEvent<{
      uid?: string; activityId?: string; targetUid?: string; hidden?: boolean; blocked?: boolean;
      membershipMayChange?: boolean; groupRideId?: string | null;
    }>).detail ?? {};
    if (uid && uid !== user?.uid) return;
    if (current && event.type === "orider:activity-safety-changed" && ((hidden && activityId) || (blocked && targetUid))) {
      setState(previous => {
        if (previous?.context !== current.context) return previous;
        const hiddenIds = hidden && activityId ? new Set([...(previous.hiddenIds ?? []), activityId]) : previous.hiddenIds;
        const blockedAuthors = blocked && targetUid ? new Set([...(previous.blockedAuthors ?? []), targetUid]) : previous.blockedAuthors;
        const activities = previous.activities.filter(activity => !hiddenIds?.has(activity.id) && !blockedAuthors?.has(activity.userId));
        return { ...previous, activities, hiddenIds, blockedAuthors };
      });
      return;
    }
    if (groupRideId && groupRideId !== rideId) return;
    // Comment and feed-photo metadata do not change this ride's roster or its stream-derived view.
    if (membershipMayChange === false) return;
    setRevision(value => value + 1);
  });
  useEffect(() => {
    const refresh = (event: Event) => onActivityChanged(event);
    window.addEventListener("orider:activity-content-changed", refresh);
    window.addEventListener("orider:activity-safety-changed", refresh);
    return () => {
      window.removeEventListener("orider:activity-content-changed", refresh);
      window.removeEventListener("orider:activity-safety-changed", refresh);
    };
  }, []);
  useEffect(() => {
    const context = rideId ? { services, rideId, user, revision } : null;
    active.current = context; pending.current = false;
    setState(null); setError(false); setBusy(!!context);
    if (!context) return;
    pending.current = true;
    void loadActivityDiscovery(services, { scope: "groupRide", rideId: context.rideId, limit: 20 }).then(page => {
      if (active.current !== context) return;
      setState({ context, activities: page.items, cursor: page.nextCursor, pages: 1 });
    }).catch(err => {
      if (active.current !== context) return;
      logClientError("useGroupRideActivities.load", err); setError(true);
    }).finally(() => { if (active.current === context) { pending.current = false; setBusy(false); } });
    return () => { if (active.current === context) active.current = null; };
  }, [rideId, user, services, revision]);
  /** 접근이 거부된 활동을 목록에서 뺀다. 이어서 읽는 페이지에서도 다시 넣지 않고, 새로고침하면 서버가 다시 판단한다. */
  const removeActivity = useCallback((activityId: string) => {
    setState(previous => previous && {
      ...previous,
      activities: previous.activities.filter(activity => activity.id !== activityId),
      hiddenIds: new Set([...(previous.hiddenIds ?? []), activityId]),
    });
  }, []);
  const loadMore = async () => {
    if (!current?.cursor || current.pages >= MAX_PAGES || pending.current || active.current !== current.context) return;
    const context = current.context;
    pending.current = true; setBusy(true); setError(false);
    try {
      const page = await loadActivityDiscovery(services, { scope: "groupRide", rideId: context.rideId, limit: 20, cursor: current.cursor });
      if (active.current !== context) return;
      setState(previous => {
        if (previous?.context !== context) return previous;
        const items = new Map(previous.activities.map(activity => [activity.id, activity]));
        page.items.forEach(activity => {
          if (!previous.hiddenIds?.has(activity.id) && !previous.blockedAuthors?.has(activity.userId)) items.set(activity.id, activity);
        });
        return { ...previous, activities: [...items.values()], cursor: page.nextCursor, pages: previous.pages + 1 };
      });
    } catch (err) {
      if (active.current !== context) return;
      logClientError("useGroupRideActivities.loadMore", err);
      const code = typeof err === "object" && err !== null && "code" in err ? String(err.code).replace(/^functions\//, "") : "";
      if (["permission-denied", "unauthenticated", "not-found", "failed-precondition"].includes(code) || err instanceof Error && err.message === "account_changed") setState(null);
      setError(true);
    } finally { if (active.current === context) { pending.current = false; setBusy(false); } }
  };
  return { context: current?.context ?? null, activities: current?.activities ?? EMPTY, loading: busy && !current, loadingMore: busy && !!current, error,
    hasMore: !!current?.cursor && current.pages < MAX_PAGES, limited: !!current?.cursor && current.pages >= MAX_PAGES,
    loadMore, removeActivity, refresh: () => setRevision(value => value + 1) };
}
