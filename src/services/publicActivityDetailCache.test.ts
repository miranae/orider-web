import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import type { PublicActivityDetail } from "./publicActivityDetail";
import { clearPublicActivityDetails, forgetPublicActivityDetail, getCachedPublicActivitySubread, PublicActivitySubreadSuperseded, readPublicActivityDetail, readPublicActivitySubread, subscribePublicActivityDetailChanges } from "./publicActivityDetailCache";

const signals = vi.hoisted(() => ({ world: vi.fn(), snapshot: vi.fn() }));
vi.mock("firebase/firestore", () => ({ doc: (_: unknown, collection: string, id: string) => `${collection}/${id}`, onSnapshot: signals.snapshot }));
vi.mock("../features/ride-world/activityMapSignalPool", () => ({ activityMapWorldEndpoint: () => "fixture", subscribeActivityMapSignals: signals.world }));

const detail = { activity: { id: "ride" } } as PublicActivityDetail;
function firebaseServices() {
  return { auth: { currentUser: { metadata: { lastSignInTime: "initial" }, isAnonymous: false, uid: "viewer" } }, firestore: { app: { options: {} } } } as unknown as FirebaseServices;
}
let services: FirebaseServices;
beforeEach(() => {
  services = firebaseServices();
  signals.snapshot.mockReset().mockImplementation((_ref, _options, next) => {
    next({ data: () => ({ seq: 1 }), metadata: { fromCache: false } });
    return () => {};
  });
  signals.world.mockReset().mockImplementation((_services, _viewer, _endpoint, _ids, notify) => {
    notify(true, false);
    return () => {};
  });
});
afterEach(() => clearPublicActivityDetails(services));

it("shares overlapping initial reads and preserves their original timestamp on revisit", async () => {
  let settle!: (value: PublicActivityDetail) => void;
  const load = vi.fn(() => new Promise<PublicActivityDetail>(resolve => { settle = resolve; }));
  const first = readPublicActivityDetail(services, "ride", load);
  const inFlight = readPublicActivityDetail(services, "ride", load);
  settle(detail);
  const receipt = await first;
  expect(await inFlight).toBe(receipt);
  expect(await readPublicActivityDetail(services, "ride", load)).toBe(receipt);
  expect(load).toHaveBeenCalledTimes(1);
});

it("allows the approved handoff when the watcher fails but requires a fresh detached read", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  const receipt = await readPublicActivityDetail(services, "ride", load);
  signals.snapshot.mock.calls[0]![3]();
  expect(await readPublicActivityDetail(services, "ride", load, { handoff: receipt })).toBe(receipt);
  expect(load).toHaveBeenCalledTimes(1);
  expect(await readPublicActivityDetail(services, "ride", load)).not.toBe(receipt);
  expect(load).toHaveBeenCalledTimes(2);
});

it("does not reuse a cold detached read just because a baseline arrived later", async () => {
  vi.useFakeTimers();
  try {
    signals.snapshot.mockReset().mockReturnValue(() => {});
    const load = vi.fn().mockResolvedValue(detail);
    const initial = readPublicActivityDetail(services, "ride", load);
    expect(load).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    const receipt = await initial;
    expect(await readPublicActivityDetail(services, "ride", load, { handoff: receipt })).toBe(receipt);

    for (const [, , publish] of signals.snapshot.mock.calls) {
      publish({ metadata: { fromCache: false }, data: () => ({ seq: 2 }) });
    }
    expect(await readPublicActivityDetail(services, "ride", load)).not.toBe(receipt);
    expect(load).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it("does not accept a handed-off receipt after known access revocation", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  const receipt = await readPublicActivityDetail(services, "ride", load);
  forgetPublicActivityDetail(services, "ride", true);
  load.mockRejectedValueOnce({ code: "functions/permission-denied" });
  await expect(readPublicActivityDetail(services, "ride", load, { handoff: receipt })).rejects.toEqual({ code: "functions/permission-denied" });
  expect(load).toHaveBeenCalledTimes(2);
});

it("reuses the approved detail across connection loss until a change signal arrives", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  const original = await readPublicActivityDetail(services, "ride", load);
  const changed = vi.fn();
  const stop = subscribePublicActivityDetailChanges(services, "ride", changed);
  const signal = signals.world.mock.calls[0]![4];
  signal(true, false);
  signal(false, false);
  signal(true, false);
  expect(changed).not.toHaveBeenCalled();
  expect(await readPublicActivityDetail(services, "ride", load)).toBe(original);

  signal(false, true);
  expect(await readPublicActivityDetail(services, "ride", load)).toBe(original);
  signal(true, false);
  expect(changed).not.toHaveBeenCalled();
  expect(await readPublicActivityDetail(services, "ride", load)).toBe(original);
  expect(load).toHaveBeenCalledOnce();
  signal(false, false, true);
  expect(changed).toHaveBeenCalledTimes(1);
  await expect(readPublicActivityDetail(services, "ride", load)).rejects.toMatchObject({ code: "functions/permission-denied" });
  expect(load).toHaveBeenCalledOnce();
  await expect(readPublicActivityDetail(services, "ride", load, { force: true })).resolves.toMatchObject({ detail });
  expect(load).toHaveBeenCalledTimes(2);
  signal(true, false, undefined, true);
  expect(changed).toHaveBeenCalledTimes(2);
  expect(await readPublicActivityDetail(services, "ride", load)).not.toBe(original);
  stop();
});

it("drops an approved detail without fetching again when Firestore denies its signal", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  await readPublicActivityDetail(services, "ride", load);
  const changed = vi.fn();
  const stop = subscribePublicActivityDetailChanges(services, "ride", changed);
  signals.snapshot.mock.calls[0]![3]({ code: "permission-denied" });
  expect(changed).toHaveBeenCalledOnce();
  const lateSubscriber = vi.fn();
  const stopLate = subscribePublicActivityDetailChanges(services, "ride", lateSubscriber);
  expect(lateSubscriber).toHaveBeenCalledOnce();
  stopLate();
  await expect(readPublicActivityDetail(services, "ride", load)).rejects.toMatchObject({
    code: "functions/permission-denied",
  });
  expect(load).toHaveBeenCalledOnce();
  stop();
});

