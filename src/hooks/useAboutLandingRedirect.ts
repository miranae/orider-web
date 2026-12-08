import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { logClientError } from "../services/errorLogger";
import { stripLangPrefix } from "../i18n/detector";
import { getInitialUrl } from "../services/initialUrl";
import { ABOUT_SEEN_KEY, aboutLandingTarget } from "../utils/aboutLandingRedirect";

/**
 * Whether a static about page already ran in this tab. When session storage is blocked the answer
 * is unknown: log it and report true, so a visitor without Referer is never bounced back.
 */
export function readAboutSeen(): boolean {
  try {
    return window.sessionStorage.getItem(ABOUT_SEEN_KEY) === "1";
  } catch (err) {
    logClientError("useAboutLandingRedirect.readAboutSeen", err);
    return true;
  }
}

/** Decided once per document: later in-app visits to the home never redirect. */
let landingDecided = false;

/** Replaces the home with the static about page for signed-out visitors who land on it from outside. */
export function useAboutLandingRedirect(): void {
  const { user, loading: authLoading } = useAuth();
  const location = useLocation();
  useEffect(() => {
    if (landingDecided || authLoading) return;
    landingDecided = true;
    const target = aboutLandingTarget({
      lang: location.pathname.split("/")[1] ?? "",
      path: stripLangPrefix(location.pathname),
      search: location.search,
      landingUrl: getInitialUrl(),
      currentUrl: window.location.href,
      referrer: document.referrer,
      authLoading,
      signedIn: Boolean(user),
      aboutSeen: readAboutSeen(),
    });
    // Full document load: the about page is a static file, not an SPA route.
    if (target) window.location.replace(target);
  }, [authLoading, user, location.pathname, location.search]);
}
