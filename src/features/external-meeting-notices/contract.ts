import { z } from "zod";
import { normalizeExternalNoticeUrl } from "./sourceUrl";

export const groupIdSchema = z.string().regex(/^[\w-]{1,128}$/u);
export const noticeIdSchema = z.string().regex(/^[\w-]{43}$/u);
const version = z.number().int().positive();
const timestamp = z.number().int().min(-62135596800000).max(253402300799999);
const plainText = (max: number) => z.string().regex(/^[^<>\p{Cc}]+$/u).trim().min(1).max(max);

const noticeFields = z.object({
  title: plainText(100),
  placeText: plainText(200),
  startsAtMs: timestamp,
  decision: z.enum(["proceed", "pending", "postponed"]),
  registration: z.enum(["open", "closed"]),
  nextDecisionAtMs: timestamp.optional(),
  returnAtMs: timestamp.optional(),
  sourceUrl: z.string().transform((value, context) => {
    const normalized = normalizeExternalNoticeUrl(value);
    if (normalized) return normalized;
    context.addIssue({ code: "custom", message: "Invalid source URL" });
    return z.NEVER;
  }).optional(),
});

const validTimes = (value: z.input<typeof noticeFields>) =>
  (value.returnAtMs === undefined || value.returnAtMs > value.startsAtMs) &&
  (value.nextDecisionAtMs === undefined || value.decision !== "proceed");

export const noticeContentSchema = noticeFields.strict().refine(validTimes);
export const publicNoticeSchema = z.union([
  z.strictObject({ decision: z.literal("cancelled"), cancelledAtMs: timestamp }),
  noticeFields.extend({ updatedAtMs: timestamp }).strict().refine(validTimes),
]);
export const receiptSchema = z.strictObject({ noticeId: noticeIdSchema, version });
const commonSummary = z.object({
  ...receiptSchema.shape,
  groupId: groupIdSchema,
  updatedAtMs: timestamp,
  createdAtMs: timestamp,
  editable: z.boolean(),
});
const published = commonSummary.extend({ lifecycle: z.literal("published"), title: plainText(100) });
const cancelled = commonSummary.extend({ lifecycle: z.literal("cancelled"), cancelledAtMs: timestamp, editable: z.literal(false) });
const revoked = commonSummary.extend({ lifecycle: z.literal("revoked"), revokedAtMs: timestamp, editable: z.literal(false) });
export const detailSchema = z.discriminatedUnion("lifecycle", [
  published.extend({ content: noticeContentSchema }).strict(), cancelled.strict(), revoked.strict(),
]);
const cursor = z.strictObject({ updatedAtMs: timestamp, noticeId: noticeIdSchema });
export const noticeListSchema = z.strictObject({
  notices: z.array(z.discriminatedUnion("lifecycle", [published.strict(), cancelled.strict(), revoked.strict()])),
  nextCursor: cursor.nullable(),
});

export type NoticeContent = z.output<typeof noticeContentSchema>;
export type PublicNotice = z.output<typeof publicNoticeSchema>;
export type NoticeDetail = z.output<typeof detailSchema>;
export type NoticeList = z.output<typeof noticeListSchema>;
export type NoticeCursor = z.output<typeof cursor>;
export type NoticeReceipt = z.output<typeof receiptSchema>;

const departureVersion = z.number().int().nonnegative();
const departureAction = z.enum(["proceed", "pending", "cancel", "setDelegate", "clearDelegate"]);
export const departureReasonSchema = plainText(300);
export const departureReceiptSchema = z.strictObject({
  ...receiptSchema.shape,
  lifecycle: z.enum(["published", "cancelled", "revoked"]),
  decisionVersion: departureVersion,
  delegationVersion: departureVersion,
  decision: z.enum(["proceed", "pending", "postponed", "cancelled", "revoked"]),
  nextDecisionAtMs: timestamp.nullable(),
});
export const departureDetailSchema = departureReceiptSchema.extend({
  groupId: groupIdSchema,
  title: plainText(100).optional(),
  startsAtMs: timestamp.nullable(),
  allowedActions: z.array(departureAction),
  delegation: z.union([
    z.strictObject({ delegateUid: groupIdSchema, allowCancel: z.boolean(), expiresAtMs: timestamp }),
    z.strictObject({ assignedToMe: z.literal(true), expiresAtMs: timestamp }),
  ]).nullable(),
});
const departureCursorSchema = z.strictObject({ startsAtMs: timestamp, noticeId: noticeIdSchema });
export const departureListSchema = z.strictObject({
  notices: z.array(departureDetailSchema),
  nextCursor: departureCursorSchema.nullable(),
});

export type DepartureDetail = z.output<typeof departureDetailSchema>;
export type DepartureCursor = z.output<typeof departureCursorSchema>;
export type DepartureReceipt = z.output<typeof departureReceiptSchema>;
export type DepartureDecisionInput =
  | { decision: "proceed" }
  | { decision: "pending"; nextDecisionAtMs: number }
  | { decision: "cancelled"; reason: string };
