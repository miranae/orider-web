import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import type { PublicActivityDetail } from "./publicActivityDetail";
import { clearPublicActivityDetails, forgetPublicActivityDetail, readPublicActivityDetail, subscribePublicActivityDetailChanges } from "./publicActivityDetailCache";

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

it("makes explicit retry and a same-user sign-in fetch a new authorization", async () => {
  const load = vi.fn().mockResolvedValue(detail);
  const original = await readPublicActivityDetail(services, "ride", load);
  const retried = await readPublicActivityDetail(services, "ride", load, { force: true });
  expect(retried).not.toBe(original);
  services.auth.currentUser!.metadata.lastSignInTime = "new sign-in";
  expect(await readPublicActivityDetail(services, "ride", load)).not.toBe(retried);
  expect(load).toHaveBeenCalledTimes(3);
});
