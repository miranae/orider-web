import { act, renderHook, waitFor } from "@testing-library/react";
import type { Activity } from "@shared/types";
import { useCoRiderActivities } from "./useCoRiderActivities";

type WorldListener = (ready: boolean, failed: boolean, denied?: boolean, changed?: boolean, fullyAllowed?: boolean) => void;

const mocks = vi.hoisted(() => ({
  services: { auth: { currentUser: { uid: "owner", metadata: { lastSignInTime: "sign-in" }, isAnonymous: false } },
    firestore: { app: { options: {} } } },
  discover: vi.fn(),
  watchers: new Map<string, (seq: number) => void>(),
  worldEndpoint: undefined as string | undefined,
  world: new Map<string, WorldListener>(),
}));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => mocks.services }));
vi.mock("../services/activityDiscovery", () => ({ loadActivityDiscovery: mocks.discover }));
vi.mock("../features/ride-world/activityMapSignalPool", () => ({
  activityMapWorldEndpoint: () => mocks.worldEndpoint,
  subscribeActivityMapSignals: (_services: unknown, _viewer: unknown, _endpoint: unknown, ids: string[],
    signal: WorldListener) => {
    const key = ids.join("|");
    mocks.world.set(key, signal);
    signal(true, false, undefined, undefined, true);
    return () => { if (mocks.world.get(key) === signal) mocks.world.delete(key); };
  },
}));
vi.mock("firebase/auth", () => ({ onAuthStateChanged: () => () => {} }));
vi.mock("firebase/firestore", () => ({
  doc: (_: unknown, collection: string, id: string) => `${collection}/${id}`,
  onSnapshot: (path: string, _: unknown, emit: (snapshot: unknown) => void) => {
    const signal = (seq: number) => emit({ metadata: { fromCache: false }, data: () => ({ seq }) });
    mocks.watchers.set(path, signal);
    signal(1);
    return () => { if (mocks.watchers.get(path) === signal) mocks.watchers.delete(path); };
  },
}));

const anchor = { id: "anchor", userId: "owner", groupRideId: "group", nickname: "Anchor", type: "Ride",
  startTime: 0, endTime: 600_000, summary: { distance: 3200, ridingTimeMillis: 600_000 } } as Activity;
const peer = { ...anchor, id: "peer", userId: "peer-owner", nickname: "Peer" };
const page = (items: Activity[]) => ({ items, expiresAt: Date.now() + 300_000 });

beforeEach(() => {
  mocks.services = { ...mocks.services, auth: { currentUser: { uid: "owner", metadata: { lastSignInTime: "sign-in" }, isAnonymous: false } } };
  mocks.discover.mockReset().mockResolvedValue(page([peer]));
  mocks.watchers.clear();
  mocks.worldEndpoint = undefined;
  mocks.world.clear();
});

it("does not send the owner-only anchor request from another athlete's detail", () => {
  const screen = renderHook(() => useCoRiderActivities(anchor, false));
  expect(screen.result.current).toEqual([]);
  expect(mocks.discover).not.toHaveBeenCalled();
});

it("reuses that exact roster on revisit, then retires a peer when their visibility changes", async () => {
  const first = renderHook(() => useCoRiderActivities(anchor, true));
  await waitFor(() => expect(first.result.current).toEqual([peer]));
  first.unmount();
  const reopened = renderHook(() => useCoRiderActivities(anchor, true));
  await waitFor(() => expect(reopened.result.current).toEqual([peer]));
  expect(mocks.discover).toHaveBeenCalledOnce();

  mocks.discover.mockResolvedValueOnce(page([]));
  act(() => mocks.watchers.get("activity_map_signals/peer")?.(2));
  expect(reopened.result.current).toEqual([]);
  await waitFor(() => expect(mocks.discover).toHaveBeenCalledTimes(2));
});

it("retires a detached roster when the viewer relationship signal changes", async () => {
  const first = renderHook(() => useCoRiderActivities(anchor, true));
  await waitFor(() => expect(first.result.current).toEqual([peer]));
  first.unmount();
  mocks.discover.mockResolvedValueOnce(page([]));
  act(() => mocks.watchers.get("activity_map_viewer_signals/owner")?.(2));
  expect(mocks.discover).toHaveBeenCalledOnce();
  const reopened = renderHook(() => useCoRiderActivities(anchor, true));
  expect(reopened.result.current).toEqual([]);
  await waitFor(() => expect(mocks.discover).toHaveBeenCalledTimes(2));
  expect(reopened.result.current).toEqual([]);
});

it("reuses a verified roster through an unchanged World reconnect and retires it on denial", async () => {
  mocks.worldEndpoint = "https://world.example";
  const first = renderHook(() => useCoRiderActivities(anchor, true));
  await waitFor(() => expect(first.result.current).toEqual([peer]));
  const signal = mocks.world.get("anchor|peer");
  expect(signal).toBeDefined();
  act(() => signal?.(false, true));
  expect(first.result.current).toEqual([peer]);
  first.unmount();
  const reopened = renderHook(() => useCoRiderActivities(anchor, true));
  expect(reopened.result.current).toEqual([peer]);
  await act(async () => signal?.(true, false, undefined, undefined, true));
  expect(mocks.discover).toHaveBeenCalledOnce();

  act(() => signal?.(false, false, true, true, false));
  expect(reopened.result.current).toEqual([]);
  await waitFor(() => expect(mocks.discover).toHaveBeenCalledTimes(2));
  expect(reopened.result.current).toEqual([]);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(mocks.discover).toHaveBeenCalledTimes(2);

  act(() => signal?.(true, false, undefined, true, true));
  await waitFor(() => expect(reopened.result.current).toEqual([peer]));
  expect(mocks.discover).toHaveBeenCalledTimes(3);
});

it("cannot restore a prior roster when a slow reauthorization is superseded", async () => {
  const foreground = renderHook(() => useCoRiderActivities(anchor, true));
  await waitFor(() => expect(foreground.result.current).toEqual([peer]));
  let settle!: (value: ReturnType<typeof page>) => void;
  mocks.discover.mockReturnValueOnce(new Promise(resolve => { settle = resolve; })).mockResolvedValueOnce(page([]));
  act(() => mocks.watchers.get("activity_map_signals/peer")?.(2));
  await waitFor(() => expect(mocks.discover).toHaveBeenCalledTimes(2));
  act(() => mocks.watchers.get("activity_map_signals/peer")?.(3));
  await waitFor(() => expect(mocks.discover).toHaveBeenCalledTimes(3));
  await act(async () => settle(page([peer])));
  expect(foreground.result.current).toEqual([]);
});
