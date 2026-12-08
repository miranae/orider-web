/**
 * Signed-out visitors who land on the home go to the static about page (public/<lang>/about/).
 *
 * Why: the home is a client-rendered app shell whose text never names the service, while the
 * about page is static, names it in its title and body, and carries canonical/hreflang. Search
 * engines render signed-out, so the redirect makes the about page the page they keep for the home.
 *
 * The redirect only fires for the first document of a tab that opened the bare home from outside.
 * It stays off for in-app navigation, for the about page's own "browse on the web" link, and for
 * returns from the sign-in handler, so nobody is bounced back and forth.
 */

/** Languages that ship a static about page under public/<lang>/about/. */
const ABOUT_PAGE_LANGS = new Set(["ko", "en"]);

/** A referrer that means "already inside Orider" (same site, about page, auth handler) — never redirect. */
function isInternalReferrer(referrer: string, currentUrl: string): boolean {
  let host: string;
  try {
    host = new URL(referrer).hostname;
  } catch {
    return false;
  }
  let currentHost: string | null = null;
  try {
    currentHost = new URL(currentUrl).hostname;
  } catch {
    currentHost = null;
  }
  return host === currentHost || host === "orider.co.kr" || host.endsWith(".orider.co.kr") || host.endsWith(".firebaseapp.com");
}

function normalizedPath(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    return path.length > 1 ? path.replace(/\/+$/, "") : path;
  } catch {
    return null;
  }
}

export interface AboutLandingInput {
  lang: string;
  /** Path without the language prefix; the home is "/". */
  path: string;
  search: string;
  /** URL of the document the tab first loaded (navigation timing entry), or null if unknown. */
  landingUrl: string | null;
  currentUrl: string;
  referrer: string;
  authLoading: boolean;
  /** Any Firebase user, anonymous guests included. */
  signedIn: boolean;
}

/** Returns the about page path to replace the current page with, or null to stay. */
export function aboutLandingTarget(input: AboutLandingInput): string | null {
  if (input.path !== "/" || input.search !== "") return null;
  if (!ABOUT_PAGE_LANGS.has(input.lang)) return null;
  if (input.authLoading || input.signedIn) return null;
  if (isInternalReferrer(input.referrer, input.currentUrl)) return null;
  if (input.landingUrl === null) return null;
  const landing = normalizedPath(input.landingUrl);
  // The bare root "/" reaches the home through the locale redirect, so it counts as landing on it.
  if (landing === null || (landing !== "/" && landing !== normalizedPath(input.currentUrl))) return null;
  return `/${input.lang}/about/`;
}

/** URL of the first document loaded in this tab, independent of later client-side navigation. */
export function readLandingUrl(): string | null {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") return null;
  const entry = performance.getEntriesByType("navigation")[0];
  return entry && typeof entry.name === "string" && entry.name !== "" ? entry.name : null;
}
