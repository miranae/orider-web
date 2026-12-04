export const NAVIGATION_DEPTH_CAPABILITY = "embedded-nav-depth-v1";

/** BrowserRouter resumes the persisted index on reload unless the new document starts at zero. */
export function startEmbeddedNavigationHistory(history: History) {
  history.replaceState({ ...history.state, idx: 0 }, "");
}

export function embeddedNavigationDepth(history: History): number {
  const index: unknown = history.state?.idx;
  return typeof index === "number" && Number.isInteger(index) ? Math.min(50, Math.max(0, index)) : 0;
}
