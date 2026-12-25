/** 분 단위로 갱신되는 스냅샷용 재생기. 사이를 잇지 않고 받은 자리에 둔다. */
import type { Playback, PlaybackInput, PlaybackRider } from "../../vendor/world-observer";
import type { ObserverCourse } from "./props";

/** 스냅샷이 이보다 오래되면 수신 지연으로 알린다. */
export const STILL_STALE_MS = 150_000;
/** 코스에서 이보다 멀면 코스 위 자리를 정하지 않는다. */
const OFF_M = 60;
/** 이 거리 안의 후보는 같은 자리로 본다. */
const SAME_M = 150;
/** 직전 자리에서 이어졌다고 볼 범위: 뒤로, 앞으로 */
const BACK_M = 100;
const AHEAD_M = 2000;
const M_PER_DEG = 111_320;

/** 그리기 전용 코스 위 자리. 왕복·교차로 여러 곳이면 직전 자리로 고르고, 못 고르면 null. */
export function locateOnCourse(course: ObserverCourse) {
  const kx = M_PER_DEG * Math.cos((course.points[0]?.lat ?? 0) * Math.PI / 180);
  const xy = course.points.map(p => [p.lon * kx, p.lat * M_PER_DEG] as const);
  const at = [0];
  for (let i = 1; i < xy.length; i += 1) at.push(at[i - 1]! + Math.hypot(xy[i]![0] - xy[i - 1]![0], xy[i]![1] - xy[i - 1]![1]));
  const total = at[at.length - 1] ?? 0;
  const scale = total > 0 ? course.distanceM / total : 0;
  return (position: {lat: number; lng: number}, previousM: number | null): {courseM: number; bearingDeg: number} | null => {
    const x = position.lng * kx, y = position.lat * M_PER_DEG;
    const near: {courseM: number; off: number; bearingDeg: number}[] = [];
    for (let i = 1; i < xy.length; i += 1) {
      const [ax, ay] = xy[i - 1]!;
      const dx = xy[i]![0] - ax, dy = xy[i]![1] - ay;
      const length = dx * dx + dy * dy;
      const f = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
      const off = Math.hypot(x - ax - dx * f, y - ay - dy * f);
      if (off <= OFF_M) near.push({courseM: (at[i - 1]! + (at[i]! - at[i - 1]!) * f) * scale, off, bearingDeg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360});
    }
    // 가까운 순으로 골라 서로 떨어진 자리만 남긴다.
    const places: typeof near = [];
    for (const candidate of near.sort((a, b) => a.off - b.off)) {
      if (!places.some(p => Math.abs(p.courseM - candidate.courseM) <= SAME_M)) places.push(candidate);
    }
    if (places.length === 1) return places[0]!;
    if (previousM === null) return null;
    const onward = places.filter(p => p.courseM >= previousM - BACK_M && p.courseM <= previousM + AHEAD_M);
    return onward.length === 1 ? onward[0]! : null;
  };
}

export function createStillPlayback(course: ObserverCourse | null): Playback {
  const locate = course && course.points.length > 1 ? locateOnCourse(course) : null;
  let riders = new Map<string, {input: PlaybackInput; courseM: number | null; bearingDeg: number | null}>();
  return {
    push(input: readonly PlaybackInput[]) {
      riders = new Map(input.map(rider => {
        const old = riders.get(rider.uid);
        if (old && old.input.sampledAtMs === rider.sampledAtMs && old.input.lat === rider.lat && old.input.lng === rider.lng) {
          return [rider.uid, {...old, input: rider}];
        }
        const found = rider.courseM === null ? locate?.(rider, old?.courseM ?? null) ?? null : null;
        return [rider.uid, {input: rider, courseM: rider.courseM ?? found?.courseM ?? null, bearingDeg: found?.bearingDeg ?? null}];
      }));
    },
    sample(localNowMs: number): PlaybackRider[] {
      return [...riders.values()].flatMap(({input, courseM, bearingDeg}) => input.status === "LOST_SIGNAL" || input.status === "DNF" ? [] : [{
        uid: input.uid, courseM, lat: input.lat, lng: input.lng, bearingDeg, speedMps: input.speedMps ?? 0, status: input.status, reverse: false,
        delayed: localNowMs - input.sampledAtMs > STILL_STALE_MS,
      }]);
    },
  };
}
