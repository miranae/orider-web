import { jerseyCss, type PlaybackRider } from "../../vendor/world-observer";
import type { ObserverRoad } from "../../vendor/world-observer";
import type { ObserverCourse as SpectatorCourse } from "./props";

interface Props {
  road: ObserverRoad | null;
  course: SpectatorCourse | null;
  riders: readonly PlaybackRider[];
  watchedUid: string | null;
}
const SIZE = 100;
const PAD = 8;
const STRIP_W = 1000;
const STRIP_H = 24;

/** 출발에서부터의 비율. 점을 놓는 데만 쓴다. */
function ratioOf(rider: PlaybackRider, course: SpectatorCourse, loop: boolean) {
  const meters = rider.courseM;
  // 코스 위 자리가 모호한 사람은 점을 놓지 않는다.
  if (meters === null || !course.distanceM) return null;
  return loop ? (meters / course.distanceM) % 1 : Math.min(1, meters / course.distanceM);
}
const watchedLast = (watchedUid: string | null) => (a: PlaybackRider, b: PlaybackRider) => Number(a.uid === watchedUid) - Number(b.uid === watchedUid);

/** 코스 선과 점. 도로 표본이 있으면 그것을, 없으면 코스 좌표를 그린다. */
export function RouteMap({road, course, riders, watchedUid, label}: Props & {label: string}) {
  const scaleX = Math.cos((course?.points[0]?.lat ?? riders[0]?.lat ?? 37) * Math.PI / 180);
  const path = road ? road.samples.map(s => [s.eastM, s.northM] as const)
    : course?.points.map(p => [p.lon * scaleX, p.lat] as const) ?? [];
  const at = (rider: PlaybackRider): readonly [number, number] | null => {
    if (!road || !course) return road ? null : [rider.lng * scaleX, rider.lat];
    const ratio = ratioOf(rider, course, road.loop);
    return ratio === null ? null : path[Math.round(ratio * (path.length - 1))] ?? null;
  };
  const dots = [...riders].sort(watchedLast(watchedUid)).flatMap(r => { const point = at(r); return point ? [{uid: r.uid, point}] : []; });
  const all = path.length ? path : dots.map(d => d.point);
  if (!all.length) return null;
  const xs = all.map(p => p[0]);
  const ys = all.map(p => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = (SIZE - PAD * 2) / (Math.max(maxX - minX, maxY - minY) || 1);
  const xy = ([x, y]: readonly [number, number]) =>
    [SIZE / 2 + (x - (minX + maxX) / 2) * k, SIZE / 2 - (y - (minY + maxY) / 2) * k] as const;
  const line = path.map(p => xy(p).join(",")).join(" ");

  return <svg className="observer-map-svg" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={label}>
    {path.length > 1 && <><polyline className="observer-route-halo" points={line} /><polyline className="observer-route" points={line} /></>}
    {dots.map(({uid, point}) => {
      const [x, y] = xy(point);
      return <circle key={uid} className={uid === watchedUid ? "is-watched" : undefined} cx={x} cy={y} r={uid === watchedUid ? 5.5 : 3} style={{fill: jerseyCss(uid)}} />;
    })}
  </svg>;
}

/** 무대 바닥의 가는 고도 띠와 주행자 점. 고도가 없으면 진행 선만 그린다. */
export function ElevationStrip({road, course, riders, watchedUid, label}: Props & {label: string}) {
  if (!course || (!road && riders.every(r => r.courseM === null))) return null;
  const heights = road?.samples.map(s => s.upM) ?? [];
  const low = heights.length ? Math.min(...heights) : 0;
  const rise = heights.length ? Math.max(...heights) - low : 0;
  const yAt = (ratio: number) => rise > 1 ? STRIP_H - 3 - (heights[Math.round(ratio * (heights.length - 1))]! - low) / rise * (STRIP_H - 6) : STRIP_H - 5;
  return <div className="observer-strip" data-observer-id="OB-1-10" data-observer-panel role="img" aria-label={label}>
    <svg viewBox={`0 0 ${STRIP_W} ${STRIP_H}`} preserveAspectRatio="none" aria-hidden="true">
      {rise > 1 ? <polygon points={`0,${STRIP_H} ${heights.map((_, i) => `${i / (heights.length - 1) * STRIP_W},${yAt(i / (heights.length - 1))}`).join(" ")} ${STRIP_W},${STRIP_H}`} />
        : <line x1="0" x2={STRIP_W} y1={STRIP_H - 5} y2={STRIP_H - 5} />}
    </svg>
    {[...riders].sort(watchedLast(watchedUid)).map(r => {
      const ratio = ratioOf(r, course, road?.loop ?? false);
      // svg 는 가로로 늘어나므로 점은 따로 얹어 둥글게 둔다.
      return ratio === null ? null : <i key={r.uid} className={r.uid === watchedUid ? "is-watched" : undefined}
        style={{left: `${ratio * 100}%`, top: `${yAt(ratio) / STRIP_H * 100}%`, background: jerseyCss(r.uid)}} />;
    })}
  </div>;
}
