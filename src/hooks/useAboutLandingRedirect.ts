import { useEffect, useRef, useState } from "react";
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
export function useAboutLandingRedirect(replace = replaceDocument): boolean {
  const redirectStarted = useRef(false);
  const [stay, setStay] = useState(() => landingDecided);
  const { user, loading: authLoading } = useAuth();
  const location = useLocation();
  useEffect(() => {
    if (landingDecided || authLoading) return;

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
    if (target) {
      try {
        if (!redirectStarted.current) {
          redirectStarted.current = true;
          replace(target);
        }
        // replace() can return normally even if the visitor later stops
        // navigation. Restore the feed if this document is still active.
        const timer = window.setTimeout(() => {
          landingDecided = true;
          setStay(true);
        }, 8000);
        return () => window.clearTimeout(timer);
      } catch (err) {
        logClientError("useAboutLandingRedirect.replace", err);
      }
    }
    landingDecided = true;
    setStay(true);
  }, [authLoading, user, location.pathname, location.search, replace]);
  return stay || Boolean(user);
}

function replaceDocument(target: string) {
  window.location.replace(target);
}
