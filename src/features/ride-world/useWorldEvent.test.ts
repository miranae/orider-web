import { act, renderHook, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { isProductionWorldEventEnabled, isProductionWorldSignalEnabled, placeWorldMarkers, useWorldEvent, worldLocation } from "./useWorldEvent";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";
import { logClientError } from "../../services/errorLogger";
import { roomFrame, roomMessage, roomSample, rosterMessage } from "../../__tests__/fixtures/roomFrame";

const control = vi.hoisted(() => ({
  services: { getAppCheckToken: vi.fn(async (_force?: boolean) => "app-check" as string | null) },
}));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => control.services }));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
const readiness = vi.hoisted(() => ({ watched: [] as string[], unready: new Set<string>() }));
vi.mock("./worldReadiness", () => ({ watchWorldReadiness: (url: string, listener: (ready: boolean) => void) => {
  readiness.watched.push(url);
  listener(!readiness.unready.has(url));
  return () => {};
} }));

class FakeSocket extends EventTarget {
  static instances: FakeSocket[] = [];
  static OPEN = 1; static CLOSING = 2;
  readyState = 0;
  binaryType = "blob";
  sent: Record<string, unknown>[] = [];
  constructor(readonly url: string) { super(); FakeSocket.instances.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  receive(data: unknown) { this.dispatchEvent(new MessageEvent("message", { data: data instanceof ArrayBuffer ? data : JSON.stringify(data) })); }
  /** 방 진입: room, 전체 roster, 첫 프레임. */
  join(frame: Parameters<typeof roomFrame>[0] = {}, roster: Parameters<typeof rosterMessage>[0] = [{ number: 1, uid: "rider-one" }, { number: 2, uid: "rider-two" }]) {
    this.receive(roomMessage("meeting", frame.epoch));
    this.receive(rosterMessage(roster, frame.epoch));
    this.receive(roomFrame(frame));
  }
  close(code = 1000) { if (this.readyState >= 2) return; this.readyState = 3; this.dispatchEvent(Object.assign(new Event("close"), { code })); }
}
const user = { uid: "member", getIdToken: vi.fn(async (force?: boolean) => force ? "fresh-id" : "id") } as unknown as User;
const people = [
  { number: 1, positionM: 2600, progressM: 2600, rank: 1, speedMps: 8, ageMs: 200 },
  { number: 2, positionM: 2500, progressM: 2500, rank: 2 },
];

beforeEach(() => { FakeSocket.instances = []; readiness.watched = []; readiness.unready.clear(); vi.clearAllMocks(); vi.stubGlobal("WebSocket", FakeSocket); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); resetRuntimeConfigForTests(); });

it("운영 관전 월드는 플래그를 켠 운영 Firebase 프로젝트에서만 쓴다", () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1" });
  expect(isProductionWorldEventEnabled()).toBe(false);
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  expect(isProductionWorldEventEnabled()).toBe(true);
  resetRuntimeConfigForTests({ firebaseProjectId: "another-project", worldEventViewsEnabled: true });
  expect(isProductionWorldEventEnabled()).toBe(false);
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true, useEmulators: true });
  expect(isProductionWorldEventEnabled()).toBe(false);
  for (const deploymentProfile of ["production-parity-stage", "bundled-development"] as const) {
    resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true, deploymentProfile });
    expect(isProductionWorldEventEnabled()).toBe(false);
  }
  // 운영 Firebase 프로젝트를 공유하는 기존 stage 구성은 deploymentProfile이 없어도 운영 월드에 구독하지 않는다.
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true, appEnvironment: "stage" });
  expect(isProductionWorldEventEnabled()).toBe(false);
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true, deploymentProfile: "bundled-production" });
  expect(isProductionWorldEventEnabled()).toBe(true);
});

it("플래그가 꺼져 있거나 운영 요청이 아니면 연결하지 않는다", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1" });
  renderHook(() => useWorldEvent("meeting", user, null, undefined, false, true));
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  renderHook(() => useWorldEvent("meeting", user));
  await act(async () => {});
  expect(FakeSocket.instances).toHaveLength(0);
});

