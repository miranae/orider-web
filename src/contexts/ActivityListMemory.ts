import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { Activity } from "@shared/types";
import type { FirebaseServices } from "./FirebaseServicesContext";
import { subscribeActivityListInvalidation } from "../services/activityContentChanged";
import { readImpersonation, subscribeImpersonation } from "../services/impersonation";

type ListPage = { items: Activity[]; cursor: string | null; hasMore: boolean; expiresAt: number };
export type ActivityListSnapshot = ListPage & { from: number | null; firstPage?: ListPage | undefined };

const MAX_LISTS = 8;

export function createActivityListMemory(isCurrent = () => true) {
  const lists = new Map<string, ActivityListSnapshot>();
  const renderLimits = new Map<string, number>();
  const listeners = new Set<() => void>();
  let revision = 0;
  let loading = 0;
  return {
    read(key: string) {
      const snapshot = lists.get(key);
      if (!isCurrent() || !snapshot || snapshot.expiresAt <= Date.now()) {
        lists.delete(key);
        return undefined;
      }
      lists.delete(key);
      lists.set(key, snapshot);
      return snapshot;
    },
    save(key: string, snapshot: ActivityListSnapshot, generation: number) {
      if (!isCurrent() || generation !== revision || !Number.isFinite(snapshot.expiresAt) || snapshot.expiresAt <= Date.now()) return;
      lists.delete(key);
      lists.set(key, snapshot);
      if (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value!);
    },
    forget: (key: string) => { lists.delete(key); },
    renderLimit: (key: string) => renderLimits.get(key),
    saveRenderLimit(key: string, limit: number) {
      renderLimits.delete(key);
      renderLimits.set(key, limit);
      if (renderLimits.size > MAX_LISTS) renderLimits.delete(renderLimits.keys().next().value!);
    },
    /** 목록 조회를 시작할 때 부르고, 끝나면 돌려받은 함수를 부른다. */
    beginLoad() {
      loading++;
      let open = true;
      return () => {
        if (open) { open = false; loading--; }
      };
    },
    invalidate(activityId?: string) {
      // 조회 중인 응답에는 아직 저장 목록에 없는 활동이 들어 있을 수 있어, 그동안은 신호를 버리지 않는다.
      if (activityId && loading === 0 && ![...lists.values()].some(list => list.items.some(item => item.id === activityId))) return;
      lists.clear();
      revision++;
      for (const listener of listeners) listener();
    },
    revision: () => revision,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const ActivityListMemoryContext = createContext<ReturnType<typeof createActivityListMemory> | null>(null);
const noSubscription = () => () => {};
const zero = () => 0;

export function useActivityListMemory(enabled = true) {
  const context = useContext(ActivityListMemoryContext);
  const memory = enabled ? context : null;
  const revision = useSyncExternalStore(memory?.subscribe ?? noSubscription, memory?.revision ?? zero);
  return { memory, revision };
}

function delegationKey(uid: string | undefined) {
  const delegation = readImpersonation();
  if (delegation.status === "active" && delegation.state.targetUid === uid) return delegation.state.at;
  return delegation.status === "corrupt" ? "corrupt" : null;
}

export function useActivityListSession(services: FirebaseServices, user: FirebaseServices["auth"]["currentUser"]) {
  const delegation = useSyncExternalStore(subscribeImpersonation, () => delegationKey(user?.uid));
  const signedInAt = user?.metadata?.lastSignInTime;
  const memory = useMemo(() => createActivityListMemory(() =>
    services.auth.currentUser === user && user?.metadata?.lastSignInTime === signedInAt
    && services.isSessionApproved?.(user) !== false
    && delegationKey(user?.uid) === delegation
  ), [services, user, signedInAt, delegation]);
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ activityId?: string; membershipMayChange?: boolean; commentsOnly?: boolean }>).detail;
      if (detail?.commentsOnly && !detail.membershipMayChange) return;
      memory.invalidate(detail?.membershipMayChange ? undefined : detail?.activityId);
    };
    window.addEventListener("orider:activity-content-changed", changed);
    const unsubscribe = subscribeActivityListInvalidation((source, id) => {
      if (source === services) memory.invalidate(id);
    });
    return () => {
      window.removeEventListener("orider:activity-content-changed", changed);
      unsubscribe();
    };
  }, [services, memory]);
  return memory;
}
