import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useSpectatorPreferences } from "./preferences";
import { useMeetingSpectator, WORLD_CONNECT_GRACE_MS, WORLD_FRAME_STALL_MS } from "./useMeetingSpectator";
import { spectatorFixture } from "./fixtures";
import { liveRiders } from "./presentation";
type SignalSnapshot = { data: () => {info: {status: string; venue?: string}} };
const control = vi.hoisted(() => ({request: vi.fn(), signals: [] as {path: string; next: (snapshot?: SignalSnapshot) => void; error: (error: unknown) => void; stop: ReturnType<typeof vi.fn>}[], services: {auth: {currentUser: {uid: "member"} as {uid: string} | null}, functions: {}, firestore: {}, ensureAppCheckReady: vi.fn(async () => {})}}));
import type { useWorldEvent, WorldEventFrame } from "../ride-world/useWorldEvent";
const world = vi.hoisted(() => ({ subscribe: vi.fn<typeof useWorldEvent>(), production: false, spectatorSignals: false }));
vi.mock("../ride-world/useWorldEvent", () => ({
  isLocalWorldEventEnabled: () => true,
  isProductionWorldEventEnabled: () => world.production,
  isProductionWorldSignalEnabled: (topic?: string) => topic === "spectator" && world.spectatorSignals,
  useWorldEvent: world.subscribe,
}));
vi.mock("firebase/firestore", () => ({doc: (_db: unknown, path: string) => path, onSnapshot: vi.fn((path: string, next: (snapshot?: SignalSnapshot) => void, error: (error: unknown) => void) => {const stop = vi.fn(); control.signals.push({path, next, error, stop}); return stop;})}));
vi.mock("firebase/functions", () => ({httpsCallable: vi.fn(() => control.request)}));
vi.mock("../../contexts/FirebaseServicesContext", () => ({useFirebaseServices: () => control.services}));
vi.mock("../../services/errorLogger", () => ({debugLog: vi.fn(), logClientError: vi.fn()}));
const outage = vi.hoisted(() => ({value: null as unknown, active: [] as boolean[], seen: null as unknown, epoch: 0}));
// 실제 훅처럼 접근 회차가 바뀌면 그 전에 받은 응답을 돌려주지 않는다. 새로 넣은 값은 현재 회차의 응답이다.
vi.mock("./useMeetingOutage", () => ({useMeetingOutage: (active: boolean, _g: unknown, _e: unknown, _v: unknown, _s: unknown, _p: unknown, accessEpoch: number) => {
  outage.active.push(active);
  if (outage.seen !== outage.value) { outage.seen = outage.value; outage.epoch = accessEpoch; }
  return outage.epoch === accessEpoch ? outage.value : null;
}}));
beforeEach(() => { vi.clearAllMocks(); outage.value = null; outage.seen = null; outage.active = []; world.production = false; world.subscribe.mockReturnValue(null); control.signals = []; control.services.auth.currentUser = {uid: "member"}; Object.defineProperty(document, "hidden", {configurable: true, value: false}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
beforeEach(() => { world.spectatorSignals = false; });
const data = () => ({...spectatorFixture(Date.now()), groupId: "club", eventId: "meeting"});
describe("회원 관전 조회 경계", () => {
  it("주입된 인증 API로 조회하고 권한 오류 발생 즉시 위치를 지운다", async () => {
    control.request.mockResolvedValueOnce({data: data()}).mockRejectedValueOnce(new Error("permission-denied"));
    const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
    await waitFor(() => expect(result.current.data?.eventId).toBe("meeting"));
    expect(httpsCallable).toHaveBeenCalledWith(control.services.functions, "getClubMeetingSpectator", {timeout: 15000});
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toBeNull();
  });
  it("계정 전환 뒤 늦은 응답이 이전 회원의 코스와 위치를 노출하지 않는다", async () => {
    let resolve!: (response: unknown) => void;
    control.request.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const {result, rerender} = renderHook(({uid}) => useMeetingSpectator("club", "meeting", uid), {initialProps: {uid: "member" as string | undefined}});
    await waitFor(() => expect(control.request).toHaveBeenCalledTimes(1));
    control.services.auth.currentUser = null;
    rerender({uid: undefined});
    await act(async () => resolve({data: data()}));
    expect(result.current.data).toBeNull();
  });
  it("숨김 시 정보를 지우고 복귀 때 이전 요청과 겹치지 않게 최신 요청을 실행한다", async () => {
    let resolve!: (response: unknown) => void;
    control.request.mockImplementationOnce(() => new Promise(r => { resolve = r; })).mockResolvedValue({data: data()});
    const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
    await waitFor(() => expect(control.request).toHaveBeenCalledTimes(1));
    Object.defineProperty(document, "hidden", {configurable: true, value: true});
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    Object.defineProperty(document, "hidden", {configurable: true, value: false});
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(control.request).toHaveBeenCalledTimes(1);
    await act(async () => resolve({data: {...data(), title: "old"}}));
    await waitFor(() => expect(result.current.data?.title).toBe("저녁 한강 가상라이딩"));
    expect(control.request).toHaveBeenCalledTimes(2);
  });
  it("다른 클럽 응답을 거부한다", async () => {
    control.request.mockResolvedValue({data: {...data(), groupId: "other"}});
    const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toBeNull();
  });

  it("코스가 있는 야외 모임의 분류를 이미 구독 중인 이벤트 신호에서 가져온다", async () => {
    control.request.mockResolvedValue({data: data()});
    const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
    await waitFor(() => expect(result.current.data?.course).toMatchObject({courseId: "fixture-course"}));
    vi.useFakeTimers();
    act(() => control.signals.find(s => s.path === "events/meeting")!.next({data: () => ({info: {status: "LIVE", venue: "outdoor"}})}));
    await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
    expect(result.current.data).toMatchObject({venue: "outdoor", course: {courseId: "fixture-course"}});
    expect(onSnapshot).toHaveBeenCalledTimes(4);
  });
});

it("주기 조회 없이 변경 신호로 새 값을 읽고 구독 권한 오류에는 이전 위치를 지운다", async () => {
  control.request.mockResolvedValue({data: data()});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  expect(onSnapshot).toHaveBeenCalledTimes(4);
  vi.useFakeTimers();
  for (let i = 0; i < 20; i++) act(() => control.signals.find(s => s.path.endsWith("spectator_signals/latest"))!.next());
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(control.request).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(control.request).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
  act(() => control.signals[0].error(new Error("permission-denied")));
  expect(result.current.data).toBeNull();
  expect(control.signals.every(s => s.stop.mock.calls.length === 1)).toBe(true);
});

it("선택 변경은 서버에 전달하되 기존 목록을 숨기거나 팔로우를 초기화하지 않는다", async () => {
  let finish!: (response: unknown) => void;
  control.request.mockResolvedValueOnce({data: data()}).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
  const {result, rerender} = renderHook(({selectedUid}) => useMeetingSpectator("club", "meeting", "member", selectedUid), {initialProps: {selectedUid: null as string | null}});
  await waitFor(() => expect(result.current.data).toBeTruthy());
  rerender({selectedUid: "rider-two"});
  await waitFor(() => expect(control.request).toHaveBeenCalledTimes(2));
  expect(result.current.data?.locations).toHaveLength(3);
  expect(control.request).toHaveBeenLastCalledWith({eventId: "meeting", selectedUid: "rider-two"});
  await act(async () => finish({data: {...data(), selectedUid: "rider-two"}}));
  expect(result.current.data?.selectedUid).toBe("rider-two");
});

it("일시 장애는 위치를 지우지 않고 최대 세 번 복구하며 권한 오류는 즉시 차단한다", async () => {
  control.request.mockResolvedValueOnce({data: data()});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  control.request.mockRejectedValue({code: "functions/unavailable"});
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(result.current.data).toBeTruthy();
  expect(result.current.error).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(7001); });
  expect(control.request).toHaveBeenCalledTimes(5);
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(control.request).toHaveBeenCalledTimes(5);
  control.request.mockResolvedValue({data: data()});
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(result.current.error).toBeNull();
  act(() => control.signals.at(-1)!.error({code: "permission-denied"}));
  expect(result.current.data).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(control.request).toHaveBeenCalledTimes(6);
});

it("복귀 때 친구 설정만 복원하고 새 회원 확인 실패 시 위치를 표시하지 않는다", async () => {
  localStorage.clear();
  control.request.mockImplementation(async ({selectedUid}: {selectedUid: string | null}) => ({data: {...data(), selectedUid}}));
  const first = renderHook(() => {
    const preferences = useSpectatorPreferences("member", "club", "meeting");
    return {preferences, live: useMeetingSpectator("club", "meeting", "member", preferences.value.selectedUid)};
  });
  await waitFor(() => expect(first.result.current.live.data).toBeTruthy());
  act(() => first.result.current.preferences.update({selectedUid: "rider-two", followed: ["rider-two"], search: "나래", followingOnly: true, mapMode: "rider"}));
  await waitFor(() => expect(first.result.current.live.data?.selectedUid).toBe("rider-two"));
  Object.defineProperty(document, "hidden", {configurable: true, value: true});
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(first.result.current.live.data).toBeNull();
  expect(first.result.current.preferences.value.search).toBe("나래");
  Object.defineProperty(document, "hidden", {configurable: true, value: false});
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  await waitFor(() => expect(first.result.current.live.data?.selectedUid).toBe("rider-two"));
  first.unmount();
  control.request.mockRejectedValue({code: "functions/permission-denied"});
  const next = renderHook(() => {
    const preferences = useSpectatorPreferences("member", "club", "meeting");
    return {preferences, live: useMeetingSpectator("club", "meeting", "member", preferences.value.selectedUid)};
  });
  expect(next.result.current.preferences.value.selectedUid).toBe("rider-two");
  expect(next.result.current.live.data).toBeNull();
  await waitFor(() => expect(next.result.current.live.error).toBeTruthy());
  expect(next.result.current.live.data).toBeNull();
});

it("API만 성공하고 변경 구독이 계속 실패해도 자동 복구가 무한 조회가 되지 않는다", async () => {
  control.request.mockResolvedValue({data: data()});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  for (const delay of [1000, 2000, 4000]) {
    act(() => control.signals.at(-1)!.error({code: "unavailable"}));
    await act(async () => { await vi.advanceTimersByTimeAsync(delay); });
  }
  act(() => control.signals.at(-1)!.error({code: "unavailable"}));
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(control.request).toHaveBeenCalledTimes(4);
});

it("운영 관전 신호 플래그가 켜지면 운영 월드 spectator 토픽을 구독한다(g1-web#4214)", async () => {
  world.spectatorSignals = true;
  control.request.mockResolvedValue({data: data()});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  const socket = world.subscribe.mock.calls.findLast(call => call[4]?.topic === "spectator");
  expect(socket?.[0]).toBe("meeting");
  expect(socket?.[7]).toBe(true);
});

it.each(["world", "firestore"])("%s에서 LIVE 신호를 받으면 5초 대기 없이 한 번 다시 읽고 월드 위치를 구독한다", async source => {
  world.production = true;
  world.spectatorSignals = true;
  control.request.mockResolvedValueOnce({data: {...data(), status: "OPEN"}}).mockResolvedValue({data: {...data(), status: "LIVE"}});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data?.status).toBe("OPEN"));
  const phaseSocket = world.subscribe.mock.calls.findLast(([event, , , , signal]) =>
    event === "meeting" && signal && !signal.topic)?.[4];
  const hasViews = () => world.subscribe.mock.calls.some(([event, , , , signal]) => event === "meeting" && !signal);
  expect(hasViews()).toBe(false);
  vi.useFakeTimers();
  act(() => control.signals.find(s => s.path.endsWith("spectator_signals/latest"))!.next());
  await act(async () => {
    if (source === "world") {
      phaseSocket!.phaseChanged!("LIVE");
      phaseSocket!.phaseChanged!("LIVE");
    } else {
      control.signals.find(s => s.path === "events/meeting")!.next({data: () => ({info: {status: "LIVE"}})});
    }
  });
  expect(control.request).toHaveBeenCalledTimes(2);
  expect(result.current.data?.status).toBe("LIVE");
  expect(hasViews()).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(control.request).toHaveBeenCalledTimes(2);
});

