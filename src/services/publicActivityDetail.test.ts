import { readStreamCadenceUnit } from "./activityStreamSource";
import { encodePolyline } from "../utils/polyline";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { createPublicActivityClient } from "./publicActivityDetail";
const mocks = vi.hoisted(() => ({ call: vi.fn(), getFunctions: vi.fn(() => ({})), httpsCallable: vi.fn(), ready: vi.fn() }));
vi.mock("firebase/functions", () => ({ getFunctions: mocks.getFunctions, httpsCallable: (...args: unknown[]) => { mocks.httpsCallable(...args); return mocks.call; }, connectFunctionsEmulator: vi.fn() }));
vi.mock("./runtimeConfig", async (importOriginal) => ({ ...await importOriginal<typeof import("./runtimeConfig")>(), getRuntimeConfig: () => ({ appEnvironment: "production" }), isEmulatorRuntime: () => false }));
beforeEach(() => { vi.clearAllMocks(); mocks.ready.mockResolvedValue(undefined); mocks.call.mockResolvedValue({ data: { activity: { id: "a" }, content: { activityId: "a" }, viewerHasKudos: false } }); });
function services(uid: string | null): FirebaseServices { return { auth: { currentUser: uid ? { uid, isAnonymous: false } : null }, functions: { app: { name: "embedded" } }, ensureAppCheckReady: mocks.ready } as unknown as FirebaseServices; }
describe("public activity transport", () => {
  it("uses the injected embedded Firebase app and social callable region", async () => {
    const source = services("viewer");
    await createPublicActivityClient(source).load("a");
    expect(mocks.getFunctions).toHaveBeenCalledWith(source.functions.app, "asia-northeast3");
    expect(mocks.httpsCallable).toHaveBeenCalledWith(expect.anything(), "getActivityPublicDetail", { timeout: 10000 });
  });
  it("allows public reads before login but requires login for mutations", async () => {
    const client = createPublicActivityClient(services(null));
    await expect(client.load("a")).resolves.toBeDefined();
    await expect(client.postComment("a", "hello", "request-id")).rejects.toThrow("sign_in_required");
    expect(mocks.call).toHaveBeenCalledTimes(1);
  });
  it("rejects responses after the account switches", async () => {
    const source = services("viewer");
    mocks.call.mockImplementation(async () => { Object.assign(source.auth, { currentUser: { uid: "next" } }); return { data: {} }; });
    await expect(createPublicActivityClient(source).load("a")).rejects.toThrow("account_changed");
  });
  it("rejects a response for another activity", async () => {
    mocks.call.mockResolvedValue({ data: { activity: { id: "b" }, content: { activityId: "a" }, viewerHasKudos: false } });
    await expect(createPublicActivityClient(services("viewer")).load("a")).rejects.toThrow("invalid_public_activity");
  });
});

it("passes opaque comment cursors and optimistic memo revisions without changing them", async () => {
  const client = createPublicActivityClient(services("viewer"));
  await client.comments("a", "opaque-cursor");
  expect(mocks.call).toHaveBeenLastCalledWith({ activityId: "a", cursor: "opaque-cursor" });
  await client.setNativeMemo("a", "memo", "revision");
  expect(mocks.call).toHaveBeenLastCalledWith({ activityId: "a", memo: "memo", expectedMemoRevision: "revision" });
});

