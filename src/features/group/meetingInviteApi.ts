import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { callApprovedEmbeddedMutation } from "../../embedded/callApprovedActivityRead";
import { logClientError } from "../../services/errorLogger";
import { formatMeetingInviteCode, parseMeetingToken } from "./meetingInviteEntry";

type Meeting = { groupId: string; meetingId: string };
type Credential =
  | { route: "public" }
  | { route: "meeting_link"; token: string }
  | { route: "invite_code"; code: string };

export type MeetingInviteSummary =
  | { status: "deleted" | "cancelled" | "finished" }
  | {
      status: "open" | "live";
      title: string;
      startTimeMs: number;
      clubName: string;
      course?: { venue?: "indoor" | "outdoor" | null; distanceKm?: number | null; elevationGainM?: number | null };
    };

export type MeetingJoinResult =
  | { membership: "active"; attendance: "attending" | "waiting" | "offered" }
  | { membership: "pending"; attendance: "pending_approval"; joinRequestId: string };

type Contract = {
  getClubMeetingInviteSummary: [Meeting, MeetingInviteSummary];
  createClubMeetingInvite: [Meeting, { token: string; expiresAtMs: number; useLimit: number }];
  joinGroupAndAttendMeeting: [Meeting & Credential & { requestId: string }, MeetingJoinResult];
};

export function meetingCredential(invite?: string): Credential {
  if (!invite) return { route: "public" };
  const token = parseMeetingToken(invite);
  return token ? { route: "meeting_link", token } : { route: "invite_code", code: formatMeetingInviteCode(invite) };
}

export async function callMeetingInvite<K extends keyof Contract>(
  services: FirebaseServices, route: K, input: Contract[K][0],
): Promise<Contract[K][1]> {
  const viewer = services.auth.currentUser;
  if (services.scope === "embedded") return callApprovedEmbeddedMutation(services, viewer, route, input);
  await services.ensureAppCheckReady();
  if (services.auth.currentUser !== viewer) throw new Error("account_changed");
  const { data } = await httpsCallable<Contract[K][0], Contract[K][1]>(
    services.functions, route, { timeout: 15_000 },
  )(input);
  return data;
}

export function meetingInviteErrorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}


const reportedCallableCodes = new Set([
  "functions/internal", "functions/unavailable", "functions/deadline-exceeded", "functions/unauthenticated",
  "functions/not-found", "functions/permission-denied", "functions/invalid-argument", "functions/resource-exhausted",
  "functions/network-request-failed", "functions/aborted", "functions/failed-precondition",
]);

export function reportMeetingInviteFailure(
  phase: "summary" | "join" | "issue" | "share" | "copy", error: unknown, services: FirebaseServices,
) {
  const code = meetingInviteErrorCode(error);
  const detail = typeof code === "string" && reportedCallableCodes.has(code) ? code
    : error instanceof DOMException && error.name === "NotAllowedError" ? "not-allowed" : "unexpected";
  logClientError("MeetingInvite", new Error(`meeting-invite-${phase}-${detail}`), { phase }, services);
}
