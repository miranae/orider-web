import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicCafeSchedule, getPublicClub, getPublicClubPage, listPublicClubs, PublicClubUnavailable } from "./publicClubs";
const config = vi.hoisted(() => ({ publicClubApiUrl: "https://clubs.example/publicClubs" }));
vi.mock("./runtimeConfig", () => ({ getRuntimeConfig: () => config }));
const club = { id: "club", name: "Public club", description: "Introduction", approval: "auto", badge: "CL", sports: ["bike"], city: "용인" };
const request = vi.fn();
beforeEach(() => { request.mockReset(); vi.stubGlobal("fetch", request); config.publicClubApiUrl = "https://clubs.example/publicClubs"; });
afterEach(() => vi.unstubAllGlobals());
describe("public club HTTP boundary", () => {
  it("reads LARA's schedule without credentials and refuses a mismatched club", async () => {
    const schedule = {source: "naver-cafe", cafeUrl: "https://cafe.naver.com/clublara", syncedAt: 1, entries: [], undatedCount: 0, truncated: false};
    request.mockResolvedValueOnce(new Response(JSON.stringify({ club: { ...club, id: "club-lara" }, schedule })));
    expect(await getPublicCafeSchedule("club-lara")).toEqual(schedule);
    const [url, options] = request.mock.calls[0];
    expect(url.searchParams.get("schedule")).toBe("1");
    expect(options.credentials).toBe("omit");
    request.mockResolvedValueOnce(new Response(JSON.stringify({ club, schedule })));
    await expect(getPublicCafeSchedule("club-lara")).rejects.toThrow("Invalid public club identity");
    expect(await getPublicCafeSchedule("other")).toBeNull();
  });
  it("returns both supported article URLs in the public read-only schedule", async () => {
    const entries = [
      { id: "11", url: "https://cafe.naver.com/clublara/11", dates: ["2030-10-25"] },
      { id: "12", url: "https://cafe.naver.com/f-e/cafes/30162577/articles/12?menuid=47", dates: ["2030-10-26"] },
    ];
    const schedule = { source: "naver-cafe", cafeUrl: "https://cafe.naver.com/clublara", syncedAt: 1, entries };
    request.mockResolvedValueOnce(new Response(JSON.stringify({ club: { ...club, id: "club-lara" }, schedule })));
    expect((await getPublicCafeSchedule("club-lara"))?.entries).toEqual(entries);
  });
  it("loads the LARA introduction and schedule in one request", async () => {
    request.mockResolvedValueOnce(new Response(JSON.stringify({ club: { ...club, id: "club-lara" }, schedule: null })));
    expect(await getPublicClubPage("club-lara")).toMatchObject({ club: { id: "club-lara" }, schedule: null });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].searchParams.get("schedule")).toBe("1");
  });
  it("coalesces concurrent readers without letting one cancellation abort another", async () => {
    let finish!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const first = getPublicClubPage("club-lara", controller.signal);
    const rejected = expect(first).rejects.toMatchObject({ name: "AbortError" });
    const second = getPublicCafeSchedule("club-lara");
    controller.abort();
    finish(new Response(JSON.stringify({ club: { ...club, id: "club-lara" }, schedule: null })));
    await rejected;
    expect(await second).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].signal.aborted).toBe(false);
  });
  it("rechecks visibility after a completed read and allows retry after failure", async () => {
    request.mockResolvedValueOnce(new Response(JSON.stringify({ club })));
    await getPublicClubPage("club");
    request.mockResolvedValueOnce(new Response("{}", { status: 404 }));
    await expect(getPublicClubPage("club")).rejects.toBeInstanceOf(PublicClubUnavailable);
    request.mockResolvedValueOnce(new Response(JSON.stringify({ club })));
    expect((await getPublicClubPage("club")).club.id).toBe("club");
    expect(request).toHaveBeenCalledTimes(3);
  });
  it("uses a bounded anonymous no-store request and retains pagination", async () => {
    request.mockResolvedValue(new Response(JSON.stringify({ clubs: [club], nextCursor: "next" }), { status: 200 }));
    const page = await listPublicClubs({ searchText: " Public ", city: "용인", discipline: "bike" }, null);
    expect(page.items[0]?.name).toBe("Public club"); expect(page.cursor).toBe("next");
    const [url, options] = request.mock.calls[0];
    expect(url.searchParams.get("search")).toBe("Public"); expect(url.searchParams.get("size")).toBe("12");
    expect(options).toMatchObject({ cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  });
  it("rejects extra private source fields rather than consuming a root document", async () => {
    request.mockResolvedValue(new Response(JSON.stringify({ club: { ...club, creatorId: "PRIVATE_OWNER" } })));
    await expect(getPublicClub("club")).rejects.toThrow("Invalid public club response");
  });
  it("distinguishes withdrawn clubs and request failures from a valid empty directory", async () => {
    request.mockResolvedValueOnce(new Response("{}", { status: 404 }));
    await expect(getPublicClub("club")).rejects.toBeInstanceOf(PublicClubUnavailable);
    request.mockResolvedValueOnce(new Response("{}", { status: 503 }));
    await expect(listPublicClubs({}, null)).rejects.toThrow("Public club request failed");
    request.mockResolvedValueOnce(new Response(JSON.stringify({ clubs: [], nextCursor: null })));
    expect((await listPublicClubs({}, null)).items).toEqual([]);
  });
  it("fails closed without an explicitly configured public API", async () => {
    config.publicClubApiUrl = "";
    await expect(getPublicClub("club")).rejects.toThrow("not configured");
    expect(request).not.toHaveBeenCalled();
  });
});
