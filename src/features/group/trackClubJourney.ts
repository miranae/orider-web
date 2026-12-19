import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { track, trackEmbedded } from "../../services/analytics";

export function trackClubJourney(services: FirebaseServices, event: string, params?: Record<string, unknown>): void {
  const origin = window.location.origin;
  const context = { ...params, page_location: origin, page_referrer: origin, page_title: "ORider" };
  if (services.scope === "embedded") {
    void trackEmbedded(services.functions.app, event, context).catch(() => {});
  } else {
    track(event, context);
  }
}
