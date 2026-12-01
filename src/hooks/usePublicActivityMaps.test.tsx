import { act, renderHook, waitFor } from "@testing-library/react";
import { usePublicActivityMaps } from "./usePublicActivityMaps";
import { resetRuntimeConfigForTests } from "../services/runtimeConfig";
type Listener = { path: string; next: (snapshot: { data: () => { seq?: number; changedAt?: { toMillis: () => number } } | undefined }) => void; error: (error: Error) => void; unsubscribe: ReturnType<typeof vi.fn> };
const m = vi.hoisted(() => ({ user: { uid: "owner" } as { uid: string; isAnonymous?: boolean }, services: { auth: { currentUser: {} as unknown }, firestore: { app: { options: { projectId: "fixture" } } } }, load: vi.fn(), listeners: [] as Listener[] }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: m.user }) }));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => m.services }));
vi.mock("../services/publicActivityMaps", () => ({ loadPublicActivityMap: (...args: unknown[]) => m.load(...args) }));
vi.mock("../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, ...segments: string[]) => segments.join("/"),
  onSnapshot: (path: string, next: Listener["next"], error: Listener["error"]) => {
    const listener = { path, next, error, unsubscribe: vi.fn() }; m.listeners.push(listener); return listener.unsubscribe;
  },
}));
const map = { activityId: "a", revision: "r1", mapPreview: { encodedPolyline: "safe", imageUrl: null } };
const signalAt = (path: string, seq?: number) => act(() => { m.listeners.filter(l => l.path === path && !l.unsubscribe.mock.calls.length).forEach(l => l.next({ data: () => seq === undefined ? undefined : { seq } })); });
const signal = (id: string, seq?: number) => signalAt(`activity_map_signals/${id}`, seq);
const viewerSignal = (seq?: number) => signalAt("activity_map_viewer_signals/owner", seq);
beforeEach(() => { vi.clearAllMocks(); m.listeners = []; m.user = { uid: "owner", isAnonymous: true }; m.services.auth.currentUser = m.user; m.load.mockResolvedValue(map); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); m.services.firestore.app.options.projectId = "fixture"; });

it("skips the initial lookup for a stored preview and revalidates a signal missed offscreen", async () => {
  const onInvalidated = vi.fn();
  const view = renderHook(({ enabled }) => usePublicActivityMaps(["a"], enabled, {
    deferInitialLoad: true, onInvalidated,
  }), { initialProps: { enabled: true } });
  signal("a", 1);
  expect(m.load).not.toHaveBeenCalled();
  view.rerender({ enabled: false });
  view.rerender({ enabled: true });
  signal("a", 2);
  await waitFor(() => expect(view.result.current.maps.a).toEqual(map));
  expect(onInvalidated).toHaveBeenCalledTimes(1);
  expect(m.load).toHaveBeenCalledTimes(1);
});

it("resumes a cancelled verification for the same changed signal after leaving the viewport", async () => {
  m.load.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(map);
  const view = renderHook(({ enabled }) => usePublicActivityMaps(["a"], enabled, { deferInitialLoad: true }),
    { initialProps: { enabled: true } });
  signal("a", 1);
  signal("a", 2);
  expect(m.load).toHaveBeenCalledTimes(1);
  view.rerender({ enabled: false });
  view.rerender({ enabled: true });
  signal("a", 2);
  await waitFor(() => expect(view.result.current.maps.a).toEqual(map));
  expect(m.load).toHaveBeenCalledTimes(2);
  view.rerender({ enabled: false });
  view.rerender({ enabled: true });
  signal("a", 2);
  expect(m.load).toHaveBeenCalledTimes(2);
});

it("checks once when first seeing change signals newer than the feed request", async () => {
  m.services.auth.currentUser = { uid: "owner", isAnonymous: false };
  const view = renderHook(() => usePublicActivityMaps(["a"], true, { deferInitialLoad: true, previewRequestedAt: 1_000 }));
  act(() => {
    for (const listener of m.listeners) listener.next({ data: () => ({ seq: 1, changedAt: { toMillis: () => 1_001 } }) });
  });
  await waitFor(() => expect(view.result.current.maps.a).toEqual(map));
  expect(m.load).toHaveBeenCalledTimes(1);
});

it("revalidates once when permission changes prevent watching a stored preview's signals", async () => {
  const onInvalidated = vi.fn();
  m.load.mockResolvedValue(null);
  const view = renderHook(() => usePublicActivityMaps(["a"], true, { deferInitialLoad: true, onInvalidated }));
  act(() => m.listeners[0].error(new Error("permission-denied")));
  await waitFor(() => expect(view.result.current.maps.a).toBeNull());
  expect(onInvalidated).toHaveBeenCalledTimes(1);
  expect(m.load).toHaveBeenCalledTimes(1);
});

