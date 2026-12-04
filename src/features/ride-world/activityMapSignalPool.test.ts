import { afterEach, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { activityMapWorldEndpoint, subscribeActivityMapSignals } from "./activityMapSignalPool";
import { logClientError } from "../../services/errorLogger";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";

vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("./worldReadiness", () => ({
  watchWorldReadiness: (_endpoint: string, listener: (ready: boolean) => void) => { listener(true); return () => {}; },
}));

const member = { uid: "member", isAnonymous: false } as User;

afterEach(() => resetRuntimeConfigForTests({}));

it("운영 설정을 물려받은 스테이지는 운영 월드 활동 지도 신호에 붙지 않는다(#1931)", () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldActivityMapSignalsEnabled: true });
  expect(activityMapWorldEndpoint("miranae-orider-g1", member)).toBe("wss://world.orider.co.kr/activity-map-signals");
  for (const stage of [{ appEnvironment: "stage" }, { deploymentProfile: "production-parity-stage" }, { deploymentProfile: "bundled-development" }]) {
    resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldActivityMapSignalsEnabled: true, ...stage } as never);
    expect(activityMapWorldEndpoint("miranae-orider-g1", member)).toBeUndefined();
  }
});

it("거부된 활동만 보는 리스너에는 준비를 알리지 않고, 허용되면 알리며, 다시 붙을 때 거부 활동도 다시 확인받는다(g1-web#4249·#4262, #1961)", async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void; onclose?: (event: { code: number }) => void; onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    sent: { activityIds: string[] }[] = [];
    constructor() { sockets.push(this); }
    send(data: string) { this.sent.push(JSON.parse(data)); }
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const frame = (value: object) => ({ data: JSON.stringify({ v: 1, type: "activity_map_signal", ...value }) });
  try {
    const user = { uid: "member", isAnonymous: false, getIdToken: async () => "token" } as unknown as User;
    const services = { auth: { currentUser: user }, getAppCheckToken: async () => "app-check" } as unknown as FirebaseServices;
    const mixed = vi.fn(), deniedOnly = vi.fn(), coverage = vi.fn();
    const stopMixed = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a1", "a2"], mixed);
    const stopDenied = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a2"], deniedOnly);
    const stopCoverage = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a1", "a2"], coverage, true);
    await vi.advanceTimersByTimeAsync(30);
    expect(sockets).toHaveLength(1);
    sockets[0]!.onopen?.();
    expect(sockets[0]!.sent[0]!.activityIds).toEqual(["a1", "a2"]);
    sockets[0]!.onmessage?.(frame({ deniedActivityIds: ["a2"] }));
    expect(mixed).toHaveBeenLastCalledWith(true, false);
    expect(coverage).toHaveBeenLastCalledWith(true, false, undefined, false, false);
    // 거부 전용 리스너는 준비 대신 거부를 받아 이미 받은 지도의 권한을 다시 확인한다(#1961).
    expect(deniedOnly).toHaveBeenLastCalledWith(false, false, true);
    // 이미 거부가 확인된 활동을 나중에 구독하면 즉시 거부만 알린다.
    const lateDenied = vi.fn();
    const stopLate = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a2"], lateDenied);
    expect(lateDenied).toHaveBeenCalledExactlyOnceWith(false, false, true);
    mixed.mockClear(); deniedOnly.mockClear();
    sockets[0]!.onmessage?.(frame({ activityId: "a1" }));
    expect(mixed).toHaveBeenCalledWith(true, false, undefined, true);
    expect(deniedOnly).not.toHaveBeenCalled();
    // 월드가 다시 허용하면 그 활동의 리스너에 준비와 변경을 알린다.
    sockets[0]!.onmessage?.(frame({ activityId: "a2", allowedActivityIds: ["a2"] }));
    expect(deniedOnly).toHaveBeenLastCalledWith(true, false, undefined, true);
    expect(lateDenied).toHaveBeenLastCalledWith(true, false, undefined, true);
    expect(coverage).toHaveBeenLastCalledWith(true, false, undefined, true, true);
    // 다시 거부되면 준비 해제로 알린다.
    sockets[0]!.onmessage?.(frame({ activityId: "a2", deniedActivityIds: ["a2"] }));
    expect(deniedOnly).toHaveBeenLastCalledWith(false, false, true, true);
    // 일시 끊김 뒤 다시 붙을 때는 거부된 활동도 다시 구독해 월드가 권한을 다시 확인하게 한다.
    sockets[0]!.onclose?.({ code: 1013 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen?.();
    expect(sockets[1]!.sent[0]!.activityIds).toEqual(["a1", "a2"]);
    deniedOnly.mockClear();
    sockets[1]!.onmessage?.(frame({}));
    expect(deniedOnly).toHaveBeenLastCalledWith(true, false);
    stopLate();
    stopMixed(); stopDenied(); stopCoverage();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("reports an explicit peer denial while the anchor batch is still pending", async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onmessage?: (event: { data: string }) => void;
    constructor() { sockets.push(this); }
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  try {
    const services = { auth: { currentUser: null } } as unknown as FirebaseServices;
    const endpoint = "ws://world.test/activity-map-signals";
    const stopAnchor = subscribeActivityMapSignals(services, null, endpoint, ["anchor"], vi.fn());
    await vi.advanceTimersByTimeAsync(30);
    const coverage = vi.fn();
    const stopCoverage = subscribeActivityMapSignals(services, null, endpoint, ["anchor", "peer"], coverage, true);
    await vi.advanceTimersByTimeAsync(30);
    expect(sockets).toHaveLength(2);
    expect(coverage).not.toHaveBeenCalled();
    sockets[1]!.onmessage?.({ data: JSON.stringify({ v: 1, type: "activity_map_signal", deniedActivityIds: ["peer"] }) });
    expect(coverage).toHaveBeenCalledExactlyOnceWith(false, false, true, false, false);
    stopCoverage();
    stopAnchor();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("거부 목록에 구독하지 않은 활동이 있으면 범위 오류로 다시 붙는다(g1-web#4249)", async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void; onclose?: (event: { code: number }) => void; onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    constructor() { sockets.push(this); }
    send() {}
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  try {
    const user = { uid: "member2", isAnonymous: false, getIdToken: async () => "token" } as unknown as User;
    const services = { auth: { currentUser: user }, getAppCheckToken: async () => "app-check" } as unknown as FirebaseServices;
    const listener = vi.fn();
    const stop = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a1"], listener);
    await vi.advanceTimersByTimeAsync(30);
    sockets[0]!.onmessage?.({ data: JSON.stringify({ v: 1, type: "activity_map_signal", deniedActivityIds: ["other"] }) });
    expect(listener).toHaveBeenLastCalledWith(false, true);
    stop();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("keeps existing subscriptions live while appending and dropping other activity IDs", async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    close = vi.fn();
    send = vi.fn();
    constructor() { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const user = { uid: "member-page", isAnonymous: false, getIdToken: async () => "token" } as unknown as User;
  const services = { auth: { currentUser: user }, getAppCheckToken: async () => "app-check" } as unknown as FirebaseServices;
  const first = vi.fn(), added = vi.fn(), retained = vi.fn();
  const endpoint = "ws://world.test/activity-map-signals";
  const stopFirst = subscribeActivityMapSignals(services, user, endpoint, ["page-one"], first);
  let stopAdded: (() => void) | undefined, stopRetained: (() => void) | undefined;
  const frame = (activityId?: string) => ({ data: JSON.stringify({ v: 1, type: "activity_map_signal", activityId }) });
  try {
    await vi.advanceTimersByTimeAsync(30);
    sockets[0]!.onmessage?.(frame());
    expect(first).toHaveBeenCalledExactlyOnceWith(true, false);
    first.mockClear();
    stopAdded = subscribeActivityMapSignals(services, user, endpoint, ["page-two"], added);
    await vi.advanceTimersByTimeAsync(30);
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.close).not.toHaveBeenCalled();
    sockets[1]!.onopen?.();
    expect(sockets[1]!.send).toHaveBeenCalledWith(expect.stringContaining('["page-two"]'));
    sockets[1]!.onmessage?.(frame());
    expect(added).toHaveBeenCalledExactlyOnceWith(true, false);
    expect(first).not.toHaveBeenCalled();
    sockets[0]!.onmessage?.(frame("page-one"));
    expect(first).toHaveBeenCalledExactlyOnceWith(true, false, undefined, true);
    stopRetained = subscribeActivityMapSignals(services, user, endpoint, ["page-one"], retained);
    expect(retained).toHaveBeenCalledExactlyOnceWith(true, false);
    stopAdded();
    stopAdded = undefined;
    await vi.advanceTimersByTimeAsync(30);
    expect(sockets[1]!.close).toHaveBeenCalledOnce();
    expect(sockets[0]!.close).not.toHaveBeenCalled();
    expect(retained).toHaveBeenCalledTimes(1);
  } finally { stopFirst(); stopAdded?.(); stopRetained?.(); vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it("4003 으로 닫히면 같은 범위로 재연결하지 않고 한 번만 보고한다(#1938)", async () => {
  vi.mocked(logClientError).mockClear();
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void; onclose?: (event: { code: number }) => void; onerror?: () => void; onmessage?: () => void;
    constructor() { sockets.push(this); }
    send() {}
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const user = { uid: "member", isAnonymous: false, getIdToken: async () => "token" } as unknown as User;
  const services = { auth: { currentUser: user }, getAppCheckToken: async () => "app-check" } as unknown as FirebaseServices;
  const listener = vi.fn();
  const stop = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a1"], listener);
  await vi.advanceTimersByTimeAsync(30);
  expect(sockets).toHaveLength(1);
  sockets[0]!.onclose?.({ code: 4003 });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sockets).toHaveLength(1);
  expect(listener).toHaveBeenLastCalledWith(false, true);
  expect(vi.mocked(logClientError)).toHaveBeenCalledTimes(1);
  stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("거부 목록을 받은 뒤에도 4003 으로 닫히면 재연결하지 않고, 범위가 바뀌면 전체 범위로 다시 붙는다(#1938 + g1-web#4249)", async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void; onclose?: (event: { code: number }) => void; onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    sent: { activityIds: string[] }[] = [];
    constructor() { sockets.push(this); }
    send(data: string) { this.sent.push(JSON.parse(data)); }
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  try {
    const user = { uid: "member3", isAnonymous: false, getIdToken: async () => "token" } as unknown as User;
    const services = { auth: { currentUser: user }, getAppCheckToken: async () => "app-check" } as unknown as FirebaseServices;
    const first = vi.fn();
    const stopFirst = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["b1", "b2"], first);
    await vi.advanceTimersByTimeAsync(30);
    sockets[0]!.onopen?.();
    sockets[0]!.onmessage?.({ data: JSON.stringify({ v: 1, type: "activity_map_signal", deniedActivityIds: ["b2"] }) });
    sockets[0]!.onclose?.({ code: 4003 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(1);
    // 범위가 바뀌면 4003 정지가 풀리고, 거부됐던 b2 도 월드가 다시 확인하도록 구독한다.
    const stopSecond = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["b3"], vi.fn());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets.length).toBeGreaterThan(1);
    const last = sockets[sockets.length - 1]!;
    last.onopen?.();
    expect(last.sent[0]!.activityIds).toEqual(["b1", "b2", "b3"]);
    stopFirst(); stopSecond();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("여러 배치 중 한 배치만 4003 으로 닫히면 그 배치만 빼고 나머지는 다시 붙는다(#1961)", async () => {
  vi.useFakeTimers();
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void; onclose?: (event: { code: number }) => void; onerror?: () => void;
    onmessage?: (event: { data: string }) => void;
    sent: { activityIds: string[] }[] = [];
    constructor() { sockets.push(this); }
    send(data: string) { this.sent.push(JSON.parse(data)); }
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  try {
    const user = { uid: "member4", isAnonymous: false, getIdToken: async () => "token" } as unknown as User;
    const services = { auth: { currentUser: user }, getAppCheckToken: async () => "app-check" } as unknown as FirebaseServices;
    const ids = Array.from({ length: 150 }, (_, index) => `c${String(index).padStart(3, "0")}`);
    const all = vi.fn(), tail = vi.fn();
    const stopAll = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ids, all);
    const stopTail = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ids.slice(0, 10), tail);
    await vi.advanceTimersByTimeAsync(30);
    expect(sockets).toHaveLength(2);
    sockets.forEach(socket => socket.onopen?.());
    const [first, second] = sockets.map(socket => socket.sent[0]!.activityIds);
    sockets[0]!.onclose?.({ code: 4003 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(3);
    sockets[2]!.onopen?.();
    expect(sockets[2]!.sent[0]!.activityIds).toEqual(second);
    sockets[2]!.onmessage?.({ data: JSON.stringify({ v: 1, type: "activity_map_signal" }) });
    expect(all).toHaveBeenLastCalledWith(true, false);
    // 차단된 배치의 활동만 보는 리스너에는 준비를 알리지 않는다.
    expect(first).toContain("c000");
    expect(tail).toHaveBeenLastCalledWith(false, false, true);
    // 남은 배치도 4003 이면 더 이상 다시 붙지 않는다.
    sockets[2]!.onclose?.({ code: 4003 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(3);
    stopAll(); stopTail();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
