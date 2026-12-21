import { z } from "zod";
import { LARA_CAFE_ID, laraArticleId, laraArticleUrl } from "@shared/laraMeetingSource";
import { tour08ProductUrl } from "@shared/tour08MeetingSource";

export const manualFields = ["date", "time", "meetingPlace", "returnAt", "regroupPlace", "courseSummary"] as const;
export const reviewFields = [...manualFields, "title", "reservationStatus", "scheduleStatus"] as const;
const field = z.enum(reviewFields);
const action = z.enum(["apply", "keep"]);
const instant = z.string().datetime({ offset: true });
const revision = z.number().int().positive();
const versions = z.object({
  meetingRevision: revision,
  linkRevision: revision,
  comparisonToken: z.string().regex(/^[a-f0-9]{64}$/),
});
const origin = z.enum(["manual", "source"]);
const value = z.union([z.string(), z.array(z.string().date()).nonempty()]);
const item = z.object({
  current: z.string().nullable(),
  baseline: z.object({ value, origin, checkedAt: instant }).nullable(),
  candidate: z.object({ value: value.nullable(), origin: z.literal("source"), observedAt: instant.nullable(), confirmed: z.boolean() }),
  changed: z.boolean(),
  allowedActions: z.array(action),
  manualAllowed: z.boolean(),
});
const publicNotice = z.object({ linked: z.literal(false), noticeId: z.null() });
export const sourceComparison = versions.extend({
  items: z.object(Object.fromEntries(reviewFields.map(key => [key, item])) as Record<ReviewField, typeof item>),
  manual: z.object({ allowed: z.boolean(), reason: z.string() }),
  publicNotice,
});
export const sourceApplyResult = z.object({
  revision,
  linkRevision: revision,
  changes: z.array(z.object({ field, before: z.string().nullable(), after: z.string() })),
  baselineOnly: z.array(field),
  schedule: z.object({
    startChanged: z.boolean(),
    returnChanged: z.boolean(),
    scheduleRevision: z.number().int().nonnegative(),
    startsAt: z.object({ before: instant, after: instant }).optional(),
  }).refine(schedule => schedule.startChanged === !!schedule.startsAt),
  departure: z.object({ decisionReset: z.boolean(), delegateCleared: z.boolean() }),
  publicNotice,
});

const id = z.string().regex(/^[1-9]\d{0,15}$/);
const manualSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lara"), cafeId: z.literal(LARA_CAFE_ID), articleId: id }),
  z.object({ kind: z.literal("tour08"), goodsNum: id, selNum: id }),
]);
const target = z.object({
  contractVersion: z.literal(2),
  groupId: z.string(),
  eventId: z.string(),
  sourceKey: z.string(),
  url: z.string().url(),
  selNum: id.optional(),
});
const selection = z.discriminatedUnion("origin", [
  z.object({ origin: z.literal("source"), field, action, selectedDate: z.string().date().optional() }),
  z.object({ origin: z.literal("manual"), field: z.enum(manualFields), action, value: z.string().min(1).max(12000) }),
]);
export const sourceApplyRequest = target.merge(versions).extend({
  requestId: z.string().uuid(),
  selections: z.array(selection).min(1).max(reviewFields.length),
  manualSource: manualSource.optional(),
});

export type ReviewField = typeof reviewFields[number];
export type ManualField = typeof manualFields[number];
export type ReviewAction = z.infer<typeof action>;
export type SourceSelection = z.infer<typeof selection>;
export type SourceComparison = z.infer<typeof sourceComparison>;
export type SourceApplyResult = z.infer<typeof sourceApplyResult>;
export type SourceApplyRequest = z.infer<typeof sourceApplyRequest>;
export type SourceReviewTarget = z.infer<typeof target>;

export function sourceReviewTarget(groupId: string, eventId: string, sourceKey: string) {
  const [kind, first, second, extra] = sourceKey.split(":");
  if (!first || !second || extra !== undefined) return;
  const common = { contractVersion: 2 as const, groupId, eventId, sourceKey };
  if (kind === "lara" && first === LARA_CAFE_ID && laraArticleId(second) === second) {
    return { request: { ...common, url: laraArticleUrl(second) },
      manualSource: { kind, cafeId: LARA_CAFE_ID, articleId: second } } as const;
  }
  if (kind === "tour08" && id.safeParse(second).success && Number.isSafeInteger(Number(second))) {
    const url = tour08ProductUrl(first);
    if (url) return { request: { ...common, url, selNum: second },
      manualSource: { kind, goodsNum: first, selNum: second } } as const;
  }
}
