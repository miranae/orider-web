import { describe, expect, it } from "vitest";
import urls from "../../__tests__/fixtures/external-notice-source-urls.json";
import { publicNoticeSchema } from "./contract";
import { buildNoticeContent, draftFromContent, extractNoticeCandidates } from "./draft";
import { isExternalNoticePath, publicNoticePath, redactExternalNoticeId } from "./paths";
import { normalizeExternalNoticeUrl } from "./sourceUrl";

describe("external notice contract", () => {
  it("matches the server's pinned address validation cases", () => {
    for (const [raw, normalized] of urls.allowed) expect(normalizeExternalNoticeUrl(raw!)).toBe(normalized);
    for (const raw of urls.rejected) expect(normalizeExternalNoticeUrl(raw)).toBeNull();
  });

  it("offers explicit choices without treating phone numbers or URLs as venues", () => {
    const raw = [
      "2030년 1월 1일 오전 8:30", "2030-02-01 15:45 / 2030-02-02 16:45", "내일 8:00", "2030-03-01 8:00",
      "2030-10-26 08:00 PM", "복귀 2030-02-01 16:30", "집결지: 북문", "장소: 남문",
      "집결지: https://example.com", "장소: 안내 010-1234-5678",
    ].join("\n");
    expect(extractNoticeCandidates(raw)).toEqual({
      dateTimes: ["2030-01-01T08:30", "2030-02-01T15:45", "2030-02-02T16:45", "2030-10-26T20:00"], places: ["북문", "남문"],
    });
  });

  it("publishes only opted-in fields and removes inapplicable decision times", () => {
    const draft = {
      ...draftFromContent(), title: "Test", placeText: "North gate", startsAt: "2030-01-01T08:00",
      nextDecisionAt: "2029-12-30T07:00", returnAt: "2030-01-01T10:00", sourceUrl: "https://example.com",
      includeDecisionTime: true, decision: "proceed" as const,
    };
    expect(buildNoticeContent(draft).content).toEqual({
      title: "Test", placeText: "North gate", startsAtMs: Date.parse("2029-12-31T23:00:00Z"),
      decision: "proceed", registration: "closed",
    });
    expect(buildNoticeContent({ ...draft, startsAt: "2030-02-30T08:00" }).content).toBeNull();
    expect(buildNoticeContent({ ...draft, includeReturn: true, returnAt: draft.startsAt }).content).toBeNull();
    expect(buildNoticeContent({ ...draft, decision: "pending" }, Date.parse("2030-01-01")).content).toBeNull();
  });

  it.each(["ko", "en", "ja", "zh-TW", "pt-BR", "es"])("recognizes %s notice routes", lang => {
    const id = "a".repeat(43);
    const publicPath = publicNoticePath(lang, id);
    expect(publicPath).toBe(`/${lang}/external-notices/${id}`);
    expect(isExternalNoticePath(publicPath)).toBe(true);
    expect(isExternalNoticePath(`/${lang}/club/test/external-notices/${id}/edit`)).toBe(true);
    expect(redactExternalNoticeId(publicPath)).toBe(`/${lang}/external-notices/[redacted]`);
  });

  it("recognizes unprefixed notice routes and rejects unrelated routes", () => {
    expect(isExternalNoticePath("/external-notices/fixture")).toBe(true);
    expect(isExternalNoticePath("/club/test/external-notices")).toBe(true);
    expect(isExternalNoticePath("/ja/club/test/meetings")).toBe(false);
  });

  it("redacts notice IDs in public and management routes sent to diagnostics", () => {
    const id = "a".repeat(43);
    expect(redactExternalNoticeId(`https://example.test/en/external-notices/${id}`)).toBe("https://example.test/en/external-notices/[redacted]");
    expect(redactExternalNoticeId(`/ko/club/test/external-notices/${id}/edit`)).toBe("/ko/club/test/external-notices/[redacted]/edit");
    expect(redactExternalNoticeId(`/en/onboarding?returnTo=%2Fen%2FExternal-Notices%2F${id}%2Fedit`)).toBe("/en/onboarding?returnTo=%2Fen%2FExternal-Notices%2F[redacted]%2Fedit");
    expect(redactExternalNoticeId("/ko/club/test/external-notices/new")).toBe("/ko/club/test/external-notices/new");
  });

  it("rejects public cancellation payloads that include historical details", () => {
    const cancelled = { decision: "cancelled", cancelledAtMs: 1810000000000 };
    expect(publicNoticeSchema.safeParse(cancelled).success).toBe(true);
    expect(publicNoticeSchema.safeParse({ ...cancelled, placeText: "Old place" }).success).toBe(false);
  });
});
