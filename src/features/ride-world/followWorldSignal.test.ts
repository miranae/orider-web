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