it("운영 구독에 App Check 토큰을 보내고 4001 만료 뒤 새 토큰으로 다시 연결한다", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  const { result } = renderHook(() => useWorldEvent("meeting", user, "rider-two", undefined, false, true));
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
  const first = FakeSocket.instances[0]!;
  expect(first.url).toBe("wss://world.orider.co.kr/events");
  act(() => first.open());
  expect(first.sent[0]).toMatchObject({ v: 1, type: "event_subscribe", eventId: "meeting", token: "id", appCheck: "app-check", guest: false });
  expect(first.sent[0]).not.toHaveProperty("track");
  expect(first.sent[0]).toMatchObject({ room: [1] });
  expect(first.binaryType).toBe("arraybuffer");
  act(() => first.join());
  expect(result.current?.revision).toBe(1);
  vi.useFakeTimers();
  act(() => first.close(4001));
  expect(result.current).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const second = FakeSocket.instances[1]!;
  act(() => second.open());
  expect(second.sent[0]).toMatchObject({ token: "fresh-id", appCheck: "app-check" });
  expect(control.services.getAppCheckToken).toHaveBeenLastCalledWith(true);
});

it("운영 신호 전용 구독은 토픽별 플래그가 켜졌을 때만 운영 월드에 연결한다(g1-web#4214)", async () => {
  const signal = (topic?: "discord" | "spectator") => ({ topic, changed: vi.fn(), disconnected: vi.fn(), phaseChanged: vi.fn() });
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  expect(isProductionWorldSignalEnabled()).toBe(false);
  renderHook(() => useWorldEvent("meeting", user, undefined, signal(), false, true));
  await act(async () => {});
  expect(FakeSocket.instances).toHaveLength(0);
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true, worldAccountSignalsEnabled: true });
  expect(isProductionWorldSignalEnabled("discord")).toBe(true);
  expect(isProductionWorldSignalEnabled("spectator")).toBe(false);
  const meeting = signal();
  renderHook(() => useWorldEvent("meeting", user, undefined, meeting, false, true));
  renderHook(() => useWorldEvent("meeting", user, undefined, signal("spectator"), false, true));
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
  const socket = FakeSocket.instances[0]!;
  expect(socket.url).toBe("wss://world.orider.co.kr/events");
  act(() => socket.open());
  expect(socket.sent[0]).toMatchObject({ type: "event_subscribe", eventId: "meeting", signalOnly: true, appCheck: "app-check" });
  act(() => socket.receive({ v: 1, type: "event_signal", eventId: "meeting", meetingVersion: "1700000000:000000001" }));
  expect(meeting.changed).toHaveBeenCalledWith("1700000000:000000001");
  act(() => socket.receive({ v: 1, type: "event_signal", eventId: "meeting", meetingPhase: "LIVE" }));
  expect(meeting.phaseChanged).toHaveBeenCalledWith("LIVE");
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true, worldSpectatorSignalsEnabled: true });
  expect(isProductionWorldSignalEnabled("spectator")).toBe(true);
});

it("App Check 토큰이 없으면 운영 월드에 연결하지 않는다", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  control.services.getAppCheckToken.mockResolvedValue(null);
  const { result } = renderHook(() => useWorldEvent("meeting", user, null, undefined, false, true));
  await waitFor(() => expect(control.services.getAppCheckToken).toHaveBeenCalled());
  expect(FakeSocket.instances).toHaveLength(0);
  expect(result.current).toBeNull();
});

async function connect(track: string | null = null, eventId = "meeting") {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  control.services.getAppCheckToken.mockResolvedValue("app-check");
  const hook = renderHook(({ selected }) => useWorldEvent(eventId, user, selected, undefined, false, true),
    { initialProps: { selected: track } });
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
  const socket = FakeSocket.instances[0]!;
  act(() => socket.open());
  return { ...hook, socket };
}

