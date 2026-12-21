import { logClientError } from "./errorLogger";
import { httpsCallable } from "firebase/functions";
import type { z } from "zod";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import {
  detailSchema, groupIdSchema, noticeIdSchema, noticeListSchema, publicNoticeSchema, receiptSchema,
  departureDetailSchema, departureListSchema, departureReceiptSchema,
  type DepartureCursor, type DepartureDecisionInput, type NoticeContent, type NoticeCursor,
} from "../features/external-meeting-notices/contract";
import { externalNoticeDepartureEnabled, externalNoticesEnabled } from "../features/external-meeting-notices/paths";

type NoticeId = { noticeId: string };
type Write = { requestId: string };
type VersionedWrite = Write & NoticeId & { expectedVersion: number };
type Confirmed = { publishConfirmed: true };

type DepartureWrite = VersionedWrite & { expectedDecisionVersion: number; expectedDelegationVersion: number };
type DepartureWrites = {
  setExternalNoticeDelegate: DepartureWrite & { delegateUid: string; allowCancel: boolean };
  clearExternalNoticeDelegate: DepartureWrite;
  decideExternalNoticeDeparture: DepartureWrite & DepartureDecisionInput;
};
export type DepartureRequest = {
  [K in keyof DepartureWrites]: { route: K; input: DepartureWrites[K] };
}[keyof DepartureWrites];

type Requests = DepartureWrites & {
  getExternalNoticeDeparture: NoticeId;
  listMyDelegatedExternalNotices: { groupId: string; cursor?: DepartureCursor };
  publishExternalNotice: Write & Confirmed & { groupId: string; content: NoticeContent };
  updateExternalNotice: VersionedWrite & Confirmed & { content: NoticeContent | { decision: "cancelled" } };
  revokeExternalNotice: VersionedWrite;
  listMyExternalNotices: { groupId: string; cursor?: NoticeCursor };
  getMyExternalNotice: NoticeId;
  getPublicExternalNotice: NoticeId;
};

const responses = {
  getExternalNoticeDeparture: departureDetailSchema,
  listMyDelegatedExternalNotices: departureListSchema,
  setExternalNoticeDelegate: departureReceiptSchema,
  clearExternalNoticeDelegate: departureReceiptSchema,
  decideExternalNoticeDeparture: departureReceiptSchema,
  publishExternalNotice: receiptSchema,
  updateExternalNotice: receiptSchema,
  revokeExternalNotice: receiptSchema,
  listMyExternalNotices: noticeListSchema,
  getMyExternalNotice: detailSchema,
  getPublicExternalNotice: publicNoticeSchema,
};

export async function callExternalNotice<K extends keyof Requests>(
  services: FirebaseServices, route: K, input: Requests[K],
): Promise<z.output<(typeof responses)[K]>> {
  if (!externalNoticesEnabled() || services.scope === "embedded") throw new Error("notice_disabled");
  if (["getExternalNoticeDeparture", "listMyDelegatedExternalNotices", "setExternalNoticeDelegate",
    "clearExternalNoticeDelegate", "decideExternalNoticeDeparture"].includes(route) && !externalNoticeDepartureEnabled()) {
    throw new Error("notice_departure_disabled");
  }
  if ("noticeId" in input) noticeIdSchema.parse(input.noticeId);
  if ("groupId" in input) groupIdSchema.parse(input.groupId);
  const viewer = services.auth.currentUser;
  const isPublic = route === "getPublicExternalNotice";
  if (!isPublic && (!viewer || viewer.isAnonymous)) throw new Error("notice_session_required");
  let phase = "app-check";
  try {
    if (!isPublic) await services.ensureAppCheckReady();
    if (!isPublic && viewer !== services.auth.currentUser) throw new Error("notice_session_changed");
    phase = "request";
    const { data } = await httpsCallable<Requests[K], unknown>(services.functions, route, { timeout: 15_000 })(input);
    if (!isPublic && viewer !== services.auth.currentUser) throw new Error("notice_session_changed");
    phase = "response";
    return responses[route].parse(data) as z.output<(typeof responses)[K]>;
  } catch (error) {
    const code = noticeErrorCode(error);
    const expected = ["functions/not-found", "functions/permission-denied", "functions/unauthenticated",
      "functions/aborted", "functions/already-exists", "functions/failed-precondition", "functions/invalid-argument",
      "functions/resource-exhausted"];
    if (!expected.some(value => value === code) && viewer === services.auth.currentUser) {
      const reason = ["functions/internal", "functions/unavailable", "functions/deadline-exceeded",
        "functions/network-request-failed"].find(value => value === code) ?? "unexpected";
      // Do not pass SDK errors, response objects or URLs to diagnostics.
      logClientError("externalNotice", new Error(`${route}/${phase}/${reason}`), { route, phase, reason }, services, viewer);
    }
    throw error;
  }
}

export function noticeErrorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}
