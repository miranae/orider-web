/** 행사 스냅샷을 옵저버 모듈 값으로 바꾼다. 서버가 이 관람자에게 보낸 값만 쓴다. */
import { decodeTrack } from "../../../utils/polyline";
import type { ObserverStatus, PlaybackInput } from "../../../vendor/world-observer";
import type { ObserverCourse, ObserverRider } from "../../observer/props";

export interface EventObserverLocation {
  uid: string;
  lat: number;
  lng: number;
  /** km/h */
  speed: number | null;
  status: string;
  displayName: string;
  bib: number | null;
  overallRank: number | null;
}

/** 공개 화면은 uid 대신 배번으로 가리킨다. */
export const observerId = (location: EventObserverLocation, byBib: boolean) =>
  byBib && location.bib !== null && location.bib !== undefined ? String(location.bib) : location.uid;

const speedMps = (location: EventObserverLocation) => location.speed === null || location.speed === undefined ? null : location.speed / 3.6;
/** 아직 위치가 없는 참가자는 지도·재생기에 넣지 않고 순위표에만 둔다. */
export const located = (location: EventObserverLocation) => Number.isFinite(location.lat) && Number.isFinite(location.lng);
const finished = (location: EventObserverLocation) => location.status.toUpperCase() === "FINISHED";

/**
 * 순위표 순서. 결과 확정 전(#4078)이라 완주자는 순위를 비우고 배번 순으로 뒤에 둔다.
 * 받은 순서나 순위로 도착 순서를 드러내지 않는다.
 */
export function toObserverRiders(locations: readonly EventObserverLocation[], byBib: boolean): ObserverRider[] {
  const rankOf = (l: EventObserverLocation) => finished(l) ? null : l.overallRank ?? null;
  return [...locations].sort((a, b) =>
    Number(finished(a)) - Number(finished(b)) ||
    (rankOf(a) ?? Infinity) - (rankOf(b) ?? Infinity) ||
    (a.bib ?? Infinity) - (b.bib ?? Infinity) ||
    a.displayName.localeCompare(b.displayName),
  ).map(l => ({
    uid: observerId(l, byBib), name: l.displayName, rank: rankOf(l), status: l.status.toUpperCase(),
    position: located(l) ? {lat: l.lat, lng: l.lng} : null, speedMps: speedMps(l), gapToLeaderM: null, powerWatts: null,
  }));
}

/** 재생기는 SOS·코스 이탈을 모른다. 주행 중으로 그리고 표시는 화면이 한다. */
const playbackStatus = (status: string): ObserverStatus => {
  const value = status.toUpperCase();
  return value === "STOPPED" || value === "LOST_SIGNAL" || value === "FINISHED" || value === "DNF" ? value : "RIDING";
};

/** 스냅샷에는 사람별 측정 시각이 없어 스냅샷 시각을 쓴다. */
export function toObserverSamples(locations: readonly EventObserverLocation[], takenAtMs: number, byBib: boolean): PlaybackInput[] {
  return locations.filter(located).map(l => ({
    uid: observerId(l, byBib), lat: l.lat, lng: l.lng, sampledAtMs: takenAtMs, speedMps: speedMps(l),
    status: playbackStatus(l.status), courseM: null,
  }));
}

const M_PER_DEG = 111_320;

/** [lat, lng] 선이나 인코딩된 폴리라인을 코스로 바꾼다. 점이 모자라면 null. */
export function toObserverCourse(courseId: string, name: string, track: string | readonly (readonly [number, number])[], distanceM?: number | null): ObserverCourse | null {
  const points = (typeof track === "string" ? decodeTrack(track) : track).map(([lat, lon]) => ({lat, lon}));
  if (points.length < 2) return null;
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!, b = points[i]!;
    length += Math.hypot((b.lat - a.lat) * M_PER_DEG, (b.lon - a.lon) * M_PER_DEG * Math.cos(a.lat * Math.PI / 180));
  }
  return length > 0 ? {courseId, name, points, distanceM: distanceM && distanceM > 0 ? distanceM : length} : null;
}