it("invalidates only for a trusted changed Firestore revision while the detail is detached", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  const original = await readPublicActivityDetail(services, "ride", load);
  const snapshot = signals.snapshot.mock.calls[0]![2];
  const publish = (seq: number, fromCache = false) => snapshot({ metadata: { fromCache }, data: () => ({ seq }) });
  publish(1);
  publish(2, true);
  expect(await readPublicActivityDetail(services, "ride", load)).toBe(original);
  publish(2);
  expect(await readPublicActivityDetail(services, "ride", load)).not.toBe(original);
  expect(load).toHaveBeenCalledTimes(2);
});

it("reuses authorized details for the same UID and fetches anew for a different UID", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  const original = await readPublicActivityDetail(services, "ride", load);
  const retried = await readPublicActivityDetail(services, "ride", load, { force: true });
  expect(retried).not.toBe(original);
  services.auth.currentUser!.metadata.lastSignInTime = "new sign-in";
  expect(await readPublicActivityDetail(services, "ride", load)).toBe(retried);
  services.auth.currentUser = { ...services.auth.currentUser!, uid: "another-viewer" };
  expect(await readPublicActivityDetail(services, "ride", load)).not.toBe(retried);
  expect(load).toHaveBeenCalledTimes(3);
});

it("reuses settled and overlapping subreads with the same public detail receipt", async () => {
  const loadDetail = vi.fn().mockResolvedValue(detail);
  const receipt = await readPublicActivityDetail(services, "ride", loadDetail);
  const streamData = { userId: "owner", time: [0, 1], watts: [0, 120] };
  const loadStreams = vi.fn().mockResolvedValue(streamData);
  const loadPhotos = vi.fn().mockResolvedValue({ photos: [], truncated: true });
  await Promise.all([readPublicActivitySubread(services, receipt, "streams", loadStreams), readPublicActivitySubread(services, receipt, "streams", loadStreams)]);
  await readPublicActivitySubread(services, receipt, "photos", loadPhotos);
  const revisited = await readPublicActivityDetail(services, "ride", loadDetail);
  expect(await readPublicActivitySubread(services, revisited, "streams", loadStreams)).toBe(streamData);
  expect(getCachedPublicActivitySubread(services, revisited, "photos")).toEqual({ photos: [], truncated: true });
  expect(loadDetail).toHaveBeenCalledOnce();
  expect(loadStreams).toHaveBeenCalledOnce();
  expect(loadPhotos).toHaveBeenCalledOnce();
});

it("rejects an expanded list from an invalidated receipt even after replacement detail is accepted", async () => {
  const loadDetail = vi.fn().mockResolvedValue(detail);
  const previous = await readPublicActivityDetail(services, "ride", loadDetail);
  let resolve!: (value: { photos: []; truncated: boolean }) => void;
  const oldList = readPublicActivitySubread(services, previous, "photos", () => new Promise(complete => { resolve = complete; }));
  const rejected = expect(oldList).rejects.toBeInstanceOf(PublicActivitySubreadSuperseded);
  forgetPublicActivityDetail(services, "ride");
  const next = await readPublicActivityDetail(services, "ride", loadDetail);
  resolve({ photos: [], truncated: true });
  await rejected;
  expect(getCachedPublicActivitySubread(services, next, "photos")).toBeUndefined();
  expect(getCachedPublicActivitySubread(services, previous, "photos")).toBeUndefined();
});

it("does not keep failed subreads and performs an explicit stream retry", async () => {
  const receipt = await readPublicActivityDetail(services, "ride", async () => detail);
  const loadStreams = vi.fn().mockResolvedValue({ time: [0, 1] }).mockRejectedValueOnce(Error("offline"));
  await expect(readPublicActivitySubread(services, receipt, "streams", loadStreams)).rejects.toThrow("offline");
  await readPublicActivitySubread(services, receipt, "streams", loadStreams);
  expect(loadStreams).toHaveBeenCalledTimes(2);
  await readPublicActivitySubread(services, receipt, "streams", loadStreams, true);
  expect(loadStreams).toHaveBeenCalledTimes(3);
});

it("bounds retained streams independently of authorized details and photo inventories", async () => {
  const first = await readPublicActivityDetail(services, "ride", async () => detail);
  await readPublicActivitySubread(services, first, "photos", async () => ({ photos: [], truncated: false }));
  await readPublicActivitySubread(services, first, "streams", async () => ({ userId: "owner", time: [0, 1] }));
  for (const id of ["next", "latest"]) {
    const receipt = await readPublicActivityDetail(services, id, async () => ({ ...detail, activity: { ...detail.activity, id } }));
    await readPublicActivitySubread(services, receipt, "streams", async () => ({ userId: "owner", time: [0, 1] }));
  }
  expect(getCachedPublicActivitySubread(services, first, "streams")).toBeUndefined();
  expect(getCachedPublicActivitySubread(services, first, "photos")).toEqual({ photos: [], truncated: false });
  expect(await readPublicActivityDetail(services, "ride", async () => { throw Error("should reuse detail"); })).toBe(first);
});