it("관전 신호가 준비돼도 신호 문서를 계속 듣고 권한 철회에 화면을 비운다", async () => {
  vi.stubEnv("VITE_ORIDER_LOCAL_SPECTATOR_REDIS", "1");
  control.request.mockResolvedValue({data: data()});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  expect(control.signals.map(signal => signal.path)).toEqual(["events/meeting", "groups/club", "groups/club/members/member", "events/meeting/spectator_signals/latest"]);
  const socket = world.subscribe.mock.calls.findLast(call => call[4]?.topic === "spectator");
  expect(socket?.[0]).toBe("meeting");
  vi.useFakeTimers();
  control.request.mockResolvedValue({data: {...data(), title: "새 관전 상태"}});
  act(() => socket?.[4]?.changed("1790000000:000000000"));
  // 발행 실패 시 서버가 문서에 대신 쓰므로 문서 리스너를 유지한다(g1-web#4214).
  expect(control.signals.at(-1)?.stop).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(5001));
  expect(result.current.data?.title).toBe("새 관전 상태");
  control.request.mockResolvedValue({data: {...data(), status: "FINISHED"}});
  act(() => socket?.[4]?.disconnected(4003));
  expect(result.current.data).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(5001));
  expect(result.current.data?.status).toBe("FINISHED");
  control.request.mockRejectedValue({code: "permission-denied"});
  act(() => socket?.[4]?.disconnected(4003));
  expect(result.current.data).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(5001));
  expect(result.current.error).toEqual({code: "permission-denied"});
});

