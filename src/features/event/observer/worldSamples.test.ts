import { expect, it } from "vitest";
import type { WorldEventMarker } from "../../ride-world/useWorldEvent";
import { toObserverRiders, toObserverSamples, type EventObserverLocation } from "./eventObserver";
import { createMixedPlayback, mergeWorldSamples, rememberWorld, WORLD_FRESH_MS, worldSensors, type WorldSample } from "./worldSamples";

const AT = 1_000_000;
const rider = (uid: string, patch: Partial<EventObserverLocation> = {}): EventObserverLocation =>
  ({uid, lat: 37.5, lng: 127, speed: 36, status: "RIDING", displayName: uid, bib: null, overallRank: null, ...patch});
const marker = (patch: Partial<WorldEventMarker>): WorldEventMarker =>
  ({id: "m", kind: "outdoor", lat: 37.501, lon: 127, status: "riding", capturedAt: AT, speedMps: 8, heading: 90, ...patch});
const merge = (locations: EventObserverLocation[], markers: WorldEventMarker[], {byBib = false, takenAt = AT, now = AT} = {}) => {
  const memory = new Map<string, WorldSample>();
  rememberWorld(memory, markers, locations, byBib);
  return mergeWorldSamples(toObserverSamples(locations, takenAt, byBib), memory, now);
};

it("마커가 있는 사람만 월드 위치·속도·방향을 쓰고 나머지는 스냅샷 자리에 둔다", () => {
  const [a, b] = merge([rider("a"), rider("b")], [marker({uid: "a"}), marker({id: "x", uid: "stranger"})]);
  expect(a).toMatchObject({uid: "a", lat: 37.501, speedMps: 8, headingDeg: 90, sampledAtMs: AT, world: true});
  expect(b).toMatchObject({uid: "b", lat: 37.5, sampledAtMs: AT});
  expect(b).not.toHaveProperty("world");
});

it("공개 프레임은 배번으로 맞추고, 여럿이 같이 쓰는 배번은 버린다", () => {
  const [a] = merge([rider("a", {bib: 7})], [marker({bib: 7})], {byBib: true});
  expect(a).toMatchObject({uid: "7", world: true});
  expect(merge([rider("a", {bib: 7}), rider("b", {bib: 7})], [marker({bib: 7})], {byBib: true}).some(s => s.world)).toBe(false);
});

it("월드와 스냅샷 사이를 오가지 않는다: 새 표본이면 월드, 낡으면 더 새 스냅샷일 때만 스냅샷", () => {
  const locations = [rider("a")];
  const markers = [marker({uid: "a"})];
  // 스냅샷이 더 새것이어도 월드가 새 표본이면 월드다.
  expect(merge(locations, markers, {takenAt: AT + 3000, now: AT + 3000})[0]).toMatchObject({lat: 37.501, world: true});
  // 낡았고 스냅샷이 그 전 것이면 마지막 월드 자리에 멈춘다.
  const late = AT + WORLD_FRESH_MS + 1;
  expect(merge(locations, markers, {takenAt: AT - 1000, now: late})[0]).toMatchObject({lat: 37.501, sampledAtMs: AT, speedMps: 0});
  expect(merge(locations, markers, {takenAt: AT + 1000, now: late})[0]).toMatchObject({lat: 37.5, sampledAtMs: AT + 1000});
  // 뒤늦게 온 옛 마커는 되돌리지 않는다.
  const memory = new Map<string, WorldSample>();
  rememberWorld(memory, markers, locations, false);
  rememberWorld(memory, [marker({uid: "a", lat: 37.4, capturedAt: AT - 5000})], locations, false);
  expect(memory.get("a")!.lat).toBe(37.501);
});

it("확정 전 완주자는 마커가 있어도 스냅샷 그대로이고 순위가 없다", () => {
  const locations = [rider("a", {status: "FINISHED", overallRank: 1})];
  const [a] = merge(locations, [marker({uid: "a"})]);
  expect(a).toMatchObject({lat: 37.5, status: "FINISHED"});
  expect(a).not.toHaveProperty("world");
  expect(toObserverRiders(locations, false)[0]!.rank).toBeNull();
});

it("월드 표본은 사이를 이어 그리고, 프레임이 없으면 받은 자리 그대로다", () => {
  const still = createMixedPlayback(null);
  still.push(toObserverSamples([rider("a")], AT, false), AT, AT, "fallback");
  expect(still.sample(AT + 30_000)).toMatchObject([{uid: "a", lat: 37.5}]);

  const playback = createMixedPlayback(null);
  const at = (now: number, lat: number) => merge([rider("a")], [marker({uid: "a", lat, capturedAt: now})], {now});
  playback.push(at(AT, 37.5), AT, AT, "fallback");
  playback.push(at(AT + 1000, 37.5001), AT + 1000, AT + 1000, "fallback");
  const lat = playback.sample(AT + 1700)[0]!.lat;
  expect(lat).toBeGreaterThan(37.5);
  expect(lat).toBeLessThan(37.5001);
});

it("심박·파워는 현재 마커의 만료 전 값만 쓰고, 0 W 도 값이다", () => {
  const markers = [marker({bib: 7, hr: 150, hrExpiresAtMs: AT + 5000, power: 0, powerExpiresAtMs: AT + 5000})];
  const locations = [rider("a", {bib: 7})];
  expect(worldSensors(markers, locations, true, AT).get("7")).toEqual({hr: 150, power: 0});
  expect(worldSensors(markers, locations, true, AT + 5000).get("7")).toEqual({hr: null, power: null});
  expect(worldSensors([], locations, true, AT).size).toBe(0);
});
