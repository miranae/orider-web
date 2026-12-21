import { describe, expect, it, vi } from "vitest";
import { laraArticleFromUrl } from "@shared/laraMeetingSource";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { createClubMeetingFromSource, getClubMeetingSourceDraft, parseMeetingSourceResponse } from "./clubMeetingSource";

const call = vi.hoisted(() => vi.fn());
vi.mock("firebase/functions", () => ({
  getFunctions: vi.fn(() => ({})),
  httpsCallable: vi.fn(() => call),
  connectFunctionsEmulator: vi.fn(),
}));

const checkedAt = "2030-10-20T00:00:00.000Z";
const laraDraft = {
  result: "draft",
  source: {
    kind: "lara", cafeId: "30162577", articleId: "31371",
    url: "https://cafe.naver.com/clublara/31371",
  },
  snapshot: {
    schemaVersion: 1, checkedAt,
    fields: { title: "투어", dates: ["2030-10-25", "2030-10-26"], reservationStatus: "unknown" },
  },
  freshness: "stale",
  warnings: ["LIST_ONLY", "STALE_CACHE"],
};

describe("meeting source response", () => {
  it("keeps every date candidate of a list-only draft and the last confirmed timestamp", () => {
    expect(parseMeetingSourceResponse(laraDraft)).toEqual(laraDraft);
  });

  it("returns an existing meeting even when cancelled", () => {
    const result = { result: "existing", eventId: "meetingA", status: "CANCELLED" };
    expect(parseMeetingSourceResponse(result)).toEqual(result);
  });

  it("preserves the Tour08 departure selector data", () => {
    const result = {
      result: "selection_required",
      source: {
        kind: "tour08", goodsNum: "6654",
        url: "https://www.tour08.co.kr/home/goods_view/index.asp?ts=goods_day&goodsNum=6654",
      },
      title: "자전거 여행", checkedAt,
      departures: [{ selNum: "265727", date: "2030-10-25", reservationStatus: "closed" }],
    };
    expect(parseMeetingSourceResponse(result)).toEqual(result);
  });

  it("rejects a source URL that does not match the returned identity and an invalid detail destination", () => {
    expect(() => parseMeetingSourceResponse({
      ...laraDraft, source: { ...laraDraft.source, url: "https://cafe.naver.com/clublara/42" },
    })).toThrow();
    expect(() => parseMeetingSourceResponse({ result: "existing", status: "OPEN", eventId: "../settings" })).toThrow();
  });
});

describe("Lara article identity", () => {
  it("recognizes the short and modern URL as the same article", () => {
    expect(laraArticleFromUrl(laraDraft.source.url)).toBe("31371");
    expect(laraArticleFromUrl("https://cafe.naver.com/f-e/cafes/30162577/articles/31371?menuid=47")).toBe("31371");
  });

  it("rejects foreign clubs, lookalike hosts, and unsafe article numbers", () => {
    for (const url of [
      "https://cafe.naver.com/f-e/cafes/30162578/articles/31371",
      "https://cafe.naver.com.example.test/clublara/31371",
      "https://cafe.naver.com/clublara/9007199254740992",
    ]) expect(laraArticleFromUrl(url)).toBeUndefined();
  });
});

describe("member source lookup", () => {
  const request = { groupId: "club-lara", url: laraDraft.source.url };

  it("does not start a lookup after the viewer changes during App Check", async () => {
    call.mockClear();
    const auth = { currentUser: { uid: "member-a", isAnonymous: false } };
    const services = {
      auth, functions: {},
      ensureAppCheckReady: async () => { auth.currentUser = { uid: "member-b", isAnonymous: false }; },
    } as unknown as FirebaseServices;
    await expect(getClubMeetingSourceDraft(request, services)).rejects.toThrow("account_changed");
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects a late result from a previous viewer", async () => {
    const auth = { currentUser: { uid: "member-a", isAnonymous: false } };
    const services = {
      auth, functions: {}, ensureAppCheckReady: async () => {},
    } as unknown as FirebaseServices;
    call.mockImplementationOnce(async () => {
      auth.currentUser = { uid: "member-b", isAnonymous: false };
      return { data: laraDraft };
    });
    await expect(getClubMeetingSourceDraft(request, services)).rejects.toThrow("account_changed");
  });
});