it("uses existing activity-level safety contracts and validates hide/block acknowledgement", async () => {
  const client = createPublicActivityClient(services("viewer"));
  await client.reportActivity("a", "privacy");
  expect(mocks.call).toHaveBeenLastCalledWith({ activityId: "a", reason: "other", note: "privacy" });
  mocks.call.mockResolvedValue({ data: { activityId: "a", hidden: true } });
  await client.hideActivity("a"); expect(mocks.call).toHaveBeenLastCalledWith({ activityId: "a", hidden: true });
  mocks.call.mockResolvedValue({ data: { targetUid: "author", blocked: true } });
  await client.blockAuthor("author"); expect(mocks.call).toHaveBeenLastCalledWith({ targetUid: "author", blocked: true });
  await expect(client.blockAuthor("viewer")).rejects.toThrow("cannot_block_self");
  await expect(client.hideActivity("a")).rejects.toThrow("invalid_hide_response");
});
it.each([null, "anonymous"])("does not allow safety writes for %s", async uid => {
  const source = services(uid); if (source.auth.currentUser) Object.assign(source.auth.currentUser, { isAnonymous: true });
  const client = createPublicActivityClient(source);
  await expect(client.hideActivity("a")).rejects.toThrow("sign_in_required");
  await expect(client.blockAuthor("author")).rejects.toThrow("sign_in_required");
  await expect(client.reportActivity("a", "")).rejects.toThrow("sign_in_required");
  expect(mocks.call).not.toHaveBeenCalled();
});
it("does not publish hide success after the account changes during submission", async () => {
  const source = services("viewer"); const listener = vi.fn();
  window.addEventListener("orider:activity-safety-changed", listener);
  mocks.call.mockImplementation(async () => { Object.assign(source.auth, { currentUser: { uid: "other" } }); return { data: { activityId: "a", hidden: true } }; });
  await expect(createPublicActivityClient(source).hideActivity("a")).rejects.toThrow("account_changed");
  expect(listener).not.toHaveBeenCalled(); window.removeEventListener("orider:activity-safety-changed", listener);
});
it("invalidates comment metadata for the activity without sharing comment identity", async () => {
  const handler = vi.fn(); window.addEventListener("orider:activity-content-changed", handler);
  await createPublicActivityClient(services("viewer")).deleteComment("a", "private-comment-id");
  expect(handler).toHaveBeenCalledOnce(); expect(handler.mock.calls[0][0].detail).toEqual({ activityId: "a", membershipMayChange: false, commentsOnly: true });
  window.removeEventListener("orider:activity-content-changed", handler);
});

it("rejects the old response after same-uid reauthentication", async () => {
  const source = services("viewer");
  mocks.call.mockImplementation(async () => { Object.assign(source.auth, { currentUser: { uid: "viewer", isAnonymous: false } }); return { data: {} }; });
  await expect(createPublicActivityClient(source).load("a")).rejects.toThrow("account_changed");
});

it("reads full activity streams and preserves independent nullable sensor axes", async () => {
  const streams = { time: [], latlng: [], importedSensorObservationsV1: { version: 1, timeMs: [0, 500, 1000], watts: [200, null, 0], routeTimeMs: [] } };
  mocks.call.mockResolvedValue({ data: { activityId: "a", state: "available", streamInputRevision: "a".repeat(64), sourceLayer: "api_streams", cadenceUnit: "spm", streams } });
  const result = await createPublicActivityClient(services(null)).streams("a");
  expect(result.streams).toMatchObject(streams);
  expect(readStreamCadenceUnit(result.streams!)).toBe("spm");
  expect(mocks.call).toHaveBeenCalledWith({ activityId: "a", includeRunEffortFacts: true });
});
it("rejects full streams with missing source binding or a different activity", async () => {
  mocks.call.mockResolvedValue({ data: { activityId: "a", state: "available", streams: { watts: [1] } } });
  await expect(createPublicActivityClient(services("viewer")).streams("a")).rejects.toThrow("invalid_activity_streams");
});
it("does not dispatch streams after same-UID SDK session replacement during AppCheck", async () => {
  const source = services("viewer");
  let ready!: () => void;
  mocks.ready.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
  const read = createPublicActivityClient(source).streams("a");
  Object.assign(source.auth, { currentUser: { uid: "viewer", isAnonymous: false } }); ready();
  await expect(read).rejects.toThrow("account_changed");
  expect(mocks.call).not.toHaveBeenCalled();
});

it("does not request preview medals after the host withdraws approval during App Check", async () => {
  const source = services("viewer");
  let approved = true;
  source.isSessionApproved = () => approved;
  let ready!: () => void;
  mocks.ready.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
  const read = createPublicActivityClient(source).mapMedals("a");
  approved = false;
  ready();
  await expect(read).rejects.toThrow("account_changed");
  expect(mocks.call).not.toHaveBeenCalled();
});

it.each(["available", "pending"])("rechecks pending thumbnail medals and handles a subsequent %s response", async state => {
  vi.useFakeTimers();
  try {
    mocks.call.mockResolvedValueOnce({ data: { activityId: "a", state: "pending", mapMedals: [] } })
      .mockResolvedValueOnce({ data: { activityId: "a", state, mapMedals: state === "available"
        ? [{ id: "effort", segmentId: "segment", kind: "pr", rank: 1 }]
        : [] } })
      .mockResolvedValueOnce({ data: { items: [{ id: "segment", status: "active", startLatlng: [37, 127] }] } });
    const read = createPublicActivityClient(services("viewer")).mapMarkers("a");
    const outcome = state === "available"
      ? expect(read).resolves.toEqual({
        medals: [{ id: "effort", kind: "pr", rank: 1, position: [37, 127] }],
        photoPositions: [],
      })
      : expect(read).rejects.toThrow("map-thumbnail/medals-unavailable");
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(750);
    await outcome;
    expect(mocks.call.mock.calls.filter(([input]) => input.mapMedalsOnly)).toHaveLength(2);
  } finally {
    mocks.call.mockReset();
    vi.useRealTimers();
  }
});