const worldFrame = (riding = 1, capturedAt = Date.now()) => ({v: 1 as const, type: "event_snapshot" as const, eventId: "meeting", revision: 1, updatedAt: capturedAt, viewers: 1,
  counts: {riding, total: riding}, roster: [], markers: [{id: "m1", uid: "rider-two", kind: "virtual" as const, lat: 37.525, lon: 126.98, status: "riding" as const, capturedAt}]});
const fullWorld = (calls: Parameters<typeof useWorldEvent>[]) => calls.filter(call => call[4] === undefined);
const locationSignals = () => control.signals.filter(s => s.path.endsWith("spectator_signals/latest"));

it("운영 월드 플래그가 꺼져 있으면 월드 위치를 적용하지 않고 기존 신호 조회를 유지한다", async () => {
  control.request.mockResolvedValue({data: data()});
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  expect(fullWorld(world.subscribe.mock.calls).every(call => call[7] === false)).toBe(true);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : worldFrame());
  rerender();
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")?.lng).toBe(126.967);
  expect(locationSignals()).toHaveLength(1);
  expect(locationSignals()[0].stop).not.toHaveBeenCalled();
});

it("서버 진행 필드가 없는 운영 월드 프레임은 위치를 덮어쓰고 커버로 판정하여 위치 신호를 쉬며, 프레임이 멈추거나 끊겨도 콜러블로 지도와 격차를 갱신한다", async () => {
  world.production = true;
  control.request.mockResolvedValue({data: data()});
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  expect(fullWorld(world.subscribe.mock.calls).at(-1)?.[7]).toBe(true);
  vi.useFakeTimers();
  let frame: ReturnType<typeof worldFrame> | null = worldFrame();
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  // 위치는 바로 반영하고 서버 진행·격차는 지우지 않는다. 주행자가 있으면 커버로 판정해 위치 신호를 쉰다.
  // 출처 단일화: 월드로 전환하면 콜러블 진행·격차를 지운다. 서버 진행 필드가 없는 프레임은 진행·격차를 채우지 않는다.
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.98, progressM: null, gapToLeaderM: null});
  expect(result.current.data?.locations.find(r => r.uid === "rider-one")?.gapToLeaderM).toBeNull();
  expect(openLocationSignals()).toHaveLength(0);
  // 프레임이 멈추면 콜러블이 단독 출처이므로 콜러블의 위치·격차를 그대로 반영한다.
  const older = data();
  older.locations = older.locations.map(r => r.uid === "rider-two" ? {...r, gapToLeaderM: 80} : r);
  control.request.mockResolvedValue({data: older});
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  act(() => openLocationSignals()[0].next());
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(control.request).toHaveBeenCalledTimes(2);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({gapToLeaderM: 80});
  // 서버가 더 최신 위치·진행을 주면 멈춘 프레임 대신 그 값으로 지도를 갱신한다.
  const fresh = data();
  fresh.locations = fresh.locations.map(r => r.uid === "rider-two" ? {...r, lng: 126.99, sampledAtMs: Date.now(), progressM: 2500, gapToLeaderM: 50} : r);
  control.request.mockResolvedValue({data: fresh});
  act(() => locationSignals()[0].next());
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(control.request).toHaveBeenCalledTimes(3);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.99, progressM: 2500, gapToLeaderM: 50});
  // 연결이 끊겨도 열린 위치 신호 구독을 그대로 유지한다.
  frame = null;
  rerender();
  expect(openLocationSignals()).toHaveLength(1);
});

const serverMarker = (uid: string, capturedAt: number, progressM: number, gapToLeaderM: number) => ({id: uid, uid, kind: "virtual" as const, lat: 37.525, lon: 126.98,
  status: "riding" as const, capturedAt, progressM, gapToLeaderM, leaderGapExpiresAtMs: capturedAt + 30000, gapToSelectedM: null, selectedGapExpiresAtMs: null});
const serverFrame = (revision: number, capturedAt = Date.now(), riding = 3, markers = [serverMarker("rider-one", capturedAt, 2600, 0), serverMarker("rider-two", capturedAt, 2500, 100), serverMarker("rider-three", capturedAt, 2000, 600)]) =>
  ({v: 1 as const, type: "event_snapshot" as const, eventId: "meeting", revision, updatedAt: capturedAt, viewers: 1, counts: {riding, total: riding}, roster: [], markers});
