/** 페이지가 이미 받는 월드 마커로 중계 보기의 위치를 잇는다. 이름·순위·상태는 스냅샷이 정한다. */
import { createPlayback, type Playback, type PlaybackInput } from "../../../vendor/world-observer";
import type { PlacedWorldMarker, WorldEventMarker } from "../../ride-world/useWorldEvent";
import { createStillPlayback } from "../../observer/stillPlayback";
import type { ObserverCourse } from "../../observer/props";
import { observerId, type EventObserverLocation } from "./eventObserver";

/** 이보다 최근 표본만 움직이는 위치로 본다. 재생기가 빼기(8초) 전에 스냅샷 쪽으로 넘긴다. */
export const WORLD_FRESH_MS = 6000;

export interface WorldSample {
  lat: number;
  lng: number;
  capturedAt: number;
  speedMps: number | null;
  headingDeg: number | null;
  paused: boolean;
  eventStatus?: WorldEventMarker["eventStatus"];
}
export type WorldInput = PlaybackInput & {world?: true};

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** 회원·운영자 프레임은 uid 로, 공개 프레임은 배번으로 참가자를 찾는다. 여럿이 같이 쓰는 배번은 버린다. */
function markerMatcher(locations: readonly EventObserverLocation[]) {
  const byUid = new Map(locations.map(l => [l.uid, l]));
  const byNumber = new Map<number, EventObserverLocation | null>();
  for (const l of locations) if (l.bib !== null && l.bib !== undefined) byNumber.set(l.bib, byNumber.has(l.bib) ? null : l);
  return (marker: WorldEventMarker) =>
    marker.uid ? byUid.get(marker.uid) : marker.bib !== undefined ? byNumber.get(marker.bib) : undefined;
}

export interface WorldSensors { hr: number | null; power: number | null }

/** 현재 프레임의 심박·파워만 쓴다. 기억하지 않아, 프레임에서 빠지거나 만료되면 사라진다. */
export function worldSensors(markers: readonly WorldEventMarker[], locations: readonly EventObserverLocation[],
  byBib: boolean, serverNowMs: number): Map<string, WorldSensors> {
  const match = markerMatcher(locations);
  const live = (value: number | undefined, expiresAtMs: number | undefined) =>
    finite(value) && finite(expiresAtMs) && expiresAtMs > serverNowMs ? value : null;
  return new Map(markers.flatMap(marker => {
    const location = match(marker);
    return location ? [[observerId(location, byBib),
      { hr: live(marker.hr, marker.hrExpiresAtMs), power: live(marker.power, marker.powerExpiresAtMs) }] as const] : [];
  }));
}

/**
 * 마커를 참가자(옵저버 식별자)별 마지막 표본으로 기억한다. 회원·운영자 프레임은 uid 로, 공개 프레임은 배번으로 맞춘다.
 * 스냅샷에 없는 사람과 여럿이 같이 쓰는 배번은 버린다.
 */
export function rememberWorld(memory: Map<string, WorldSample>, markers: readonly PlacedWorldMarker[],
  locations: readonly EventObserverLocation[], byBib: boolean) {
  const match = markerMatcher(locations);
  for (const marker of markers) {
    const location = match(marker);
    if (!location || !finite(marker.lat) || !finite(marker.lon) || !finite(marker.capturedAt)) continue;
    const id = observerId(location, byBib);
    if ((memory.get(id)?.capturedAt ?? -Infinity) > marker.capturedAt) continue;
    memory.set(id, {
      lat: marker.lat, lng: marker.lon, capturedAt: marker.capturedAt,
      speedMps: finite(marker.speedMps) && marker.speedMps >= 0 && marker.speedMps <= 100 ? marker.speedMps : null,
      headingDeg: finite(marker.heading) ? marker.heading : null,
      paused: marker.status === "paused", eventStatus: marker.eventStatus,
    });
  }
}

/**
 * 사람마다 위치 출처 하나를 고른다. 월드 표본이 새것이면 월드, 아니면 마지막 월드 표본보다 새 스냅샷일 때만 스냅샷이다
 * (앞뒤로 오가지 않게). 완주·DNF 는 스냅샷 그대로다.
 */
export function mergeWorldSamples(snapshot: readonly PlaybackInput[], memory: ReadonlyMap<string, WorldSample>, serverNowMs: number): WorldInput[] {
  return snapshot.map(sample => {
    const world = memory.get(sample.uid);
    if (!world || sample.status === "FINISHED" || sample.status === "DNF") return sample;
    const position = {...sample, lat: world.lat, lng: world.lng, sampledAtMs: world.capturedAt, headingDeg: world.headingDeg};
    if (serverNowMs - world.capturedAt <= WORLD_FRESH_MS) {
      return {...position, speedMps: world.speedMps, world: true as const,
        status: sample.status === "RIDING" && world.paused ? "STOPPED" as const : sample.status};
    }
    return sample.sampledAtMs > world.capturedAt ? sample : {...position, speedMps: 0};
  });
}

/** 월드 표본은 이어 그리고, 나머지는 받은 자리에 둔다. */
export function createMixedPlayback(course: ObserverCourse | null): Playback {
  const live = createPlayback(course, {strictPresence: true});
  const still = createStillPlayback(course);
  let liveNowMs = 0;
  return {
    push(riders: readonly WorldInput[], serverNowMs, localNowMs, source) {
      const moving = riders.filter(r => r.world);
      // 월드 표본이 없을 때의 서버 시각(스냅샷 시각)으로 재생 시계를 되돌리지 않는다.
      if (moving.length) liveNowMs = serverNowMs;
      live.push(moving, liveNowMs, localNowMs, "world");
      still.push(riders.filter(r => !r.world), serverNowMs, localNowMs, source);
    },
    sample: localNowMs => [...live.sample(localNowMs), ...still.sample(localNowMs)],
  };
}