describe("source meeting creation", () => {
  const services = {
    auth: { currentUser: { uid: "member" } },
    functions: {},
    ensureAppCheckReady: async () => {},
  } as unknown as FirebaseServices;
  const date = "2030-10-25";
  const request = {
    groupId: "club-lara",
    requestId: "stable-request",
    url: laraDraft.source.url,
    sourceKey: "lara:30162577:31371",
    selectedDate: date,
    registrationMode: "external" as const,
    meeting: { date },
  };

  it("accepts created and existing receipts and rejects invalid detail destinations", async () => {
    const created = { result: "created", eventId: "meeting" };
    const existing = { result: "existing", eventId: "meeting", status: "CANCELLED" };
    call.mockResolvedValueOnce({ data: created }).mockResolvedValueOnce({ data: existing })
      .mockResolvedValueOnce({ data: { ...created, eventId: "../settings" } });
    await expect(createClubMeetingFromSource(request, services)).resolves.toEqual(created);
    await expect(createClubMeetingFromSource(request, services)).resolves.toEqual(existing);
    await expect(createClubMeetingFromSource(request, services)).rejects.toThrow();
    expect(call).toHaveBeenLastCalledWith(request);
  });

  it("accepts only the verified Tour08 departure with external registration", async () => {
    const tour = { ...request, url: "https://www.tour08.co.kr/home/goods_view/index.asp?ts=goods_day&strApart=E&strBpart=1&strCpart=1&goodsNum=6654",
      sourceKey: "tour08:6654:265727", selNum: "265727" };
    call.mockClear().mockResolvedValueOnce({ data: { result: "created", eventId: "tour08-meeting" } });
    for (const invalid of [
      { ...tour, selNum: undefined }, { ...tour, selNum: "265728" },
      { ...tour, url: tour.url.replace("6654", "6655") },
      { ...tour, registrationMode: "direct" as const, confirmNoExternalRegistration: true as const, meeting: { date, capacity: 10 } },
    ]) await expect(createClubMeetingFromSource(invalid, services)).rejects.toMatchObject({ code: "invalid-argument" });
    expect(call).not.toHaveBeenCalled();
    await expect(createClubMeetingFromSource(tour, services)).resolves.toMatchObject({ result: "created" });
  });

  it("requires matching dates and source, and only a direct request carries capacity", async () => {
    call.mockClear();
    for (const invalid of [
      { ...request, selectedDate: "2030-10-26" },
      { ...request, sourceKey: "lara:30162577:42" },
      { ...request, meeting: { date, capacity: null } },
    ]) await expect(createClubMeetingFromSource(invalid, services)).rejects.toMatchObject({ code: "invalid-argument" });
    expect(call).not.toHaveBeenCalled();

    const direct = { ...request, registrationMode: "direct" as const, confirmNoExternalRegistration: true as const, meeting: { date, capacity: 12 } };
    call.mockResolvedValueOnce({ data: { result: "created", eventId: "meeting" } });
    await createClubMeetingFromSource(direct, services);
    expect(call).toHaveBeenLastCalledWith(direct);
  });

  it("ignores a saved receipt from an account that changed during the request", async () => {
    const auth = { currentUser: { uid: "first" } };
    const scoped = { ...services, auth } as FirebaseServices;
    call.mockImplementationOnce(async () => {
      auth.currentUser = { uid: "second" };
      return { data: { result: "created", eventId: "meeting" } };
    });
    await expect(createClubMeetingFromSource(request, scoped)).rejects.toThrow("account_changed");
  });

  it("preserves the server cancellation code and reason", async () => {
    const cancelled = { code: "functions/failed-precondition", details: { reason: "SOURCE_SCHEDULE_CANCELLED" } };
    call.mockRejectedValueOnce(cancelled);
    await expect(createClubMeetingFromSource(request, services)).rejects.toBe(cancelled);
  });
});
