import { meetingStartMs } from "../club-preparation/meetingSchedule";
import { noticeContentSchema, type NoticeContent } from "./contract";

export function koreaDateTime(ms: number) {
  // Format the wall clock independently of the editor's device timezone.
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export function parseKoreaDateTime(value: string) {
  const [date, time] = value.split("T");
  const ms = meetingStartMs(date ?? "", time ?? "");
  return Number.isFinite(ms) && koreaDateTime(ms) === value ? ms : NaN;
}

export function draftFromContent(content?: NoticeContent) {
  return {
    title: content?.title ?? "",
    placeText: content?.placeText ?? "",
    startsAt: content ? koreaDateTime(content.startsAtMs) : "",
    originalStart: content?.startsAtMs,
    decision: content?.decision ?? "pending",
    registration: content?.registration ?? "closed",
    nextDecisionAt: content?.nextDecisionAtMs !== undefined ? koreaDateTime(content.nextDecisionAtMs) : "",
    originalDecisionTime: content?.nextDecisionAtMs,
    returnAt: content?.returnAtMs !== undefined ? koreaDateTime(content.returnAtMs) : "",
    originalReturn: content?.returnAtMs,
    sourceUrl: content?.sourceUrl ?? "",
    includeDecisionTime: content?.nextDecisionAtMs !== undefined,
    includeReturn: content?.returnAtMs !== undefined,
    includeSource: content?.sourceUrl !== undefined,
  };
}

export type NoticeDraft = ReturnType<typeof draftFromContent>;

function draftTime(value: string, original?: number) {
  return original !== undefined && koreaDateTime(original) === value ? original : parseKoreaDateTime(value);
}

export function buildNoticeContent(draft: NoticeDraft, now = Date.now()) {
  const nextDecisionAtMs = draft.decision !== "proceed" && draft.includeDecisionTime
    ? draftTime(draft.nextDecisionAt, draft.originalDecisionTime) : undefined;
  const result = noticeContentSchema.safeParse({
    title: draft.title,
    placeText: draft.placeText,
    startsAtMs: draftTime(draft.startsAt, draft.originalStart),
    decision: draft.decision,
    registration: draft.registration,
    ...(nextDecisionAtMs !== undefined ? { nextDecisionAtMs } : {}),
    ...(draft.includeReturn ? { returnAtMs: draftTime(draft.returnAt, draft.originalReturn) } : {}),
    ...(draft.includeSource ? { sourceUrl: draft.sourceUrl } : {}),
  });
  const invalid = result.success ? [] : result.error.issues.map(issue => String(issue.path[0] ?? "times"));
  if (nextDecisionAtMs !== undefined && nextDecisionAtMs <= now) invalid.push("nextDecisionAtMs");
  return { content: result.success && !invalid.length ? result.data : null, invalid };
}

export function extractNoticeCandidates(raw: string) {
  const dateTimes = new Set<string>();
  const places = new Set<string>();
  for (const line of raw.split(/\r?\n/u)) {
    // Offer only complete dates and explicit clock times on the same line.
    if (!/복귀|도착|마감|판단|return|deadline|decision/iu.test(line)) {
      const dates = [...line.matchAll(/\b(\d{4})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})(?!\d)/gu)];
      const times = [...line.matchAll(/(오전\s*|오후\s*)?\b(\d{1,2}):(\d{2})\b(?:\s*(AM|PM)\b)?/giu)];
      for (const [index, date] of dates.entries()) {
        const [, year = "", month = "", day = ""] = date;
        const endOfDate = (date.index ?? 0) + date[0].length;
        const nextDate = dates[index + 1]?.index ?? line.length;
        for (const match of times) {
          const timeIndex = match.index ?? 0;
          if (timeIndex < endOfDate || timeIndex >= nextDate) continue;
          const [, koreanPeriod, hours = "", minutes = "", englishPeriod] = match;
          if (koreanPeriod && englishPeriod) continue;
          const period = koreanPeriod?.trim() ?? englishPeriod?.toUpperCase();
          const hour = Number(hours);
          if (period ? hour < 1 || hour > 12 : hour < 13 && hour !== 0 && hours.length !== 2) continue;
          const clock = period ? hour % 12 + (period === "오후" || period === "PM" ? 12 : 0) : hour;
          const value = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${String(clock).padStart(2, "0")}:${minutes}`;
          if (Number.isFinite(parseKoreaDateTime(value))) dateTimes.add(value);
        }
      }
    }
    const place = /^(?:집결(?:지| 장소)?|출발 장소|장소|meeting place|location)\s*[:：]\s*(.{1,200})$/iu.exec(line.trim())?.[1];
    if (place && !/[<>\p{Cc}]|https?:|www\.|(?:\d[\s().-]*){7}/iu.test(place)) places.add(place);
  }
  return { dateTimes: [...dateTimes].slice(0, 20), places: [...places].slice(0, 20) };
}

export function sameNoticeContent(a: NoticeContent, b: NoticeContent) {
  const fields = ["title", "placeText", "startsAtMs", "decision", "registration", "nextDecisionAtMs", "returnAtMs", "sourceUrl"] as const;
  return fields.every(field => a[field] === b[field]);
}