const openLocationSignals = () => locationSignals().filter(s => s.stop.mock.calls.length === 0);

it("정지 판정된 위치와 같은 표본으로 재연결하면 새 프레임의 지도 렌더를 확인한다", async () => {
  world.production = true;
  const fixture = data();
  const courseFree = {...fixture, course: null, locations: fixture.locations.map(rider => ({...rider, courseId: null}))};
  control.request.mockImplementation(async () => ({data: courseFree}));
  const first = vi.fn();
  const second = vi.fn();
  const initial = {...serverFrame(1), spectatorDiagnostics: true};
  let frame = initial;
  let callback = first;
  world.subscribe.mockImplementation((event, _user, _track, _viewport, signal, _bib, _guest, _production, visit) => {
    if (!event || signal || !visit) return null;
    visit.mapRendered = callback;
    return frame;
  });
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.participantSamplesConnection).toBe(first));
  const onFirstRender = result.current.onParticipantSamplesRendered;
  const positions = [{uid: "rider-two", sampledAtMs: initial.markers[1]!.capturedAt}];
  expect(liveRiders(result.current.data!, Date.now())).toContainEqual(expect.objectContaining(positions[0]));
  onFirstRender?.(positions);
  expect(first).toHaveBeenCalledExactlyOnceWith(initial, positions);

  vi.useFakeTimers();
  // 같은 연결에 새 위치 표본을 한 번 전달해 fake timer 기준으로 정지 타이머를 시작한다.
  frame = {...serverFrame(2, positions[0]!.sampledAtMs + 1000), spectatorDiagnostics: true};
  rerender();
  await act(async () => { await vi.advanceTimersByTimeAsync(WORLD_FRAME_STALL_MS); });
  expect(openLocationSignals()).toHaveLength(1);

  frame = {...frame, revision: 1};
  callback = second;
  rerender();
  const recovered = [{uid: "rider-two", sampledAtMs: frame.markers[1]!.capturedAt}];
  expect(result.current.participantSamplesConnection).toBe(second);
  expect(openLocationSignals()).toHaveLength(1);
  expect(liveRiders(result.current.data!, Date.now())).toContainEqual(expect.objectContaining(recovered[0]));
  onFirstRender?.(recovered);
  result.current.onParticipantSamplesRendered?.(recovered);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledExactlyOnceWith(frame, recovered);
});

it("완전한 서버 진행 프레임 동안 위치 신호를 쉬고, 프레임이 멈추면 다시 열어 콜러블로 따라잡은 뒤 재전환한다", async () => {
  world.production = true;
  control.request.mockImplementation(async () => ({data: data()}));
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  let frame = serverFrame(1);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.98, progressM: 2500, gapToLeaderM: 100});
  expect(openLocationSignals()).toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  // 새 프레임이 계속 오면 신호·콜러블 없이 서버 격차만 갱신한다.
  frame = serverFrame(2, Date.now(), 3, [serverMarker("rider-one", Date.now(), 2700, 0), serverMarker("rider-two", Date.now(), 2550, 150), serverMarker("rider-three", Date.now(), 2100, 600)]);
  rerender();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(control.request).toHaveBeenCalledTimes(1);
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")?.gapToLeaderM).toBe(150);
  // 연결은 그대로인데 프레임만 멈추면 제한 시간 뒤 위치 신호를 다시 열고 콜러블로 따라잡는다.
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  expect(openLocationSignals()).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(control.request).toHaveBeenCalledTimes(2);
  // 프레임이 다시 오면 위치 신호를 다시 쉰다.
  frame = serverFrame(3);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  // 신호를 쉬는 동안 명단 상태가 바뀌면(완주 등) 콜러블로 한 번 다시 확인한다.
  frame = {...serverFrame(4), roster: [{uid: "rider-one", state: "finished"}]};
  rerender();
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(control.request).toHaveBeenCalledTimes(3);
  expect(openLocationSignals()).toHaveLength(0);
  // 명단·권한 신호는 계속 구독하며 권한 철회 시 화면을 비운다.
  control.request.mockRejectedValue({code: "functions/permission-denied"});
  act(() => control.signals.find(s => s.path === "groups/club/members/member")!.next());
  expect(result.current.data).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(result.current.error).toEqual({code: "functions/permission-denied"});
  expect(result.current.data).toBeNull();
});

it("월드 프레임 없을 때 위치 신호를 유지하고, 서버 진행 필드 없는 프레임도 주행자가 있으면 커버로 판정해 신호를 쉰다", async () => {
  world.production = true;
  control.request.mockResolvedValue({data: data()});
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  // world=null: 미커버 → 위치 신호 유지.
  world.subscribe.mockImplementation(() => null);
  rerender();
  expect(openLocationSignals()).toHaveLength(1);
  // 서버 진행 필드 없는 월드 프레임도 주행자가 있으면 커버 → 위치 신호 쉼.
  const frame: ReturnType<typeof worldFrame> = worldFrame(1);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  expect(locationSignals().length).toBeGreaterThanOrEqual(1);
});

it("월드 연결이 끊기면 위치 신호를 다시 열고 바로 콜러블로 따라잡는다", async () => {
  world.production = true;
  control.request.mockResolvedValue({data: data()});
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  let frame: ReturnType<typeof serverFrame> | null = serverFrame(1);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  frame = null;
  rerender();
  expect(openLocationSignals()).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(control.request).toHaveBeenCalledTimes(2);
});

it("선택 참가자를 바꾸면 월드 구독의 track도 바꾼다", async () => {
  world.production = true;
  control.request.mockImplementation(async ({selectedUid}: {selectedUid: string | null}) => ({data: {...data(), selectedUid}}));
  const {result, rerender} = renderHook(({selectedUid}) => useMeetingSpectator("club", "meeting", "member", selectedUid), {initialProps: {selectedUid: null as string | null}});
  await waitFor(() => expect(result.current.data).toBeTruthy());
  expect(fullWorld(world.subscribe.mock.calls).at(-1)?.[2]).toBeNull();
  rerender({selectedUid: "rider-two"});
  expect(fullWorld(world.subscribe.mock.calls).at(-1)?.[2]).toBe("rider-two");
});

