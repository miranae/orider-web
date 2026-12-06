/** In-memory invalidation only; never publish comment text, profile data or photo bytes. */
export function announceActivityContentChange(activityId: string, options?: { membershipMayChange?: boolean; groupRideId?: string | null; commentsOnly?: boolean }): void {
  const detail = { activityId, membershipMayChange: false, ...options };
  window.dispatchEvent(new CustomEvent("orider:activity-content-changed", { detail }));
}