it("drops an in-flight map after a Redis revocation and clears any displayed map when the socket fails", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  vi.stubEnv("VITE_ORIDER_LOCAL_WORLD", "1");
  vi.stubEnv("VITE_ORIDER_LOCAL_ACTIVITY_MAP_REDIS", "1");
  m.services.firestore.app.options.projectId = "demo-orider-lab";
  m.services.auth.currentUser = { uid: "owner", getIdToken: async () => "emulator-token" };
  const socket = { send: vi.fn(), close: vi.fn(), onopen: vi.fn(), onmessage: (_: { data: string }) => {}, onclose: vi.fn() };
  const open = vi.fn();
  vi.stubGlobal("WebSocket", class { constructor() { open(); return socket; } });
  let settle!: (value: unknown) => void;
  m.load.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; })).mockResolvedValue(null);
  const view = renderHook(() => usePublicActivityMaps(["a"]));
  await waitFor(() => expect(open).toHaveBeenCalledOnce());
  const frame = { data: JSON.stringify({ v: 1, type: "activity_map_signal" }) };
  act(() => socket.onopen());
  expect(socket.send).toHaveBeenCalledWith(expect.stringContaining("emulator-token"));
  expect(m.listeners).toHaveLength(2);
  act(() => socket.onmessage(frame));
  // 월드가 붙어도 Firestore 신호는 유지한다(g1-web#4214).
  expect(m.listeners.every(listener => listener.unsubscribe.mock.calls.length === 0)).toBe(true);
  act(() => socket.onmessage(frame));
  await act(async () => settle(map));
  await waitFor(() => expect(view.result.current.maps).toEqual({ a: null }));
  m.load.mockResolvedValue(map);
  act(() => socket.onmessage(frame));
  await waitFor(() => expect(view.result.current.maps.a).toEqual(map));
  act(() => socket.onclose(new CloseEvent('close', { code: 1013 })));
  expect(view.result.current).toMatchObject({ maps: {}, failed: true });
  expect(m.listeners.filter(listener => !listener.unsubscribe.mock.calls.length)).toHaveLength(2);
  view.unmount();
});
it("signed-in production viewers use the hosted World with App Check and keep Firestore signals (g1-web#4214)", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldActivityMapSignalsEnabled: true });
  m.services.firestore.app.options.projectId = "miranae-orider-g1";
  m.user = { uid: "owner", isAnonymous: false };
  const current = { uid: "owner", isAnonymous: false, getIdToken: async () => "id-token" };
  m.services.auth.currentUser = current;
  Object.assign(m.services, { getAppCheckToken: vi.fn(async () => "app-check") });
  const socket = { send: vi.fn(), close: vi.fn(), onopen: vi.fn(), onmessage: (_: { data: string }) => {}, onclose: vi.fn() };
  const urls: string[] = [];
  vi.stubGlobal("WebSocket", class { constructor(url: string) { urls.push(url); return socket; } });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  const view = renderHook(() => usePublicActivityMaps(["a"]));
  try {
    await waitFor(() => expect(urls).toEqual(["wss://world.orider.co.kr/activity-map-signals"]));
    act(() => socket.onopen());
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ activityIds: ["a"], token: "id-token", appCheck: "app-check" });
    act(() => socket.onmessage({ data: JSON.stringify({ v: 1, type: "activity_map_signal" }) }));
    await waitFor(() => expect(view.result.current.maps.a).toEqual(map));
    expect(m.listeners.map(l => l.path)).toEqual(["activity_map_signals/a", "activity_map_viewer_signals/owner"]);
    expect(m.listeners.every(l => !l.unsubscribe.mock.calls.length)).toBe(true);
  } finally { view.unmount(); resetRuntimeConfigForTests(); }
});
it("anonymous production viewers stay on Firestore signals (g1-web#4214)", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldActivityMapSignalsEnabled: true });
  m.services.firestore.app.options.projectId = "miranae-orider-g1";
  const open = vi.fn();
  vi.stubGlobal("WebSocket", class { constructor() { open(); } });
  const view = renderHook(() => usePublicActivityMaps(["a"]));
  await act(async () => {});
  expect(open).not.toHaveBeenCalled();
  view.unmount(); resetRuntimeConfigForTests();
});
it("shares one connection across visible cards and refreshes only the changed activity", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  vi.stubEnv("VITE_ORIDER_LOCAL_WORLD", "1");
  vi.stubEnv("VITE_ORIDER_LOCAL_ACTIVITY_MAP_REDIS", "1");
  m.services.firestore.app.options.projectId = "demo-orider-lab";
  m.services.auth.currentUser = { uid: "owner", getIdToken: async () => "emulator-token" };
  const socket = { send: vi.fn(), close: vi.fn(), onopen: vi.fn(), onmessage: (_: { data: string }) => {} };
  const open = vi.fn();
  vi.stubGlobal("WebSocket", class { constructor() { open(); return socket; } });
  const first = renderHook(() => usePublicActivityMaps(["a"]));
  const second = renderHook(() => usePublicActivityMaps(["b"]));
  try {
    await waitFor(() => expect(open).toHaveBeenCalledOnce());
    act(() => socket.onopen());
    expect(JSON.parse(socket.send.mock.calls[0][0]).activityIds).toEqual(["a", "b"]);
    const frame = (activityId?: string) => ({ data: JSON.stringify({ v: 1, type: "activity_map_signal", activityId }) });
    act(() => socket.onmessage(frame()));
    await waitFor(() => expect(m.load).toHaveBeenCalledTimes(2));
    await act(async () => {});
    m.load.mockClear();
    act(() => socket.onmessage(frame("a")));
    await waitFor(() => expect(m.load).toHaveBeenCalledTimes(1));
    expect(m.load).toHaveBeenCalledWith(m.services, "a", expect.any(AbortSignal));
    expect(second.result.current.maps.b).toBeDefined();
  } finally { first.unmount(); second.unmount(); }
});
it("clears a Firestore-loaded map and rechecks access when the first World frame denies the activity (#1961)", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  vi.stubEnv("VITE_ORIDER_LOCAL_WORLD", "1");
  vi.stubEnv("VITE_ORIDER_LOCAL_ACTIVITY_MAP_REDIS", "1");
  m.services.firestore.app.options.projectId = "demo-orider-lab";
  m.services.auth.currentUser = { uid: "owner", getIdToken: async () => "emulator-token" };
  const socket = { send: vi.fn(), close: vi.fn(), onopen: vi.fn(), onmessage: (_: { data: string }) => {}, onclose: vi.fn() };
  const open = vi.fn();
  vi.stubGlobal("WebSocket", class { constructor() { open(); return socket; } });
  const view = renderHook(() => usePublicActivityMaps(["a"]));
  try {
    await waitFor(() => expect(open).toHaveBeenCalledOnce());
    // 월드가 붙기 전에 Firestore 기준값으로 지도를 받는다.
    signal("a", 1); viewerSignal(1);
    await waitFor(() => expect(view.result.current.maps.a).toEqual(map));
    // 그 사이 접근이 철회되어 월드 첫 프레임이 이 활동을 거부한다(Firestore 신호는 오지 않음).
    m.load.mockResolvedValue(null);
    m.load.mockClear();
    act(() => socket.onopen());
    act(() => socket.onmessage({ data: JSON.stringify({ v: 1, type: "activity_map_signal", deniedActivityIds: ["a"] }) }));
    expect(view.result.current.maps.a).toBeUndefined();
    await waitFor(() => expect(view.result.current.maps).toEqual({ a: null }));
    expect(m.load).toHaveBeenCalledWith(m.services, "a", expect.any(AbortSignal));
  } finally { view.unmount(); }
});
it("loads once every signal has a baseline and never polls", async () => {
  vi.useFakeTimers();
  const view = renderHook(() => usePublicActivityMaps(["a", "b"]));
  try {
    expect(m.load).not.toHaveBeenCalled();
    signal("a"); expect(m.load).not.toHaveBeenCalled();
    signal("b", 3); await act(async () => {}); expect(m.load).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(10 * 60_000); window.dispatchEvent(new Event("focus")); });
    expect(m.load).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); vi.useRealTimers(); }
});
it("reloads only when the public-state signal changes and keeps the same object for an unchanged revision", async () => {
  const { result } = renderHook(() => usePublicActivityMaps(["a"]));
  signal("a", 1); await waitFor(() => expect(result.current.maps.a).toEqual(map));
  const before = result.current;
  signal("a", 1); await act(async () => {}); expect(m.load).toHaveBeenCalledOnce();
  m.load.mockResolvedValue({ ...map }); signal("a", 2); await waitFor(() => expect(m.load).toHaveBeenCalledTimes(2)); await act(async () => {});
  expect(result.current).toBe(before);
});
it("replaces geometry when the refreshed revision changes", async () => {
  const { result } = renderHook(() => usePublicActivityMaps(["a"]));
  signal("a", 1); await waitFor(() => expect(result.current.maps.a).toEqual(map));
  const hidden = { ...map, revision: "r2", mapPreview: { encodedPolyline: null, imageUrl: null } }; m.load.mockResolvedValue(hidden);
  signal("a", 2); expect(result.current.maps.a).toEqual(map);
  await waitFor(() => expect(result.current.maps.a).toEqual(hidden));
});
it("does not restore stale geometry when the signalled reload fails", async () => {
  const { result } = renderHook(() => usePublicActivityMaps(["a"]));
  signal("a", 1); await waitFor(() => expect(result.current.maps.a).toEqual(map));
  m.load.mockRejectedValue(Error("offline")); signal("a", 2);
  await waitFor(() => expect(result.current.failed).toBe(true)); expect(result.current.maps).toEqual({});
});
it("still loads once when the signal subscription fails", async () => {
  const { result } = renderHook(() => usePublicActivityMaps(["a"]));
  act(() => m.listeners[0].error(Error("unavailable"))); await waitFor(() => expect(result.current.maps.a).toEqual(map));
});
it("clears offscreen maps, unsubscribes, and drops a late response", async () => {
  const { result, rerender } = renderHook(({ enabled }) => usePublicActivityMaps(["a"], enabled), { initialProps: { enabled: true } });
  signal("a", 1); await waitFor(() => expect(result.current.maps.a).toEqual(map));
  let done!: (value: unknown) => void; m.load.mockImplementation(() => new Promise(resolve => { done = resolve; }));
  signal("a", 2); rerender({ enabled: false });
  expect(result.current.maps).toEqual({}); expect(m.listeners[0].unsubscribe).toHaveBeenCalled();
  await act(async () => done(map)); expect(result.current.maps).toEqual({});
});
it("same UID identity replacement clears already verified geometry", async () => {
  const { result, rerender } = renderHook(() => usePublicActivityMaps(["a"]));
  signal("a", 1); await waitFor(() => expect(result.current.maps.a).toEqual(map));
  m.load.mockImplementation(() => new Promise(() => {})); m.user = { uid: "owner", isAnonymous: true }; m.services.auth.currentUser = m.user; rerender(); expect(result.current.maps).toEqual({});
});
it("a signed-in viewer also waits for and reloads on its relationship signal", async () => {
  m.user = { uid: "owner", isAnonymous: false }; m.services.auth.currentUser = m.user;
  const { result } = renderHook(() => usePublicActivityMaps(["a"]));
  signal("a", 1); await act(async () => {}); expect(m.load).not.toHaveBeenCalled();
  viewerSignal(); await waitFor(() => expect(result.current.maps.a).toEqual(map));
  const before = result.current; m.load.mockResolvedValue({ ...map });
  viewerSignal(1); await waitFor(() => expect(m.load).toHaveBeenCalledTimes(2)); await act(async () => {});
  expect(result.current).toBe(before);
});
it("an anonymous viewer does not subscribe to a relationship signal", () => {
  renderHook(() => usePublicActivityMaps(["a"]));
  expect(m.listeners.map(l => l.path)).toEqual(["activity_map_signals/a"]);
});
it("reloads once more after an in-flight load when a signal arrives meanwhile", async () => {
  let done!: (value: unknown) => void; m.load.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
  const { result } = renderHook(() => usePublicActivityMaps(["a"]));
  signal("a", 1); expect(m.load).toHaveBeenCalledOnce();
  signal("a", 2); signal("a", 3); expect(m.load).toHaveBeenCalledOnce();
  const fresh = { ...map, revision: "r2" }; m.load.mockResolvedValue(fresh);
  await act(async () => done(map));
  await waitFor(() => expect(result.current.maps.a).toEqual(fresh)); expect(m.load).toHaveBeenCalledTimes(2);
});
it("retries a failed load a few times without a new signal", async () => {
  vi.useFakeTimers();
  m.load.mockRejectedValue(Error("timeout"));
  const view = renderHook(() => usePublicActivityMaps(["a"]));
  try {
    signal("a", 1); await act(async () => {}); expect(view.result.current.failed).toBe(true);
    m.load.mockResolvedValue(map);
    await act(async () => { vi.advanceTimersByTime(5_000); }); await act(async () => {});
    expect(m.load).toHaveBeenCalledTimes(2); expect(view.result.current.maps.a).toEqual(map);
    await act(async () => { vi.advanceTimersByTime(10 * 60_000); }); expect(m.load).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); vi.useRealTimers(); }
});
it("stops retrying after the bounded attempts", async () => {
  vi.useFakeTimers();
  m.load.mockRejectedValue(Error("down"));
  const view = renderHook(() => usePublicActivityMaps(["a"]));
  try {
    signal("a", 1); await act(async () => {});
    for (const ms of [5_000, 20_000, 60_000, 10 * 60_000]) { await act(async () => { vi.advanceTimersByTime(ms); }); await act(async () => {}); }
    expect(m.load).toHaveBeenCalledTimes(4);
  } finally { view.unmount(); vi.useRealTimers(); }
});