it("프레임의 센서·진행값을 마커로 옮기고, 선택을 바꾸면 다시 구독하지 않고 같은 프레임에서 선택 격차를 낸다", async () => {
  const { result, rerender, socket } = await connect("rider-one");
  act(() => socket.join({ serverTimeMs: 1_800_000_000_000, people: [{ ...people[0]!, sensor: { powerW: 245, heartRate: 150, ageMs: 200 } }, people[1]!] }));
  expect(result.current).toMatchObject({ eventId: "meeting", revision: 1, updatedAt: 1_800_000_000_000, viewers: 1, track: "rider-one",
    roster: [{ uid: "rider-one", state: "riding" }, { uid: "rider-two", state: "riding" }] });
  expect(result.current!.markers[0]).toMatchObject({ uid: "rider-one", capturedAt: 1_799_999_999_800, power: 245, hr: 150,
    powerExpiresAtMs: 1_800_000_009_800, progressM: 2600, rank: 1, gapToLeaderM: 0, speedMps: 8, lat: null, courseRatio: 0.26 });
  expect(result.current!.markers[1]).toMatchObject({ rank: 2, gapToLeaderM: 100, gapToSelectedM: 100 });
  rerender({ selected: "rider-two" });
  expect(socket.sent).toHaveLength(1);
  expect(result.current).toMatchObject({ track: "rider-two", markers: [{ gapToSelectedM: -100 }, { gapToSelectedM: 0 }] });
});

it("위경도 행은 순위가 있어도 GPS 를 쓰고, 코스 위치 행은 화면 코스 위에 놓는다", async () => {
  const { result, socket } = await connect();
  act(() => socket.join({ people: [
    { number: 1, outdoor: { lat: 37.5, lon: 127, headingDeg: 90, distanceM: 1200 }, status: 5, rank: 2, progressM: 4000 },
    { number: 2, positionM: 5000, progressM: 5000, rank: 1 },
  ] }));
  const [gps, indoor] = result.current!.markers;
  expect(gps).toMatchObject({ lat: 37.5, lon: 127, heading: 90, distanceM: 1200, courseRatio: null, progressM: null, rank: 2,
    gapToLeaderM: 1000, eventStatus: "lost_signal" });
  expect(placeWorldMarkers([gps!, indoor!], null)).toHaveLength(1);
  const course = { points: [{ lat: 37, lon: 127 }, { lat: 37.1, lon: 127 }], distanceM: 10_000 };
  const placed = placeWorldMarkers([gps!, indoor!], course);
  expect(placed[0]).toMatchObject({ lat: 37.5, lon: 127 });
  expect(placed[1]!.lat).toBeCloseTo(37.05, 6);
});

it("계정 없는 공개 행은 배번만 가지며, room 을 받으면 이전 이름표를 버린다", async () => {
  const { result, socket } = await connect();
  act(() => socket.join({ people }, [{ number: 1, bib: 7 }, { number: 2, bib: 8 }]));
  expect(result.current!.markers.map(m => [m.id, m.uid, m.bib])).toEqual([["#1", undefined, 7], ["#2", undefined, 8]]);
  expect(result.current!.roster).toEqual([]);
  act(() => socket.receive(roomMessage("meeting", 2)));
  act(() => socket.receive(rosterMessage([{ number: 2, uid: "rider-two" }], 2)));
  act(() => socket.receive(roomFrame({ epoch: 1, seq: 9, people })));
  expect(result.current!.markers).toHaveLength(2);
  act(() => socket.receive(roomFrame({ epoch: 2, people })));
  expect(result.current!.markers.map(m => m.uid)).toEqual(["rider-two"]);
});

