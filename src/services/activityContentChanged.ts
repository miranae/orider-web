import type { FirebaseServices } from "../contexts/FirebaseServicesContext";

/** In-memory invalidation only; never publish comment text, profile data or photo bytes. */
export function announceActivityContentChange(activityId: string, options?: { membershipMayChange?: boolean; groupRideId?: string | null; commentsOnly?: boolean }): void {
  const detail = { activityId, membershipMayChange: false, ...options };
  window.dispatchEvent(new CustomEvent("orider:activity-content-changed", { detail }));
}

type ListInvalidationListener = (services: FirebaseServices, activityId: string) => void;
const listInvalidationListeners = new Set<ListInvalidationListener>();

export function subscribeActivityListInvalidation(listener: ListInvalidationListener): () => void {
  listInvalidationListeners.add(listener);
  return () => { listInvalidationListeners.delete(listener); };
}

/** Forward existing detail permission and revision signals to retained lists. */
export function announceActivityListInvalidation(services: FirebaseServices, activityId: string): void {
  for (const listener of listInvalidationListeners) listener(services, activityId);
}
