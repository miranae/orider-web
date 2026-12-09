import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { searchVisibleCoursesPage, useCourseCatalog } from "./useCourseCatalog";

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as null | { uid: string } },
  functions: {},
  ensureAppCheckReady: vi.fn(),
  httpsCallable: vi.fn(),
  call: vi.fn(),
}));
vi.mock("../../services/firebase", () => ({
  auth: mocks.auth, functions: mocks.functions, ensureAppCheckReady: mocks.ensureAppCheckReady,
  firestore: {}, getAppCheckToken: vi.fn(),
}));
vi.mock("firebase/functions", () => ({ httpsCallable: mocks.httpsCallable }));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));

const services = {
  auth: mocks.auth as FirebaseServices["auth"],
  functions: mocks.functions as FirebaseServices["functions"],
  ensureAppCheckReady: mocks.ensureAppCheckReady,
};
const respond = (rows: Array<{ id: string; data: Record<string, unknown> }>, nextCursor: string | null = null) =>
  mocks.call.mockResolvedValueOnce({ data: { rows, nextCursor } });

describe("public course queries", () => {
  beforeEach(() => {
    mocks.call.mockReset().mockResolvedValue({ data: { rows: [], nextCursor: null } });
    mocks.httpsCallable.mockReset().mockReturnValue(mocks.call);
    mocks.ensureAppCheckReady.mockReset().mockResolvedValue(undefined);
    mocks.auth.currentUser = null;
  });

  it("keeps the creator filter and excludes deleted and hidden rows", async () => {
    mocks.auth.currentUser = { uid: "uid-a" };
    respond([
      { id: "visible", data: { name: "Own", creatorId: "uid-a" } },
      { id: "hidden", data: { hidden: true } },
      { id: "deleted", data: { deletedAt: 1 } },
    ]);
    const { result } = renderHook(() => useCourseCatalog("latest", "uid-a"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mocks.httpsCallable).toHaveBeenCalledWith(mocks.functions, "listPublicCourses");
    expect(mocks.call).toHaveBeenCalledWith({ mode: "latest", creatorId: "uid-a", limit: 20, cursor: null });
    expect(result.current.courses.map(course => course.id)).toEqual(["visible"]);
  });

  it("limits a search to 20 and sends only its first normalized word with the creator", async () => {
    await searchVisibleCoursesPage(services, "  #Ride—업힐 ", 80, new Map(), new Map(), "uid-b");
    expect(mocks.call).toHaveBeenCalledWith({ mode: "latest", limit: 20, keyword: "ride", creatorId: "uid-b", cursor: null });
  });

  it("continues an anonymous search from a cursor even when the first page has no rows", async () => {
    respond([], "search-next");
    respond([{ id: "regional", data: { name: "Summit", regions: ["Namsan"] } }]);
    const first = await searchVisibleCoursesPage(services, "Namsan");
    expect(first).toEqual({ items: [], cursor: "search-next", hasMore: true });
    expect(mocks.call).toHaveBeenCalledTimes(1);
    const next = await searchVisibleCoursesPage(services, "namsan", 20, new Map(), new Map(), undefined, first.cursor);
    expect(mocks.call).toHaveBeenLastCalledWith({ mode: "latest", limit: 20, keyword: "namsan", cursor: "search-next" });
    expect(next.items.map(course => course.id)).toEqual(["regional"]);
    expect(next.hasMore).toBe(false);
  });

  it("advances empty list pages with the injected Functions instance and App Check", async () => {
    const embedded = { ...services, functions: {}, ensureAppCheckReady: vi.fn().mockResolvedValue(undefined) };
    respond([], "list-next");
    respond([{ id: "open", data: { name: "Public ride", createdAt: 100 } }]);
    const { result } = renderHook(() => useCourseCatalog(), {
      wrapper: ({ children }) => <FirebaseServicesProvider services={embedded as FirebaseServices}>{children}</FirebaseServicesProvider>,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(embedded.ensureAppCheckReady).toHaveBeenCalledOnce();
    expect(mocks.httpsCallable).toHaveBeenCalledWith(embedded.functions, "listPublicCourses");
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith({ mode: "latest", limit: 20, cursor: null });
    expect(result.current.courses).toEqual([]);
    expect(result.current.hasMore).toBe(true);
    await act(async () => result.current.loadMore());
    expect(mocks.call).toHaveBeenLastCalledWith({ mode: "latest", limit: 20, cursor: "list-next" });
    expect(result.current.courses[0]).toMatchObject({ id: "open", createdAt: 100 });
    expect(result.current.hasMore).toBe(false);
  });

  it("requests popular ordering with the requested page size", async () => {
    const { result } = renderHook(() => useCourseCatalog("popular", undefined, 4));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mocks.call).toHaveBeenCalledWith({ mode: "popular", limit: 4, cursor: null });
  });

  it("reports a failed first page as an error and keeps the list empty", async () => {
    mocks.call.mockRejectedValueOnce(new Error("boom"));
    const { result } = renderHook(() => useCourseCatalog());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.courses).toEqual([]);
  });
});