it("방이 진단을 요청하면 프레임에 옮기고 브라우저 보고를 보낸다", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  const visit = { disconnectedAt: null, mapRendered: null };
  const { result, unmount } = renderHook(() => useWorldEvent("meeting", user, null, undefined, false, true, visit));
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
  const socket = FakeSocket.instances[0]!;
  act(() => socket.open());
  act(() => {
    socket.receive(roomMessage("meeting", 1, true));
    socket.receive(rosterMessage([{ number: 1, uid: "rider-one" }]));
    socket.receive(roomFrame({ people: [people[0]!] }));
  });
  expect(result.current?.spectatorDiagnostics).toBe(true);
  expect(socket.sent[1]).toMatchObject({ type: "event_view_diagnostic", stage: "first_frame", receivedFrames: 1 });
  unmount();
});

it("깨진 프레임은 버리고 한 번만 기록하며 연결을 유지한다", async () => {
  const { result, socket } = await connect();
  act(() => socket.join({ people }));
  act(() => socket.receive(new ArrayBuffer(4)));
  act(() => socket.receive(new ArrayBuffer(4)));
  act(() => socket.receive(roomFrame({ seq: 2, people })));
  expect(result.current?.revision).toBe(2);
  expect(socket.readyState).toBe(1);
  expect(vi.mocked(logClientError).mock.calls.filter(([source]) => source === "RideWorld.roomMessage")).toHaveLength(1);
});

it("다른 이벤트의 방 메시지는 쓰지 않는다", async () => {
  const { result, socket } = await connect();
  act(() => socket.receive(roomMessage("other")));
  act(() => socket.receive(rosterMessage([{ number: 1, uid: "rider-one" }])));
  act(() => socket.receive(roomFrame({ people })));
  expect(result.current).toBeNull();
});

it("서버와 함께 쓰는 시험 바이트를 마커로 옮긴다. 모르는 상태는 주행 중으로 보지 않고, 규격 밖 행만 버린다", async () => {
  const reports = () => vi.mocked(logClientError).mock.calls.filter(([source]) => source === "RideWorld.roomMessage").map(([, , context]) => context?.kind);
  const { result, socket } = await connect(null, "e");
  const reset = () => { for (const name of ["room-spectator", "roster-full"] as const) act(() => socket.receive(roomSample(name))); };
  reset();
  act(() => socket.receive(roomSample("normal")));
  expect(result.current).toMatchObject({ eventId: "e", revision: 42, viewers: 3, updatedAt: 1_800_000_000_123 });
  expect(result.current!.markers.map(m => [m.id, m.kind, m.status, m.eventStatus, m.rank, m.gapToLeaderM])).toEqual([
    ["u1", "virtual", "riding", undefined, 1, 0], ["u2", "virtual", "riding", "sos", 2, 34.5],
    ["u3", "outdoor", "riding", undefined, 3, 134.4], ["r4", "virtual", "paused", undefined, null, null]]);
  for (const name of ["truncated", "garbage", "empty"] as const) act(() => socket.receive(roomSample(name)));
  expect(result.current!.revision).toBe(42);
  expect(reports()).toEqual(["rejected"]);
  reset();
  act(() => socket.receive(roomSample("place-mixed")));
  // 코스 0m 는 위치가 있는 것이고, 셋째 행은 위치를 모른다.
  expect(result.current!.markers.map(m => [m.lat, m.courseRatio])).toEqual([[1e-7, null], [null, 0], [null, null]]);
  reset();
  act(() => socket.receive(roomSample("unknown-status")));
  expect(result.current!.markers[0]).toMatchObject({ id: "u1", status: "unknown", speedMps: 0 });
  expect(placeWorldMarkers(result.current!.markers, { points: [{ lat: 37, lon: 127 }, { lat: 37.1, lon: 127 }], distanceM: 10_000 })
    .map(worldLocation)).toMatchObject([{ status: "UNKNOWN" }]);
  reset();
  act(() => socket.receive(roomSample("out-of-range")));
  expect(result.current).toMatchObject({ markers: [], roster: [] });
  expect(reports()).toEqual(["rejected", "unknown-status", "dropped-row"]);
  expect(socket.readyState).toBe(1);
});

