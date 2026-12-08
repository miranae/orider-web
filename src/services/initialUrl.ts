/**
 * The address the tab opened with, read before boot code rewrites it.
 *
 * main.tsx calls captureInitialUrl() before its stash helpers strip handoff codes, meeting
 * invites and impersonation tokens from the URL, so later readers of window.location cannot
 * tell that the visit carried them. It is an explicit call, not an import side effect: the
 * bundler moves side-effect-free modules into the lazy chunks that use them.
 */
let initialUrl: string | null = null;

export function captureInitialUrl(): void {
  if (initialUrl === null && typeof window !== "undefined") initialUrl = window.location.href;
}

export function getInitialUrl(): string | null {
  return initialUrl;
}