it("시청자 수만 바뀌는 delta가 계속 와도 새 위치 표본이 없으면 제한 시간 뒤 위치 신호로 복귀한다", async () => {
  world.production = true;
  control.request.mockImplementation(async () => ({data: data()}));
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  const base = serverFrame(1);
  let frame = base;
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  for (let i = 2; i <= 6; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    frame = {...base, revision: i, viewers: i};
    rerender();
  }
  expect(openLocationSignals()).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(control.request).toHaveBeenCalledTimes(2);
});

it("월드가 끊긴 폴백 중에는 콜러블이 준 새 격차를 위치 표본이 더 일러도 반영한다", async () => {
  world.production = true;
  control.request.mockImplementation(async () => ({data: data()}));
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  let frame: ReturnType<typeof serverFrame> | null = serverFrame(1);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")?.gapToLeaderM).toBe(100);
  control.request.mockImplementation(async () => {
    const next = data();
    next.locations = next.locations.map(r => r.uid === "rider-two" ? {...r, sampledAtMs: Date.now() - 10000, gapToLeaderM: 20, progressM: 2580} : r);
    return {data: next};
  });
  frame = null;
  rerender();
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(control.request).toHaveBeenCalledTimes(2);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({gapToLeaderM: 20, progressM: 2580});
});

it("선택 기준 확인 중에도 위치를 반영하고 확인된 프레임의 선택 격차만 표시한다", async () => {
  world.production = true;
  control.request.mockImplementation(async ({selectedUid}: {selectedUid: string | null}) => ({data: {...data(), selectedUid}}));
  const {result, rerender} = renderHook(({selectedUid}) => useMeetingSpectator("club", "meeting", "member", selectedUid), {initialProps: {selectedUid: "rider-one" as string | null}});
  await waitFor(() => expect(result.current.data?.selectedUid).toBe("rider-one"));
  const withSelected = (frame: ReturnType<typeof serverFrame>): WorldEventFrame => ({...frame, markers: frame.markers.map(m => m.uid === "rider-two" ? {...m, gapToSelectedM: 100, selectedGapExpiresAtMs: m.capturedAt + 20000} : m)});
  let frame: WorldEventFrame = {...withSelected(serverFrame(1)), track: null, trackUnknown: true};
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender({selectedUid: "rider-one"});
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.98, progressM: 2500, gapToSelectedM: null});
  // 선택 기준이 달라도 위치는 유지한다.
  frame = {...withSelected(serverFrame(2)), track: "rider-three"};
  rerender({selectedUid: "rider-one"});
  expect(openLocationSignals()).toHaveLength(0);
  // 현재 선택 기준이 확인되면 같은 표본의 선택 격차를 반영한다.
  frame = {...withSelected(serverFrame(3, frame.markers[0]!.capturedAt)), track: "rider-one"};
  rerender({selectedUid: "rider-one"});
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({progressM: 2500, gapToLeaderM: 100, gapToSelectedM: 100});
});

it("팔로우 변경 응답에 위치가 없어도 새 프레임 없이 지도 좌표를 유지한다", async () => {
  world.production = true;
  control.request.mockImplementation(async ({selectedUid}: {selectedUid: string | null}) => ({
    data: {...data(), selectedUid, locations: []},
  }));
  const {result, rerender} = renderHook(({selectedUid}) => useMeetingSpectator("club", "meeting", "member", selectedUid),
    {initialProps: {selectedUid: null as string | null}});
  await waitFor(() => expect(result.current.data?.eventId).toBe("meeting"));
  const frame = {...serverFrame(1), trackUnknown: true};
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);

  rerender({selectedUid: "rider-two"});

  await waitFor(() => expect(result.current.data?.selectedUid).toBe("rider-two"));
  expect(result.current.data?.locations.find(row => row.uid === "rider-two")).toMatchObject({lng: 126.98, gapToSelectedM: null});
  expect(openLocationSignals()).toHaveLength(0);
});

it("부분 프레임도 주행자가 있으면 커버로 판정하여 위치 신호를 쉬고 진행·격차를 반영한다", async () => {
  world.production = true;
  control.request.mockImplementation(async () => ({data: data()}));
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  const capturedAt = Date.now();
  const full = serverFrame(1, capturedAt);
  // rider-three 마커 없는 부분 프레임: 주행자가 있으므로 커버 → 위치 신호 쉼, 서버 진행 반영.
  let frame = {...full, markers: full.markers.filter(m => m.uid !== "rider-three")};
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.98, sampledAtMs: capturedAt, progressM: 2500, gapToLeaderM: 100});
  frame = {...full, revision: 2};
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({sampledAtMs: capturedAt, progressM: 2500, gapToLeaderM: 100});
});

it("커버 중 콜러블 응답이 오면 월드 위치·진행이 유지된다(retainWorldPositions worldHealthy=true)", async () => {
  world.production = true;
  control.request.mockImplementation(async () => ({data: data()}));
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  const capturedAt = Date.now();
  const frame = serverFrame(1, capturedAt);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.98, progressM: 2500, gapToLeaderM: 100});
  // 커버 중 콜러블이 갱신돼도 비완주 참가자의 월드 위치·진행이 유지된다.
  control.request.mockImplementation(async () => {
    const next = data();
    next.locations = next.locations.map(r => r.uid === "rider-two" ? {...r, progressM: 2400, gapToLeaderM: 300} : r);
    return {data: next};
  });
  await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(100); });
  expect(control.request).toHaveBeenCalledTimes(2);
  expect(openLocationSignals()).toHaveLength(0);
  expect(result.current.data?.locations.find(r => r.uid === "rider-two")).toMatchObject({lng: 126.98, progressM: 2500, gapToLeaderM: 100});
});