it.each([4003, 4004])("위치 소켓은 권한 거부 %s만 전달하고 정상 구독 해제에는 재조회하지 않는다", async code => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  const onDenied = vi.fn();
  const {rerender} = renderHook(({event}) => useWorldEvent(event, user, null, undefined, false, true, undefined, onDenied),
    {initialProps: {event: "meeting"}});
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
  act(() => FakeSocket.instances[0]!.open());
  rerender({event: "other"});
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(2));
  expect(onDenied).not.toHaveBeenCalled();
  act(() => FakeSocket.instances[1]!.close(code));
  expect(onDenied).toHaveBeenCalledExactlyOnceWith(code);
});

it("구독을 해제하면 이전 프레임을 버려 같은 범위로 재구독해도 새 프레임 전까지 비어 있다", async () => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  const {result, rerender} = renderHook(({eventId}) => useWorldEvent(eventId, user, null, undefined, false, true),
    {initialProps: {eventId: "meeting" as string | undefined}});
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
  act(() => FakeSocket.instances[0]!.open());
  act(() => FakeSocket.instances[0]!.join());
  expect(result.current).not.toBeNull();
  rerender({eventId: undefined});
  rerender({eventId: "meeting"});
  expect(result.current).toBeNull();
});

const home = "wss://world.orider.co.kr/events";
const worker = "wss://w1.world.orider.co.kr/events";
const move = (socket: FakeSocket, url: string) => act(() => { socket.receive({ type: "move", url }); socket.close(4008); });
const latest = () => FakeSocket.instances.at(-1)!;
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("move 지시를 받으면 같은 경로의 워커로 옮기고 준비 상태 확인도 따라간다", async () => {
  const { socket } = await connect();
  expect(socket.sent[0]).toMatchObject({ move: [1] });
  act(() => socket.join({ people }));
  vi.useFakeTimers();
  move(socket, "wss://w1.world.orider.co.kr/ignored?x=1");
  await tick();
  expect(latest().url).toBe(worker);
  expect(readiness.watched).toEqual([home, worker]);
  act(() => latest().open());
  expect(latest().sent[0]).toMatchObject({ type: "event_subscribe", move: [1] });
  expect(logClientError).not.toHaveBeenCalled();
});

it.each([
  "ws://w1.world.orider.co.kr", "https://w1.world.orider.co.kr", "wss://world.orider.co.kr.evil.test", "wss://a.b.world.orider.co.kr",
  "wss://evilworld.orider.co.kr", "wss://w1.world.orider.co.kr:8443", "wss://user@w1.world.orider.co.kr", "not a url",
])("허용하지 않는 move 주소(%s)는 따르지 않는다", async url => {
  const { socket } = await connect();
  vi.useFakeTimers();
  move(socket, url);
  await tick(1000);
  expect(latest().url).toBe(home);
  expect(FakeSocket.instances).toHaveLength(2);
});

it("옮긴 워커 연결이 실패하거나 준비되지 않으면 기본 호스트로 돌아온다", async () => {
  const { socket } = await connect();
  vi.useFakeTimers();
  move(socket, "wss://w1.world.orider.co.kr");
  await tick();
  act(() => latest().close(1006));
  await tick(1000);
  expect(latest().url).toBe(home);

  readiness.unready.add(worker);
  const count = FakeSocket.instances.length;
  act(() => latest().open());
  move(latest(), "wss://w1.world.orider.co.kr");
  await tick(2000);
  expect(FakeSocket.instances.slice(count).map(value => value.url)).toEqual([home]);
  expect(readiness.watched.slice(-2)).toEqual([worker, home]);
});

it("프레임 없이 이어지는 move 는 상한에서 멈추고 기본 호스트로 돌아온다", async () => {
  await connect();
  vi.useFakeTimers();
  for (const name of ["a", "b", "c"]) {
    move(latest(), `wss://${name}.world.orider.co.kr`);
    await tick();
    expect(latest().url).toBe(`wss://${name}.world.orider.co.kr/events`);
  }
  move(latest(), "wss://d.world.orider.co.kr");
  await tick();
  expect(FakeSocket.instances).toHaveLength(4);
  await tick(1000);
  expect(latest().url).toBe(home);
});

