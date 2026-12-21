export function observeNoticeLifecycle(invalidate: () => void, restore: () => void) {
  const visibility = () => document.hidden ? invalidate() : restore();
  const events = [
    ["pagehide", invalidate], ["offline", invalidate], ["pageshow", restore], ["online", restore], ["focus", restore],
  ] as const;
  for (const [event, listener] of events) window.addEventListener(event, listener);
  document.addEventListener("visibilitychange", visibility);
  return () => {
    for (const [event, listener] of events) window.removeEventListener(event, listener);
    document.removeEventListener("visibilitychange", visibility);
  };
}
