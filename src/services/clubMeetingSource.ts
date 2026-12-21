import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from "firebase/functions";
import { parseTour08Source } from "@shared/tour08MeetingSource";
import { z } from "zod";
import { LARA_CAFE_ID, laraArticleFromUrl } from "@shared/laraMeetingSource";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { getRuntimeConfig, isEmulatorRuntime, isFunctionsGatewayRuntime } from "./runtimeConfig";

import { sourceApplyResult, sourceComparison, type SourceApplyRequest, type SourceReviewTarget } from "./clubMeetingSourceReview";

const id = z.string().regex(/^[1-9]\d{0,15}$/);
const date = z.string().date();
const instant = z.string().datetime({ offset: true });
const reservationStatus = z.enum(["open", "closed", "unknown"]);
const lara = z.object({ kind: z.literal("lara"), cafeId: z.literal(LARA_CAFE_ID), articleId: id, url: z.string() })
  .refine(source => laraArticleFromUrl(source.url) === source.articleId);
const tourProduct = z.object({
  kind: z.literal("tour08"), goodsNum: id,
  url: z.string().refine(value => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    return url.origin === "https://www.tour08.co.kr" && !url.username && !url.password &&
      url.pathname === "/home/goods_view/index.asp";
  }),
});
const sourceDraft = z.object({
  result: z.literal("draft"),
  source: z.union([lara, tourProduct.extend({ selNum: id })]),
  snapshot: z.object({
    schemaVersion: z.literal(1),
    checkedAt: instant,
    fields: z.object({
      title: z.string().optional(),
      dates: z.array(date).optional(),
      startsAt: instant.optional(),
      endsAt: instant.optional(),
      meetingPlace: z.string().optional(),
      courseSummary: z.string().optional(),
      scheduleStatus: z.literal("cancellation_reported").optional(),
      reservationStatus,
    }),
  }),
  freshness: z.enum(["fresh", "stale"]),
  warnings: z.array(z.string()),
});
const eventId = z.string().regex(/^[\w-]{1,128}$/);
const eventStatus = z.enum(["OPEN", "LIVE", "CANCELLED", "FINISHED"]);
const existing = z.object({ result: z.literal("existing"), eventId, status: eventStatus });
const saved = z.discriminatedUnion("result", [existing, z.object({ result: z.literal("created"), eventId })]);

const response = z.discriminatedUnion("result", [
  sourceDraft,
  existing,
  z.object({
    result: z.literal("selection_required"),
    source: tourProduct,
    title: z.string(),
    checkedAt: instant,
    departures: z.array(z.object({ selNum: id, date, reservationStatus })),
  }),
  z.object({ result: z.literal("unavailable"), reason: z.enum(["ACCESS_DENIED", "SOURCE_MISSING", "FORMAT_CHANGED", "UPSTREAM_FAILURE", "RESPONSE_TOO_LARGE", "SELECTION_UNVERIFIED"]), retryable: z.boolean(), manualCompletion: z.boolean() }),
]);

export type MeetingSourceDraft = z.infer<typeof sourceDraft>;
export type MeetingSourceResponse = z.infer<typeof response>;

export function parseMeetingSourceResponse(value: unknown): MeetingSourceResponse {
  return response.parse(value);
}

const emulatorClients = new WeakSet<Functions>();

type SourceRequest = { groupId: string; url: string; selNum?: string };

type SourceServices = Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady" | "isSessionApproved">;

async function callSource<Request>(name: string, request: Request, services: SourceServices): Promise<unknown> {
  const viewer = services.auth.currentUser;
  if (!viewer || viewer.isAnonymous || services.isSessionApproved?.(viewer) === false) throw new Error("membership_required");
  const assertViewer = () => {
    if (services.auth.currentUser !== viewer || services.isSessionApproved?.(viewer) === false) throw new Error("account_changed");
  };
  await services.ensureAppCheckReady();
  assertViewer();
  const functions = isFunctionsGatewayRuntime(getRuntimeConfig())
    ? services.functions : getFunctions(services.functions.app, "asia-northeast3");
  if (isEmulatorRuntime() && functions !== services.functions && !emulatorClients.has(functions)) {
    connectFunctionsEmulator(functions, "localhost", Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001));
    emulatorClients.add(functions);
  }
  try {
    const { data } = await httpsCallable<Request, unknown>(functions, name, { timeout: 125_000 })(request);
    assertViewer();
    return data;
  } catch (error) {
    assertViewer();
    throw error;
  }
}

export type CreateMeetingFromSourceRequest = SourceRequest & {
  requestId: string;
  sourceKey: string;
  selectedDate: string;
  meeting: { date: string; capacity?: number | null };
} & ({ registrationMode: "external" } | {
  registrationMode: "direct";
  confirmNoExternalRegistration: true;
});

export async function createClubMeetingFromSource(request: CreateMeetingFromSourceRequest, services: SourceServices) {
  const laraId = laraArticleFromUrl(request.url);
  const tour = parseTour08Source(request.url);
  const tourValid = tour && request.url === tour.url && request.selNum && id.safeParse(request.selNum).success &&
    request.sourceKey === `tour08:${tour.goodsNum}:${request.selNum}` && request.registrationMode === "external" &&
    !("confirmNoExternalRegistration" in request);
  const sourceValid = laraId
    ? request.sourceKey === `lara:${LARA_CAFE_ID}:${laraId}` && request.selNum === undefined
    : tourValid;
  const selected = date.safeParse(request.selectedDate);
  const modeValid = request.registrationMode === "direct"
    ? request.confirmNoExternalRegistration === true && Number.isInteger(request.meeting.capacity) &&
      (request.meeting.capacity ?? 0) >= 1 && (request.meeting.capacity ?? 0) <= 200
    : request.registrationMode === "external" && !("capacity" in request.meeting);
  if (!selected.success || request.selectedDate !== request.meeting.date || !modeValid ||
      !sourceValid) {
    throw Object.assign(new Error("meeting_source_invalid_request"), { code: "invalid-argument" });
  }
  return saved.parse(await callSource("createClubMeetingFromSource", request, services));
}

export async function getClubMeetingSourceDraft(request: SourceRequest, services: SourceServices): Promise<MeetingSourceResponse> {
  const result = parseMeetingSourceResponse(await callSource("getClubMeetingSourceDraft", request, services));
  if (result.result === "draft" || result.result === "selection_required") {
    const { source } = result;
    const requested = new URL(request.url);
    const matches = source.kind === "lara"
      ? request.selNum === undefined && source.articleId === laraArticleFromUrl(request.url)
      : requested.origin === new URL(source.url).origin &&
        String(Number(requested.searchParams.get("goodsNum"))) === source.goodsNum &&
        (result.result === "selection_required" ? request.selNum === undefined
          : "selNum" in source && String(Number(request.selNum)) === source.selNum);
    if (!matches) throw new Error("meeting_source_mismatch");
  }
  return result;
}

export async function compareClubMeetingSource(request: SourceReviewTarget, services: SourceServices) {
  return sourceComparison.parse(await callSource("compareClubMeetingSource", request, services));
}

export async function applyClubMeetingSource(request: SourceApplyRequest, services: SourceServices) {
  return sourceApplyResult.parse(await callSource("applyClubMeetingSource", request, services));
}
