import { spectatorViewDiagnostics } from "./spectatorViewDiagnostics";
import type { WorldEventFrame } from "./useWorldEvent";

afterEach(() => { vi.useRealTimers(); });

const rider = { id: "marker", uid: "rider", kind: "virtual" as const, status: "riding" as const, lat: 37, lon: 127, capturedAt: 100 };
const frame = (revision: number, markers = [rider]): WorldEventFrame =>
  ({ eventId: "meeting", revision, updatedAt: revision, viewers: 1, roster: [], markers, spectatorDiagnostics: true });

it("첫 수신과 지도 반영, 30초 요약과 마지막 기록을 따로 보낸다", () => {
  vi.useFakeTimers();
  const send = vi.fn();
  const socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket;
  const recovered = vi.fn();
  const diagnostics = spectatorViewDiagnostics("meeting", socket, 0, null, null, recovered);
  const messages = () => send.mock.calls.map(([data]) => JSON.parse(data as string));
  const first = frame(1);
  diagnostics.receive(first, 100);
  expect(messages()).toMatchObject([{ stage: "first_frame", revision: 1, receivedFrames: 1, appliedUpdates: 0, reconnectMs: null }]);
  diagnostics.mapRendered(first, [{ uid: "rider", sampledAtMs: 90 }]);
  expect(messages()).toHaveLength(1);
  diagnostics.mapRendered(first, [{ uid: "rider", sampledAtMs: 100 }]);
  diagnostics.mapRendered(first, [{ uid: "rider", sampledAtMs: 100 }]);
  expect(messages()[1]).toMatchObject({ stage: "first_applied", appliedRevision: 1, appliedUpdates: 1 });
  expect(recovered).toHaveBeenCalledOnce();
  diagnostics.receive(frame(2), 40);
  vi.advanceTimersByTime(30_000);
  expect(messages()[2]).toMatchObject({ stage: "summary", revision: 2, receivedFrames: 1, appliedUpdates: 1, receivedBytes: 140 });
  diagnostics.receive(frame(3, []), 20);
  diagnostics.stop(true);
  expect(messages()[3]).toMatchObject({ stage: "final", revision: 3, receivedFrames: 0, receivedBytes: 20 });
});

it("코스 위치만 있는 실내 마커도 새 위치로 센다", () => {
  const send = vi.fn();
  const socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket;
  const diagnostics = spectatorViewDiagnostics("meeting", socket, 0, null, null, vi.fn());
  diagnostics.receive(frame(1, [{ ...rider, lat: null, lon: null, courseRatio: 0 } as never]), 10);
  expect(JSON.parse(send.mock.calls[0]![0] as string)).toMatchObject({ receivedFrames: 1, firstPositionMs: expect.any(Number) });
  diagnostics.stop(false);
});