it("월드 프레임이 없는 LIVE 운영 관전에서만 장애 폴백을 켜고, 장애 회차 좌표로 위치만 덮는다 (#4215)", async () => {
  world.production = true;
  control.request.mockResolvedValue({data: {...data(), locations: []}});
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data?.status).toBe("LIVE"));
  expect(outage.active.at(-1)).toBe(true);
  const fallback = {...data(), serverNowMs: 123, title: "장애 응답 제목"};
  outage.value = {scope: "member/club/meeting", episode: "ep-1", data: fallback, receivedAt: 456};
  rerender();
  expect(result.current.data?.locations.map(r => r.uid)).toEqual(fallback.locations.map(r => r.uid));
  expect(result.current.data?.title).toBe("저녁 한강 가상라이딩");
  expect(result.current.data?.serverNowMs).toBe(123);
  expect(result.current.receivedAt).toBe(456);
  world.production = false;
  rerender();
  expect(outage.active.at(-1)).toBe(false);
});

it("월드 프레임이 주행자를 모두 담는 동안 운영 관전 위치 신호로는 다시 읽지 않는다(#1931)", async () => {
  world.production = true;
  world.spectatorSignals = true;
  control.request.mockImplementation(async () => ({data: data()}));
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  let frame = serverFrame(1);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  rerender();
  expect(openLocationSignals()).toHaveLength(0);
  const socket = world.subscribe.mock.calls.findLast(call => call[4]?.topic === "spectator");
  act(() => socket?.[4]?.changed("1790000000:000000000"));
  await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  expect(control.request).toHaveBeenCalledTimes(1);
  // 신호 전용 소켓을 닫은 동안 위치 소켓에서 직접 권한 철회를 받는다.
  frame = serverFrame(2);
  rerender();
  expect(world.subscribe.mock.calls.findLast(call => call[4]?.topic === "spectator")?.[0]).toBeUndefined();
  act(() => fullWorld(world.subscribe.mock.calls).at(-1)?.[9]?.(4003));
  expect(result.current.data).toBeNull();
});

it("위치 출처 상태: 월드 대기 중 연결 중→유예 뒤 연결 실패, 장애 회차는 대체 경로, 프레임이 오면 정상 (#1952)", async () => {
  world.production = true;
  // 유예 타이머는 LIVE 응답을 받은 렌더에서 걸리므로 그 전에 가짜 시계로 바꾼다.
  vi.useFakeTimers({shouldAdvanceTime: true});
  control.request.mockResolvedValue({data: {...data(), locations: []}});
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data?.status).toBe("LIVE"));
  expect(result.current.locationSource).toBe("connecting");
  await act(async () => { await vi.advanceTimersByTimeAsync(WORLD_CONNECT_GRACE_MS + 1); });
  expect(result.current.locationSource).toBe("failed");
  outage.value = {scope: "member/club/meeting", episode: "ep-1", data: data(), receivedAt: Date.now()};
  rerender();
  expect(result.current.locationSource).toBe("outage");
  outage.value = null;
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : serverFrame(1));
  rerender();
  expect(result.current.locationSource).toBe("normal");
  // 다시 끊기면 유예부터 다시 센다.
  world.subscribe.mockImplementation(() => null);
  rerender();
  expect(result.current.locationSource).toBe("connecting");
});

it("운영 월드 관전이 꺼져 있거나 주행 중이 아니면 위치 출처 배너 상태는 정상이다 (#1952)", async () => {
  control.request.mockResolvedValue({data: data()});
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  expect(result.current.locationSource).toBe("normal");
  world.production = true;
  control.request.mockResolvedValue({data: {...data(), status: "OPEN"}});
  const open = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await waitFor(() => expect(open.result.current.data?.status).toBe("OPEN"));
  expect(open.result.current.locationSource).toBe("normal");
});

it("정차·재출발, 명단 정렬과 선택 변경은 월드에서 반영하고 새 참가자만 다시 확인한다", async () => {
  world.production = true;
  control.request.mockImplementation(async ({selectedUid}) => ({data: {...data(), selectedUid}}));
  const {result, rerender} = renderHook(({selectedUid}) => useMeetingSpectator("club", "meeting", "member", selectedUid),
    {initialProps: {selectedUid: "rider-one"}});
  await waitFor(() => expect(result.current.data).toBeTruthy());
  vi.useFakeTimers();
  const riding = {uid: "rider-two", state: "riding"};
  const other = {uid: "rider-one", state: "riding"};
  const base = serverFrame(1);
  let frame: WorldEventFrame = {...base, track: "rider-one", roster: [riding, other],
    markers: base.markers.map(marker => ({...marker, gapToSelectedM: 120, selectedGapExpiresAtMs: Date.now() + 20000}))};
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  const rider = () => result.current.data?.locations.find(row => row.uid === "rider-two");
  rerender({selectedUid: "rider-one"});
  expect(rider()).toMatchObject({status: "RIDING", gapToSelectedM: 120});
  frame = {...base, revision: 2, track: "rider-one", roster: [other, {...riding, state: "paused"}],
    markers: base.markers.map(marker => marker.uid === "rider-two" ? {...marker, status: "paused"} : marker)};
  rerender({selectedUid: "rider-three"});
  expect(rider()).toMatchObject({status: "STOPPED", gapToSelectedM: null});
  expect(result.current.data?.selectedUid).toBe("rider-three");
  for (let i = 3; i <= 27; i++) {
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    const status = i % 2 === 0 ? "paused" : "riding";
    const next = serverFrame(i);
    frame = {...next, roster: [{...riding, state: status}, other], track: "rider-three",
      markers: next.markers.map(marker => marker.uid === "rider-two" ? {...marker, status} : marker)};
    rerender({selectedUid: "rider-three"});
    expect(rider()?.status).toBe(status === "paused" ? "STOPPED" : "RIDING");
  }
  expect(control.request).toHaveBeenCalledTimes(1);
  frame = {...serverFrame(28), roster: [riding, other, {uid: "new", state: "riding"}]};
  rerender({selectedUid: "rider-three"});
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(control.request).toHaveBeenCalledTimes(2);
});

