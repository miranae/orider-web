import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { track, trackEmbedded } from "../../services/analytics";

type Events = {
  view: { membership: "member" | "nonmember" | "signed_out" };
  attend_click: undefined;
  login_complete: undefined;
  join_complete: { route: "meeting_link" | "invite_code" | "public" };
  attendance_complete: undefined;
  share_click: { role: string; method: "copy" | "share" };
  app_open: { platform: "android" | "ios" };
};

export function meetingInviteEvent<K extends keyof Events>(
  services: FirebaseServices | null, event: K, ...args: Events[K] extends undefined ? [] : [Events[K]]
) {
  const name = `meeting_invite_${event}`;
  if (services?.scope === "embedded") {
    void trackEmbedded(services.functions.app, name, args[0] ?? {});
  } else {
    track(name, args[0]);
  }
}
