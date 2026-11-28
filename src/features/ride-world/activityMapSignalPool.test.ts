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

it("4003 으로 닫히면 같은 범위로 재연결하지 않고 한 번만 보고한다(#1938)", async () => {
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