it("우선 구독의 초기 신호는 한 번만 조회하고 잠깐 끊긴 위치가 복구되면 대체 조회를 취소한다", async () => {
  world.production = world.spectatorSignals = true;
  control.request.mockResolvedValue({data: data()});
  vi.useFakeTimers();
  const {result, rerender} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  await act(async () => vi.advanceTimersByTimeAsync(20));
  expect(control.signals).toHaveLength(4);
  act(() => control.signals.forEach(signal => signal.next()));
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(result.current.data).toBeTruthy();
  let frame: WorldEventFrame | null = serverFrame(1);
  world.subscribe.mockImplementation((_e, _u, _t, _v, signal) => signal ? null : frame);
  const currentSignal = () => world.subscribe.mock.calls.findLast(call => call[4]?.topic === "spectator");
  rerender();
  expect(currentSignal()?.[0]).toBeUndefined();
  frame = null;
  rerender();
  expect(currentSignal()?.[0]).toBe("meeting");
  act(() => currentSignal()?.[4]?.changed("1:0"));
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  frame = serverFrame(2);
  rerender();
  expect(currentSignal()?.[0]).toBeUndefined();
  await act(async () => vi.advanceTimersByTimeAsync(4100));
  expect(control.request).toHaveBeenCalledTimes(1);
});

it.each([4003, 4004])("위치 소켓 %s 후 API가 LIVE여도 직접 재시도하기 전에는 재구독하지 않는다", async code => {
  world.production = world.spectatorSignals = true;
  control.request.mockResolvedValue({data: data()});
  vi.useFakeTimers();
  const frame = serverFrame(1);
  world.subscribe.mockImplementation((event, _user, _track, _viewport, signal) => event && !signal ? frame : null);
  const {result} = renderHook(() => useMeetingSpectator("club", "meeting", "member"));
  const location = () => fullWorld(world.subscribe.mock.calls).at(-1)!;
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(location()[0]).toBe("meeting");
  act(() => location()[9]!(code));
  expect(result.current.data).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(16000));
  expect(result.current.data?.status).toBe("LIVE");
  expect(location()[0]).toBeUndefined();
  expect(openLocationSignals()).toHaveLength(1);
  expect(control.request).toHaveBeenCalledTimes(2);
  act(() => result.current.reload());
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(location()[0]).toBe("meeting");
  expect(control.request).toHaveBeenCalledTimes(3);
});

