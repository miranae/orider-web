import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { stripLangPrefix } from "../i18n/detector";
import { aboutLandingTarget, readLandingUrl } from "../utils/aboutLandingRedirect";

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
      landingUrl: readLandingUrl(),
      currentUrl: window.location.href,
      referrer: document.referrer,
      authLoading,
      signedIn: Boolean(user),
    });
    // Full document load: the about page is a static file, not an SPA route.
    if (target) window.location.replace(target);
  }, [authLoading, user, location.pathname, location.search]);
}
