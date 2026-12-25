import { afterEach, expect, it, vi } from "vitest";
import { followWorldSignal } from "./followWorldSignal";

vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("./worldReadiness", () => ({
  watchWorldReadiness: (_url: string, listener: (ready: boolean) => void) => { listener(true); return () => {}; },
}));

type Handler = (event: { code?: number; data?: string }) => void;
class FakeSocket {
  static all: FakeSocket[] = [];
  handlers = new Map<string, Handler>();
  constructor() { FakeSocket.all.push(this); }
  addEventListener(type: string, handler: Handler) { this.handlers.set(type, handler); }
  send() {}
  close() {}
  emit(type: string, event: { code?: number; data?: string } = {}) { this.handlers.get(type)?.(event); }
}

afterEach(() => {
  FakeSocket.all = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function acceptThenClose(socket: FakeSocket, openFor: number) {
  socket.emit("open");
  socket.emit("message", { data: "{}" });
  await vi.advanceTimersByTimeAsync(openFor);
  socket.emit("close", { code: 1013 });
}

it("첫 신호 뒤 바로 닫히면 재연결 간격을 계속 늘린다(g1-web#4248)", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  const stop = followWorldSignal("wss://world.test/notification-signals", async () => ({}), () => true, () => {}, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  const gaps: number[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const count = FakeSocket.all.length;
    await acceptThenClose(FakeSocket.all[count - 1]!, 100);
    const closedAt = Date.now();
    while (FakeSocket.all.length === count) await vi.advanceTimersByTimeAsync(100);
    gaps.push(Date.now() - closedAt);
  }
  expect(gaps).toEqual([500, 1000, 2000, 4000]);
  stop();
});

it("한동안 유지된 연결이 닫히면 재연결 간격을 처음으로 되돌린다", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  const stop = followWorldSignal("wss://world.test/notification-signals", async () => ({}), () => true, () => {}, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  await acceptThenClose(FakeSocket.all[0]!, 100);
  await vi.advanceTimersByTimeAsync(500);
  await acceptThenClose(FakeSocket.all[1]!, 100);
  await vi.advanceTimersByTimeAsync(1000);
  await acceptThenClose(FakeSocket.all[2]!, 60_000);
  await vi.advanceTimersByTimeAsync(500);
  expect(FakeSocket.all).toHaveLength(4);
  stop();
});

it("연결이 성립한 뒤 토큰 만료(4001)로 닫히면 보고하지 않고 다시 연결한다", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  const disconnected = vi.fn();
  const report = vi.fn();
  const stop = followWorldSignal("wss://world.test/notification-signals", async () => ({}), () => true, disconnected, report);
  await vi.advanceTimersByTimeAsync(0);
  FakeSocket.all[0]!.emit("open");
  FakeSocket.all[0]!.emit("message", { data: "{}" });
  FakeSocket.all[0]!.emit("close", { code: 4001 });
  expect(report).not.toHaveBeenCalled();
  expect(disconnected).toHaveBeenCalledExactlyOnceWith(4001);
  await vi.advanceTimersByTimeAsync(500);
  expect(FakeSocket.all).toHaveLength(2);
  stop();
});

it("첫 신호 전에 4001 로 닫히면 보고한다", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  const report = vi.fn();
  const stop = followWorldSignal("wss://world.test/notification-signals", async () => ({}), () => true, () => {}, report);
  await vi.advanceTimersByTimeAsync(0);
  FakeSocket.all[0]!.emit("open");
  FakeSocket.all[0]!.emit("close", { code: 4001 });
  expect(report).toHaveBeenCalledExactlyOnceWith("RideWorld.signalClosed", expect.any(Error),
    expect.objectContaining({ code: 4001, connectedMs: null }));
  stop();
});

it("비정상 종료(1006) 보고에 탭 표시 상태·네트워크 상태·연결 유지 시간을 담는다", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("document", { visibilityState: "hidden" });
  vi.stubGlobal("navigator", { onLine: false });
  const report = vi.fn();
  const stop = followWorldSignal("wss://world.test/notification-signals", async () => ({}), () => true, () => {}, report);
  await vi.advanceTimersByTimeAsync(0);
  FakeSocket.all[0]!.emit("open");
  FakeSocket.all[0]!.emit("message", { data: "{}" });
  await vi.advanceTimersByTimeAsync(1500);
  FakeSocket.all[0]!.emit("close", { code: 1006 });
  expect(report).toHaveBeenCalledExactlyOnceWith("RideWorld.signalClosed", expect.any(Error), {
    endpoint: "wss://world.test/notification-signals", code: 1006, visibility: "hidden", online: false, connectedMs: 1500,
  });
  stop();
});
