import { expect, it } from "vitest";
import { createStillPlayback, locateOnCourse, STILL_STALE_MS } from "../../observer/stillPlayback";
import { encodePolyline } from "../../../utils/polyline";
import { toObserverCourse, toObserverRiders, toObserverSamples, type EventObserverLocation } from "./eventObserver";

const rider = (uid: string, patch: Partial<EventObserverLocation> = {}): EventObserverLocation =>
  ({uid, lat: 37.5, lng: 127, speed: 36, status: "RIDING", displayName: uid, bib: null, overallRank: null, ...patch});

it("확정 전 완주자는 순위를 비우고 받은 순서·순위와 상관없이 배번 순으로 뒤에 둔다", () => {
  const riders = toObserverRiders([
    rider("first", {status: "FINISHED", overallRank: 1, bib: 30}),
    rider("second", {status: "finished", overallRank: 2, bib: 10}),
    rider("riding", {overallRank: 3, bib: 20}),
  ], false);
  expect(riders.map(r => [r.uid, r.rank])).toEqual([["riding", 3], ["second", null], ["first", null]]);
});

it("공개 화면은 배번으로 가리키고 배번이 없으면 uid 를 쓴다. 속도는 m/s 로 바꾼다", () => {
  const list = [rider("secret-uid", {bib: 7}), rider("no-bib", {speed: null})];
  expect(toObserverRiders(list, true).map(r => [r.uid, r.speedMps])).toEqual([["7", 10], ["no-bib", null]]);
  expect(toObserverSamples(list, 1000, true).map(s => [s.uid, s.sampledAtMs, s.courseM])).toEqual([["7", 1000, null], ["no-bib", 1000, null]]);
  expect(toObserverSamples([rider("a", {status: "OFF_COURSE"})], 0, false)[0]!.status).toBe("RIDING");
});

it("분 단위 스냅샷은 다음 갱신까지 자리를 지키고, 오래되면 수신 지연으로 알린다", () => {
  const playback = createStillPlayback(null);
  const at = 1_000_000;
  playback.push(toObserverSamples([rider("a")], at, false), at, at);
  expect(playback.sample(at + 60_000)).toMatchObject([{uid: "a", lat: 37.5, delayed: false, courseM: null}]);
  expect(playback.sample(at + STILL_STALE_MS + 1)[0]!.delayed).toBe(true);
  playback.push([], at, at);
  expect(playback.sample(at)).toEqual([]);
});

it("인코딩된 선을 코스로 바꾸고, 왕복처럼 모호한 자리는 직전 자리가 없으면 비운다", () => {
  const out: [number, number][] = [[37.5, 127], [37.509, 127]];
  const course = toObserverCourse("c", "c", encodePolyline(out))!;
  expect(course.distanceM).toBeGreaterThan(990);
  expect(toObserverCourse("c", "c", [[37.5, 127]])).toBeNull();
  const back = toObserverCourse("c", "c", [...out, [37.5, 127]])!;
  const locate = locateOnCourse(back);
  const middle = {lat: 37.5045, lng: 127};
  expect(locate(middle, null)).toBeNull();
  expect(locate(middle, back.distanceM * 0.6)!.courseM).toBeGreaterThan(back.distanceM / 2);
  expect(locate({lat: 37.509, lng: 127}, null)!.courseM).toBeCloseTo(back.distanceM / 2, -1);
  expect(locate({lat: 37.6, lng: 127}, null)).toBeNull();
});

it("위치가 없는 참가자는 순위표에만 남긴다", () => {
  const unknown = rider("a", {lat: undefined as unknown as number});
  expect(toObserverRiders([unknown], false)[0]!.position).toBeNull();
  expect(toObserverSamples([unknown], 0, false)).toEqual([]);
});