describe("가이드 전용 위치 보기", () => {
  const rider = (uid: string, status = "RIDING") => ({uid, displayName: uid, status});
  /** 서버 가이드 응답: 동의자만 담은 명단, 정상 조회의 좌표는 비어 있다(g1-web#4685). */
  const guideData = (uids = ["rider-two"]) => ({...data(), guideView: true, participants: uids.map(uid => rider(uid)), locations: [] as ReturnType<typeof data>["locations"]});
  const frame = (uids: string[], revision = 1, lost: string[] = [], capturedAt = Date.now()) => ({...worldFrame(uids.length, capturedAt), revision,
    roster: [...uids.map(uid => ({uid, state: "riding"})), ...lost.map(uid => ({uid, state: "lost_signal"}))],
    markers: uids.map(uid => ({id: uid, uid, kind: "virtual" as const, lat: 37.525, lon: 126.98, status: "riding" as const, capturedAt}))});

  async function renderGuide(initial: ReturnType<typeof frame> | null, response: object = guideData(["rider-one", "rider-two"])) {
    world.production = true;
    control.request.mockResolvedValue({data: response});
    // 위치 구독을 닫으면 실제 훅처럼 받은 프레임을 버린다. closed 는 닫힌 횟수다.
    const live = {frame: initial, open: false, closed: 0};
    world.subscribe.mockImplementation((event, _u, _t, _v, signal) => {
      if (signal) return null;
      if (!event && live.open) { live.frame = null; live.closed++; }
      live.open = !!event;
      return event ? live.frame : null;
    });
    const hook = renderHook(({uid, meeting}) => useMeetingSpectator("club", meeting, uid),
      {initialProps: {uid: "member" as string | undefined, meeting: "meeting"}});
    await waitFor(() => expect(hook.result.current.data).toBeTruthy());
    const push = (next: ReturnType<typeof frame> | null) => { live.frame = next; hook.rerender({uid: "member", meeting: "meeting"}); };
    const shownUids = () => hook.result.current.data?.locations.map(row => row.uid) ?? [];
    return {...hook, push, shownUids, live};
  }

  it("마지막 동의자가 철회하면 콜러블을 기다리지 않고 좌표를 지우며 늦은 응답이 되살리지 않는다", async () => {
    const view = await renderGuide(frame(["rider-two"]), guideData());
    await waitFor(() => expect(view.shownUids()).toEqual(["rider-two"]));
    view.push(frame([], 2));
    expect(view.shownUids()).toEqual([]);
    expect(view.result.current.data?.participants).toHaveLength(1);
    vi.useFakeTimers();
    act(() => window.dispatchEvent(new Event("focus")));
    await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
    expect(view.shownUids()).toEqual([]);
  });

  it("여러 명 중 빠진 사람만 지우고, 수신이 끊긴 동의자는 마커 없이 지연으로 표시한다", async () => {
    const view = await renderGuide(frame(["rider-one", "rider-two"]));
    await waitFor(() => expect(view.shownUids()).toEqual(["rider-one", "rider-two"]));
    view.push(frame(["rider-one"], 2, ["rider-two"]));
    expect(view.shownUids()).toEqual(["rider-one"]);
    expect(view.result.current.data?.participants?.find(p => p.uid === "rider-two")).toMatchObject({signalDelayed: true});
  });

  it("연결이 끊기면 장애 회차 응답의 위치만 쓰고 그것도 없으면 비운다", async () => {
    const view = await renderGuide(frame(["rider-one", "rider-two"]));
    await waitFor(() => expect(view.shownUids()).toHaveLength(2));
    view.push(null);
    expect(view.shownUids()).toEqual([]);
    const fallback = guideData(["rider-one", "rider-two"]);
    fallback.locations = data().locations.slice(0, 1);
    outage.value = {data: fallback, receivedAt: Date.now()};
    view.push(null);
    expect(view.shownUids()).toEqual(["rider-one"]);
  });

  it("종료된 참가자의 마커는 주행 중이 아니라 종료 상태로 보인다", async () => {
    const view = await renderGuide(frame(["rider-two"]), {...guideData(), participants: [rider("rider-two", "DNF")]});
    await waitFor(() => expect(view.result.current.data?.locations[0]?.status).toBe("DNF"));
  });

  it("일시 오류에도 이전 위치와 명단을 남기지 않는다", async () => {
    const view = await renderGuide(frame(["rider-two"]), guideData());
    await waitFor(() => expect(view.shownUids()).toHaveLength(1));
    control.request.mockRejectedValue({code: "functions/unavailable"});
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(view.result.current.error).toBeTruthy());
    expect(view.result.current.data).toBeNull();
  });

  it("모임 전환과 로그아웃 뒤에는 이전 좌표를 적용하지 않는다", async () => {
    const view = await renderGuide(frame(["rider-two"]), guideData());
    await waitFor(() => expect(view.shownUids()).toHaveLength(1));
    control.request.mockImplementation(() => new Promise(() => {}));
    view.rerender({uid: "member", meeting: "next"});
    expect(view.result.current.data).toBeNull();
    control.services.auth.currentUser = null;
    view.rerender({uid: undefined, meeting: "meeting"});
    expect(view.result.current.data).toBeNull();
  });

  it("지정이 해제되면 그 사실을 알리고 좌표를 남기지 않는다", async () => {
    const view = await renderGuide(frame(["rider-two"]), guideData());
    await waitFor(() => expect(view.shownUids()).toHaveLength(1));
    const revoked = {...data(), locations: []};
    control.request.mockResolvedValue({data: revoked});
    view.push(frame([], 2));
    vi.useFakeTimers();
    act(() => window.dispatchEvent(new Event("focus")));
    await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
    expect(view.result.current.guideAccessEnded).toBe(true);
    expect(view.shownUids()).toEqual([]);
  });

  const revoked = () => ({...data(), locations: [] as ReturnType<typeof data>["locations"]});
  const fallback = (response: ReturnType<typeof guideData>, uids: string[]) =>
    ({data: {...response, locations: data().locations.filter(row => uids.includes(row.uid))}, receivedAt: Date.now()});
  const reread = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };

  it("빈 프레임보다 해제 응답이 먼저 와도 이전 프레임을 다시 적용하지 않고 새 구독의 마커만 표시한다 (#2536)", async () => {
    const view = await renderGuide(frame(["rider-two"]), guideData());
    await waitFor(() => expect(view.shownUids()).toEqual(["rider-two"]));
    control.request.mockResolvedValue({data: revoked()});
    await reread();
    expect(view.result.current.guideAccessEnded).toBe(true);
    expect(view.shownUids()).toEqual([]);
    expect(view.live.closed).toBe(1);
    expect(fullWorld(world.subscribe.mock.calls).at(-1)?.[0]).toBe("meeting");
    view.push(frame([], 1));
    expect(view.shownUids()).toEqual([]);
    view.push(frame(["rider-one"], 2));
    expect(view.shownUids()).toEqual(["rider-one"]);
  });

  it("장애 중 지정이 해제되면 이전 장애 좌표를 바로 지운다 (#2536)", async () => {
    const view = await renderGuide(null, guideData());
    outage.value = fallback(guideData(), ["rider-two"]);
    view.push(null);
    expect(view.shownUids()).toEqual(["rider-two"]);
    control.request.mockResolvedValue({data: revoked()});
    await reread();
    expect(view.result.current.guideAccessEnded).toBe(true);
    expect(view.shownUids()).toEqual([]);
  });

  it("권한 신호로 화면을 비운 뒤 확인된 해제에도 이전 장애 좌표를 쓰지 않는다 (#2536)", async () => {
    const view = await renderGuide(null, guideData());
    outage.value = fallback(guideData(), ["rider-two"]);
    view.push(null);
    expect(view.shownUids()).toEqual(["rider-two"]);
    control.request.mockResolvedValue({data: revoked()});
    vi.useFakeTimers();
    act(() => control.signals.find(s => s.path === "events/meeting")!.next());
    expect(view.result.current.data).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
    expect(view.result.current.guideAccessEnded).toBe(true);
    expect(view.shownUids()).toEqual([]);
  });

  it("장애 중 동의를 철회한 선택 참가자는 목록과 좌표에서 빠지고 이후 응답만 적용한다 (#2536)", async () => {
    const both = guideData(["rider-one", "rider-two"]);
    const view = await renderGuide(null, both);
    outage.value = fallback(both, ["rider-one", "rider-two"]);
    view.push(null);
    expect(view.shownUids()).toEqual(["rider-one", "rider-two"]);
    const remaining = guideData(["rider-one"]);
    control.request.mockResolvedValue({data: remaining});
    await reread();
    expect(view.result.current.data?.participants?.map(p => p.uid)).toEqual(["rider-one"]);
    expect(view.shownUids()).toEqual([]);
    outage.value = fallback(remaining, ["rider-one"]);
    view.push(null);
    expect(view.shownUids()).toEqual(["rider-one"]);
  });

  it("장애 응답의 권한이 화면과 다르면 좌표를 쓰지 않고 일반 조회로 한 번 확인한다 (#2536)", async () => {
    const view = await renderGuide(null, guideData());
    vi.useFakeTimers();
    outage.value = {data: data(), receivedAt: Date.now()};
    view.push(null);
    expect(view.shownUids()).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
    expect(control.request).toHaveBeenCalledTimes(2);
    outage.value = {data: data(), receivedAt: Date.now()};
    view.push(null);
    await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
    expect(control.request).toHaveBeenCalledTimes(2);
    expect(view.shownUids()).toEqual([]);
  });
});
