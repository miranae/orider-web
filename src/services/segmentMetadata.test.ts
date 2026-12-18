import { beforeEach, expect, it, vi } from "vitest";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadSegmentMetadataPage } from "./segmentMetadata";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), factory: vi.fn(), defaultReady: vi.fn() }));
// Embedded bootstrap deliberately leaves the ordinary Firebase app uninitialized.
vi.mock("./firebase", () => ({ auth: undefined, functions: undefined, ensureAppCheckReady: mocks.defaultReady }));
vi.mock("firebase/functions", () => ({ httpsCallable: mocks.factory }));
type Services = Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady">;
const scoped = () => ({ auth: { currentUser: { uid: "viewer" } }, functions: { scope: "embedded" }, ensureAppCheckReady: vi.fn().mockResolvedValue(undefined) }) as unknown as Services;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.factory.mockReturnValue(mocks.invoke);
  mocks.invoke.mockResolvedValue({ data: { items: [{ id: "segment" }], cursor: "next", hasMore: true } });
});

it("loads both the initial page and continuation with isolated services when the ordinary app is absent", async () => {
  const services = scoped();
  const page = await loadSegmentMetadataPage({ mode: "creator", creatorUid: "athlete" }, services);
  await loadSegmentMetadataPage({ mode: "creator", creatorUid: "athlete", cursor: page.cursor! }, services);
  expect(mocks.factory).toHaveBeenCalledWith(services.functions, "getPublicSegmentMetadata");
  expect(mocks.invoke.mock.calls.map(([request]) => request)).toEqual([
    { mode: "creator", creatorUid: "athlete" },
    { mode: "creator", creatorUid: "athlete", cursor: "next" },
  ]);
  expect(services.ensureAppCheckReady).toHaveBeenCalledTimes(2);
  expect(mocks.defaultReady).not.toHaveBeenCalled();
});

it("does not call the backend after the injected account changes during App Check", async () => {
  const services = scoped();
  vi.mocked(services.ensureAppCheckReady).mockImplementation(async () => { services.auth.currentUser = null; });
  await expect(loadSegmentMetadataPage({ mode: "creator", creatorUid: "athlete" }, services)).rejects.toThrow("account_changed");
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it("discards a late page after a new session replaces the same uid", async () => {
  const services = scoped();
  mocks.invoke.mockImplementation(async () => {
    services.auth.currentUser = { uid: "viewer" } as Services["auth"]["currentUser"];
    return { data: { items: [{ id: "private-session-result" }], cursor: null, hasMore: false } };
  });
  await expect(loadSegmentMetadataPage({ mode: "creator", creatorUid: "athlete" }, services)).rejects.toThrow("account_changed");
});

it("reuses only the same authorized segment page and fetches on expiry or a different session", async () => {
  const services = scoped();
  const request = { mode: "creator", creatorUid: "athlete" } as const;
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  try {
    await loadSegmentMetadataPage(request, services, { revision: "view" });
    await loadSegmentMetadataPage(request, services, { revision: "view" });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(1_030_000);
    await loadSegmentMetadataPage(request, services, { revision: "view" });
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    services.auth.currentUser = { uid: "viewer" } as Services["auth"]["currentUser"];
    await loadSegmentMetadataPage(request, services, { revision: "view" });
    expect(mocks.invoke).toHaveBeenCalledTimes(3);
  } finally { clock.mockRestore(); }
});

it("reuses public creator pages only for the same cursor and access revision", async () => {
  const services = scoped();
  const request = { mode: "creator", creatorUid: "athlete" } as const;
  await loadSegmentMetadataPage(request, services, { revision: "before" });
  await loadSegmentMetadataPage(request, services, { revision: "before" });
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  await loadSegmentMetadataPage({ ...request, cursor: "next" }, services, { revision: "before" });
  await loadSegmentMetadataPage(request, services, { revision: "after" });
  expect(mocks.invoke.mock.calls.map(([body]) => body)).toEqual([request, { ...request, cursor: "next" }, request]);
});

it("does not retain an owner's private catalog results", async () => {
  const services = scoped();
  mocks.invoke.mockResolvedValue({ data: { items: [{ id: "hidden", createdByUid: "viewer" }], cursor: null, hasMore: false } });
  const ids = { ids: ["hidden"] };
  const creator = { mode: "creator", creatorUid: "viewer" } as const;
  await loadSegmentMetadataPage(ids, services, { revision: "view" });
  await loadSegmentMetadataPage(ids, services, { revision: "view" });
  await loadSegmentMetadataPage(creator, services, { revision: "view" });
  await loadSegmentMetadataPage(creator, services, { revision: "view" });
  expect(mocks.invoke).toHaveBeenCalledTimes(4);
});

it("retains only sidebar fields for creator pages and keeps route geometry on live ID lookups", async () => {
  const services = scoped();
  const row = { id: "segment", name: "Public segment", distance: 1200, status: "active", createdAt: 1, polyline: "encoded", startLatlng: [37, 127] };
  mocks.invoke.mockResolvedValue({ data: { items: [row], cursor: null, hasMore: false } });
  const creator = { mode: "creator", creatorUid: "athlete" } as const;
  await loadSegmentMetadataPage(creator, services, { revision: "live" });
  const cached = await loadSegmentMetadataPage(creator, services, { revision: "live" });
  expect(cached.items).toEqual([{ id: row.id, name: row.name, distance: row.distance, status: row.status, createdAt: row.createdAt }]);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  const ids = { ids: [row.id] };
  await loadSegmentMetadataPage(ids, services, { revision: "live" });
  await loadSegmentMetadataPage(ids, services, { revision: "live" });
  expect(mocks.invoke).toHaveBeenCalledTimes(3);
});
