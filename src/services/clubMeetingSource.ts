import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from "firebase/functions";
import { z } from "zod";
import { LARA_CAFE_ID, laraArticleFromUrl } from "@shared/laraMeetingSource";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { getRuntimeConfig, isEmulatorRuntime, isFunctionsGatewayRuntime } from "./runtimeConfig";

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
const response = z.discriminatedUnion("result", [
  sourceDraft,
  z.object({ result: z.literal("existing"), eventId: z.string().regex(/^[\w-]{1,128}$/), status: z.enum(["OPEN", "LIVE", "CANCELLED", "FINISHED"]) }),
  z.object({
    result: z.literal("selection_required"),
    source: tourProduct,
    title: z.string(),
    checkedAt: instant,
    departures: z.array(z.object({ selNum: id, date, reservationStatus })),
  }),
  z.object({ result: z.literal("unavailable"), reason: z.string(), retryable: z.boolean(), manualCompletion: z.boolean() }),
]);

export type MeetingSourceDraft = z.infer<typeof sourceDraft>;
export type MeetingSourceResponse = z.infer<typeof response>;

export function parseMeetingSourceResponse(value: unknown): MeetingSourceResponse {
  return response.parse(value);
}

const emulatorClients = new WeakSet<Functions>();

type SourceRequest = { groupId: string; url: string; selNum?: string };

export async function getClubMeetingSourceDraft(
  request: SourceRequest,
  services: Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady">,
): Promise<MeetingSourceResponse> {
  const viewer = services.auth.currentUser;
  if (!viewer || viewer.isAnonymous) throw new Error("membership_required");
  const assertViewer = () => {
    if (services.auth.currentUser !== viewer) throw new Error("account_changed");
  };
  await services.ensureAppCheckReady();
  assertViewer();
  const functions = isFunctionsGatewayRuntime(getRuntimeConfig())
    ? services.functions : getFunctions(services.functions.app, "asia-northeast3");
  if (isEmulatorRuntime() && functions !== services.functions && !emulatorClients.has(functions)) {
    connectFunctionsEmulator(functions, "localhost", Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001));
    emulatorClients.add(functions);
  }
  const { data } = await httpsCallable<SourceRequest, unknown>(
    functions, "getClubMeetingSourceDraft", { timeout: 125_000 },
  )(request);
  assertViewer();
  const result = parseMeetingSourceResponse(data);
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
