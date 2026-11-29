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

it("거부된 활동이 섞여도 나머지 활동의 월드 신호를 유지하고, 다시 붙을 때 거부 활동은 빼고 구독한다(g1-web#4249)", async () => {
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
    const mixed = vi.fn(), deniedOnly = vi.fn();
    const stopMixed = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a1", "a2"], mixed);
    const stopDenied = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["a2"], deniedOnly);
    await vi.advanceTimersByTimeAsync(30);
    expect(sockets).toHaveLength(1);
    sockets[0]!.onopen?.();
    expect(sockets[0]!.sent[0]!.activityIds).toEqual(["a1", "a2"]);
    sockets[0]!.onmessage?.(frame({ deniedActivityIds: ["a2"] }));
    expect(mixed).toHaveBeenLastCalledWith(true, false);
    mixed.mockClear(); deniedOnly.mockClear();
    sockets[0]!.onmessage?.(frame({ activityId: "a1" }));
    expect(mixed).toHaveBeenCalledWith(true, false);
    expect(deniedOnly).not.toHaveBeenCalled();
    // 일시 끊김 뒤 다시 붙을 때는 거부된 활동을 빼고 구독한다.
    sockets[0]!.onclose?.({ code: 1013 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen?.();
    expect(sockets[1]!.sent[0]!.activityIds).toEqual(["a1"]);
    stopMixed(); stopDenied();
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

it("거부 목록을 받은 뒤에도 4003 으로 닫히면 재연결하지 않고, 범위가 바뀌면 거부 활동을 뺀 채 다시 붙는다(#1938 + g1-web#4249)", async () => {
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
    // 범위가 바뀌면 4003 정지가 풀리고, 거부된 b2 는 월드 구독에서 빠진다.
    const stopSecond = subscribeActivityMapSignals(services, user, "ws://world.test/activity-map-signals", ["b3"], vi.fn());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets.length).toBeGreaterThan(1);
    const last = sockets[sockets.length - 1]!;
    last.onopen?.();
    expect(last.sent[0]!.activityIds).toEqual(["b1", "b3"]);
    stopFirst(); stopSecond();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