const courseId = "builtin_namsan";
const geometry = "a".repeat(64);
const beat = { v: 1, type: "event_heartbeat", courseId, serverTimeMs: 1 };

async function subscribeCourse(scope: { geometry?: string; length?: number; loop?: boolean } = {}) {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  const hook = renderHook(() => useWorldEvent({ courseId, ...scope }, user, undefined, undefined, false, true));
  await act(async () => {});
  const socket = FakeSocket.instances[0]!;
  act(() => socket.open());
  return { ...hook, socket };
}
const enter = (socket: FakeSocket, room = courseId) => {
  socket.receive(roomMessage("", 1, false, room));
  socket.receive(rosterMessage([{ number: 1, ref: "anon-one" }]));
  socket.receive(roomFrame({ people }));
};

it("코스 관전은 eventId 없이 courseId 와 방 정보 셋을 heartbeat 와 함께 구독한다", async () => {
  const { socket, result } = await subscribeCourse({ geometry, length: 1200, loop: false });
  expect(socket.url).toBe("wss://world.orider.co.kr/events");
  expect(socket.sent[0]).toEqual({ v: 1, type: "event_subscribe", courseId, token: "id", appCheck: "app-check",
    geometry, length: 1200, loop: false, room: [1], move: [1], heartbeat: true });
  act(() => enter(socket));
  expect(result.current?.markers.map(marker => [marker.id, marker.uid])).toEqual([["anon-one", undefined]]);
});

it("방 정보가 다 없으면 보내지 않고, 다른 코스의 방은 쓰지 않는다", async () => {
  const { socket, result } = await subscribeCourse({ geometry });
  expect(socket.sent[0]).not.toHaveProperty("geometry");
  act(() => enter(socket, "builtin_bukak"));
  expect(result.current).toBeNull();
});

it("코스 관전은 courseId heartbeat 로 연결을 두고, 메시지가 끊기면 다시 연결한다", async () => {
  vi.useFakeTimers();
  const { socket, result } = await subscribeCourse();
  act(() => enter(socket));
  for (let elapsed = 4_000; elapsed <= 24_000; elapsed += 4_000) {
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); socket.receive(beat); });
  }
  expect(socket.readyState).toBe(1);
  expect(result.current?.markers).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(13_000); });
  expect(socket.readyState).toBe(3);
  expect(FakeSocket.instances).toHaveLength(2);
});

it("서버가 다른 방으로 옮기며 room 을 다시 보내면 이전 방의 위치를 버린다", async () => {
  const { socket, result } = await subscribeCourse();
  act(() => enter(socket));
  expect(result.current?.markers).toHaveLength(1);
  act(() => socket.receive(roomMessage("", 2, false, courseId)));
  expect(result.current).toBeNull();
  act(() => {
    socket.receive(rosterMessage([{ number: 1, ref: "anon-two" }], 2));
    socket.receive(roomFrame({ epoch: 2, people }));
  });
  expect(result.current?.markers.map(marker => marker.id)).toEqual(["anon-two"]);
});

it("마지막 라이더가 나간 뒤 받는 빈 frame 으로 위치를 지운다", async () => {
  const { socket, result } = await subscribeCourse();
  act(() => enter(socket));
  act(() => socket.receive(roomFrame({ seq: 2, people: [] })));
  expect(result.current?.markers).toEqual([]);
});

it("코스 관전이 거절되면 다시 연결하지 않고 알린다", async () => {
  vi.useFakeTimers();
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  const denied = vi.fn();
  renderHook(() => useWorldEvent({ courseId }, user, undefined, undefined, false, true, undefined, denied));
  await act(async () => {});
  act(() => FakeSocket.instances[0]!.open());
  act(() => FakeSocket.instances[0]!.close(4003));
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(denied).toHaveBeenCalledWith(4003);
  expect(FakeSocket.instances).toHaveLength(1);
});