it("shares the authorized marker response and segment placement between preview and publication", async () => {
  mocks.call.mockResolvedValueOnce({ data: { activityId: "a", state: "available", mapMedals: [
    { id: "effort", segmentId: "segment", kind: "pr", rank: 1 },
  ] } }).mockResolvedValueOnce({ data: { items: [{ id: "segment", status: "active", startLatlng: [37, 127] }] } });
  const read = createPublicActivityClient(services("viewer")).createMapMarkerRead("a");
  const [medals, markers] = await Promise.all([read.mapMedals(), read.mapMarkers()]);
  expect(medals).toEqual([{ id: "effort", kind: "pr", rank: 1, position: [37, 127] }]);
  expect(markers).toEqual({ medals, photoPositions: [] });
  expect(mocks.call).toHaveBeenCalledTimes(2); // one authorized marker read and one segment placement batch
});

it("returns pending preview promptly and lets only publication do the bounded retry", async () => {
  vi.useFakeTimers();
  try {
    mocks.call.mockResolvedValueOnce({ data: { activityId: "a", state: "pending", mapMedals: [] } })
      .mockResolvedValueOnce({ data: { activityId: "a", state: "available", mapMedals: [] } });
    const read = createPublicActivityClient(services("viewer")).createMapMarkerRead("a");
    const preview = expect(read.mapMedals()).rejects.toThrow("map-thumbnail/medals-unavailable");
    const publication = read.mapMarkers();
    await vi.advanceTimersByTimeAsync(0);
    await preview;
    expect(mocks.call).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(750);
    await expect(publication).resolves.toEqual({ medals: [], photoPositions: [] });
    expect(mocks.call).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it("does not send an embedded medal request after host rejection while resolving the SDK token", async () => {
  const source = services("viewer");
  let approved = true;
  let receiveToken!: (value: string) => void;
  source.scope = "embedded";
  source.isSessionApproved = () => approved;
  source.getAppCheckToken = async () => "app-check";
  Object.assign(source.auth.currentUser!, { getIdToken: () => new Promise<string>(resolve => { receiveToken = resolve; }) });
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  try {
    const read = createPublicActivityClient(source).mapMedals("a");
    approved = false;
    receiveToken("existing-token");
    await expect(read).rejects.toThrow("account_changed");
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.call).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it("bounds fallback AppCheck waiting and prevents late callable dispatch", async () => {
 vi.useFakeTimers(); let ready!: () => void; mocks.ready.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
 try {
  const promise = createPublicActivityClient(services("owner"), { timeoutMs: 3000 }).load("a");
  const assertion = expect(promise).rejects.toThrow("activity_request_timeout");
  await vi.advanceTimersByTimeAsync(3000); await assertion; ready(); await Promise.resolve();
  expect(mocks.call).not.toHaveBeenCalled();
 } finally { vi.useRealTimers(); }
});
it("aborts fallback before AppCheck finishes without late dispatch", async () => {
 let ready!: () => void; mocks.ready.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
 const controller = new AbortController(); const promise = createPublicActivityClient(services("owner"), { timeoutMs: 3000, signal: controller.signal }).load("a");
 controller.abort(); await expect(promise).rejects.toThrow("activity_request_aborted"); ready(); await Promise.resolve();
 expect(mocks.call).not.toHaveBeenCalled();
});

it("validates segmented public detail geometry and never reuses its old image", async () => {
 const encodedPolylineParts = [encodePolyline([[37,127],[37.01,127.01]]),encodePolyline([[38,128],[38.01,128.01]])];
 const result = { activity:{id:"a"},content:{activityId:"a"},viewerHasKudos:false,mapPreview:{encodedPolyline:null,encodedPolylineParts,imageUrl:"https://example.test/old"} };
 mocks.call.mockResolvedValueOnce({data:result});
 expect((await createPublicActivityClient(services(null)).load("a")).mapPreview).toEqual({...result.mapPreview,imageUrl:null});
 for (const encodedPolylineParts of [[],["_"],Array(101).fill("????")]) {
  mocks.call.mockResolvedValueOnce({data:{...result,mapPreview:{...result.mapPreview,encodedPolylineParts}}});
  await expect(createPublicActivityClient(services(null)).load("a")).rejects.toThrow("invalid_public_activity");
 }
});
