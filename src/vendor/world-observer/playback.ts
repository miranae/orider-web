/** 위치 표본 사이를 이어 화면 프레임을 만든다. 표시 전용이며 여기서 만든 거리·좌표는 숫자로 보여 주지 않는다. */
import type { ObserverCourse, ObserverPose, ObserverRider, ObserverStatus } from "./types";

/** "world" 는 1초 안팎의 실시간 표본, "fallback" 은 4~5초보다 드문 대체 조회다. */
export type SampleSource = "world" | "fallback";
/** 늦춰 그리는 시간, 지연 표시, 화면에서 빼는 시간 */
export const TIMING = {
  world: { delayMs: 1200, delayedMs: 3000, removeMs: 8000 },
  fallback: { delayMs: 6000, delayedMs: 12_000, removeMs: 30_000 },
} as const;
export const RENDER_DELAY_MS = TIMING.world.delayMs;
export const COAST_MS = 1000;
export const SNAP_M = 150;
const LANE_HALF_M = 1.2;
const JITTER_M = 8;
/** 예상 자리와의 차이가 이 안이면 비긴 것으로 보고 진행 방향으로 고른다. */
const TIE_M = 5;
/** 서버 시계 차이가 이만큼 줄면 로컬 시계가 바뀐 것으로 보고 다시 맞춘다. */
const CLOCK_JUMP_MS = 3000;
/** 처음과 끝이 이 안이면 닫힌 코스다. */
const CLOSED_M = 5;
/** 방향을 따질 만한 최소 속도(m/s)와 한 표본의 최소 이동(m). */
const MOVING_MPS = 0.5;
const STEP_M = 0.5;
/** 진행 방향(heading)과 코스 방향의 차이가 이보다 크면 거꾸로, 작으면 정방향. 그 사이는 그대로 둔다. */
const REVERSE_DEG = 120;
const FORWARD_DEG = 60;

export type Jersey = readonly [number, number, number];
const JERSEYS: readonly Jersey[] = [
  [0.90, 0.22, 0.21], [0.12, 0.53, 0.90], [0.26, 0.63, 0.28], [0.98, 0.66, 0.15],
  [0.56, 0.27, 0.68], [0.00, 0.67, 0.76], [0.93, 0.25, 0.48], [0.96, 0.49, 0.00],
  [0.36, 0.42, 0.75], [0.49, 0.70, 0.26], [0.63, 0.47, 0.41], [0.99, 0.85, 0.21],
];
function hash(value: string) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return h >>> 0;
}
export const jerseyFor = (uid: string): Jersey => JERSEYS[hash(uid) % JERSEYS.length]!;
export const jerseyCss = (uid: string) => `rgb(${jerseyFor(uid).map(v => Math.round(v * 255)).join(" ")})`;
export const laneFor = (uid: string) => ((hash(`lane:${uid}`) % 1000) / 999 * 2 - 1) * LANE_HALF_M;

const M_PER_DEG = 111_320;
const offsetM = (from: {lat: number; lng: number}, to: {lat: number; lng: number}) => ({
  east: (to.lng - from.lng) * M_PER_DEG * Math.cos(from.lat * Math.PI / 180),
  north: (to.lat - from.lat) * M_PER_DEG,
});
const distanceM = (from: {lat: number; lng: number}, to: {lat: number; lng: number}) => {
  const d = offsetM(from, to);
  return Math.hypot(d.east, d.north);
};
const bearingOf = (east: number, north: number) => (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
/** 두 방향의 차이. 0~180 */
const angleBetween = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

/** 코스 위 거리와 좌표를 서로 바꾼다. 거리는 코스 길이에 맞춘다. */
export function courseLine(course: ObserverCourse) {
  const points = course.points.map(p => ({lat: p.lat, lng: p.lon}));
  const at = [0];
  for (let i = 1; i < points.length; i += 1) at.push(at[i - 1]! + distanceM(points[i - 1]!, points[i]!));
  const total = at[at.length - 1] ?? 0;
  const length = total > 0 ? course.distanceM : 0;
  const scale = total > 0 ? course.distanceM / total : 1;
  for (let i = 0; i < at.length; i += 1) at[i]! *= scale;

  const pointAt = (courseM: number) => {
    let i = 1;
    while (i < points.length - 1 && at[i]! < courseM) i += 1;
    const span = at[i]! - at[i - 1]!;
    const f = span ? (courseM - at[i - 1]!) / span : 0;
    const a = points[i - 1]!, b = points[i]!;
    return {lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f};
  };
  function detectLoop() {
    if (points.length < 3 || length <= 0 || distanceM(points[0]!, points[points.length - 1]!) > CLOSED_M) return false;
    // 온 길을 되짚어 출발점에서 끝나는 왕복 코스는 순환이 아니다.
    return ![0.1, 0.25, 0.4].every(f => distanceM(pointAt(f * length), pointAt((1 - f) * length)) < 20);
  }
  const loop = course.loop ?? detectLoop();

  /** 구간 i 에 가장 가까운 코스 거리와 떨어진 거리 */
  const onSegment = (i: number, position: {lat: number; lng: number}) => {
    const segment = offsetM(points[i - 1]!, points[i]!);
    const to = offsetM(points[i - 1]!, position);
    const square = segment.east ** 2 + segment.north ** 2;
    const f = square ? Math.max(0, Math.min(1, (to.east * segment.east + to.north * segment.north) / square)) : 0;
    return {i, offset: Math.hypot(to.east - segment.east * f, to.north - segment.north * f), courseM: at[i - 1]! + (at[i]! - at[i - 1]!) * f};
  };
  const segmentBearing = (i: number) => {
    const d = offsetM(points[i - 1]!, points[i]!);
    return bearingOf(d.east, d.north);
  };
  /** from 에서 to 까지의 부호 있는 거리. 순환 코스는 짧은 쪽으로 잰다. */
  const step = (from: number, to: number) => {
    const raw = to - from;
    return loop && length > 0 && Math.abs(raw) > length / 2 ? raw - Math.sign(raw) * length : raw;
  };
  const segmentAt = (courseM: number) => {
    let i = 1;
    while (i < points.length - 1 && at[i]! <= courseM) i += 1;
    return i;
  };
  const agrees = (headingDeg: number | null | undefined, i: number, reverse: boolean) =>
    headingDeg != null && i < points.length && angleBetween(headingDeg, segmentBearing(i) + (reverse ? 180 : 0)) < 90;
  /** 가장 가까운 곳에서 5m 안인 자리들(가까운 순). 이웃 구간보다 먼 구간 끝은 뺀다. */
  function candidates(position: {lat: number; lng: number}) {
    const found = points.slice(1).map((_, i) => onSegment(i + 1, position));
    const best = Math.min(...found.map(c => c.offset));
    if (!(best <= 50)) return [];
    return found.filter((c, k) => c.offset <= best + 5 && c.offset <= (found[k - 1]?.offset ?? Infinity) + 0.01
      && c.offset <= (found[k + 1]?.offset ?? Infinity) + 0.01).sort((a, b) => a.offset - b.offset);
  }
  return {
    loop,
    pointAt,
    step,
    /** 코스 밖으로 나간 거리를 순환 코스는 접고, 아니면 끝에서 멈춘다. */
    wrap: (courseM: number) => loop && length > 0 ? ((courseM % length) + length) % length : Math.min(length, Math.max(0, courseM)),
    /** near 앞뒤 구간에서만 찾는다. 왕복 코스의 반대 방향으로 넘어가지 않게 한다. */
    project(position: {lat: number; lng: number}, near: number, reverse = false) {
      let best: number | null = null;
      let distance = Infinity;
      const behind = reverse ? 200 : 50;
      const ahead = reverse ? 50 : 200;
      for (let i = 1; i < points.length; i += 1) {
        const inWindow = (shift: number) => at[i]! + shift >= near - behind && at[i - 1]! + shift <= near + ahead;
        if (!inWindow(0) && !(loop && (inWindow(length) || inWindow(-length)))) continue;
        const found = onSegment(i, position);
        if (found.offset < distance) { distance = found.offset; best = found.courseM; }
      }
      return best;
    },
    /**
     * 겹친 길에서 그릴 자리를 고른다(그리기용). 좌표에서 비슷하게 가까운 코스 위 자리와 서버 값(known) 중 expected 에
     * 가장 가까운 것, 비슷하면 진행 방향과 맞는 것이다. 좌표가 코스에서 50m 넘게 벗어나면 null.
     */
    choose(position: {lat: number; lng: number}, known: number | null, expected: number, headingDeg: number | null | undefined,
      reverse: boolean) {
      const all = candidates(position);
      if (!all.length) return null;
      if (known !== null) all.push({courseM: known, i: segmentAt(known), offset: 0});
      const gap = (c: {courseM: number}) => Math.abs(step(expected, c.courseM));
      const nearest = Math.min(...all.map(gap));
      const tied = all.filter(c => gap(c) <= nearest + TIE_M);
      const agreeing = tied.filter(c => agrees(headingDeg, c.i, reverse));
      return (agreeing.length ? agreeing : tied).sort((a, b) => gap(a) - gap(b)
        || step(expected, b.courseM) * (reverse ? -1 : 1) - step(expected, a.courseM) * (reverse ? -1 : 1))[0]!.courseM;
    },
    /** 첫 표본의 서버 값이 진행 방향과 반대인 겹친 길이면, 방향이 맞는 가까운 쪽으로 바꾼다. */
    orient(position: {lat: number; lng: number}, known: number, headingDeg?: number | null) {
      if (headingDeg == null || agrees(headingDeg, segmentAt(known), false)) return known;
      const other = candidates(position).filter(c => agrees(headingDeg, c.i, false) && Math.abs(step(known, c.courseM)) <= 100)
        .sort((a, b) => Math.abs(step(known, a.courseM)) - Math.abs(step(known, b.courseM)))[0];
      return other ? other.courseM : known;
    },
    /**
     * 이전 자리 없이 코스 전체에서 찾는다(그리기용). 겹친 구간은 진행 방향과 맞는 쪽, 그래도 여럿이면 출발에 가까운 쪽이다.
     * 코스에서 50m 넘게 벗어나면 null.
     */
    locate(position: {lat: number; lng: number}, headingDeg?: number | null) {
      const near = candidates(position);
      if (!near.length) return null;
      const agreeing = near.filter(c => agrees(headingDeg, c.i, false));
      const pool = agreeing.length ? agreeing : near;
      const first = Math.min(...pool.map(c => c.courseM));
      return pool.find(c => c.courseM - first <= 100)!.courseM;
    },
    bearing(courseM: number) {
      const i = segmentAt(courseM);
      return i >= points.length ? null : segmentBearing(i);
    },
  };
}

export type PlaybackInput = Pick<ObserverRider, "uid" | "lat" | "lng" | "sampledAtMs" | "speedMps" | "status" | "courseM" | "headingDeg">;
export interface PlaybackRider {
  uid: string;
  /** 그리기 전용. 화면에 숫자로 보이지 않는다. */
  courseM: number | null;
  lat: number;
  lng: number;
  /** 가는 방향(도). 거꾸로 달리면 코스 방향의 반대다. */
  bearingDeg: number | null;
  speedMps: number;
  status: ObserverStatus;
  /** 코스를 거꾸로 달린다. */
  reverse: boolean;
  /** 새 위치가 늦다(world 3초, fallback 12초). */
  delayed: boolean;
}
type Sample = {t: number; courseM: number | null; lat: number; lng: number; speed: number; reverse: boolean};
type Track = {
  samples: Sample[]; status: ObserverStatus; source: SampleSource;
  courseM: number | null; lat: number | null; lng: number; bearing: number | null;
  /** 마지막으로 그린 방향 */
  drawnReverse: boolean;
  /** 같은 쪽으로 이어진 이동의 표본 수와 거리(m) */
  run: number; runM: number;
  /** 마지막으로 받은 표본의 보낸 시각 그대로. 같은 표본을 다시 받은 것을 가린다. */
  sentAtMs: number | null;
  /** 이 사람의 기기 시계가 서버보다 앞선 만큼. 표본 시각에서 뺀다. */
  aheadMs: number;
  /** 마지막 입력에 있었다. */
  present: boolean;
};
const newTrack = (status: ObserverStatus, source: SampleSource): Track => ({samples: [], status, source, courseM: null, lat: null,
  lng: 0, bearing: null, drawnReverse: false, run: 0, runM: 0, sentAtMs: null, aheadMs: 0, present: true});

export interface PlaybackOptions {
  /** true 면 입력에서 빠진 사람을 바로 지운다(가이드·동의 화면). 아니면 지연 표시 뒤 시간이 지나 뺀다. */
  strictPresence?: boolean;
}

export function createPlayback(course: ObserverCourse | null, {strictPresence = false}: PlaybackOptions = {}) {
  const line = course && course.points.length > 1 ? courseLine(course) : null;
  const tracks = new Map<string, Track>();
  // 서버 시계 - 로컬 시계. 지연이 가장 작았던 관측을 쓴다. 모두가 쓰므로 서버 시각만으로 정한다.
  let offset = -Infinity;
  let serverSeen = -Infinity;

  /** 두 표본 사이에 코스 끝을 거쳐 돌아올 수 있으면 그 끝의 위치를 준다. */
  function turnEnd(a: Sample, m: number, speed: number, t: number) {
    if (!course || !line || line.loop || a.courseM === null) return null;
    const end = a.reverse ? 0 : course.distanceM;
    const distance = Math.abs(end - a.courseM) + Math.abs(end - m);
    return distance <= Math.max(a.speed, speed) * (t - a.t) / 1000 + STEP_M ? end : null;
  }

  /** 반환점에서는 반대 방향 heading 을, 그 밖에서는 이어진 이동을 먼저 본다. */
  function direction(track: Track, rider: PlaybackInput, speed: number, courseM: number | null, t: number) {
    const last = track.samples[track.samples.length - 1];
    const before = last?.reverse ?? false;
    if (!line || courseM === null || speed <= MOVING_MPS) return before;
    const bearing = line.bearing(courseM);
    const difference = rider.headingDeg == null || bearing === null ? NaN : angleBetween(rider.headingDeg, bearing);
    const heading = difference > REVERSE_DEG ? true : difference < FORWARD_DEG ? false : before;
    if (last?.courseM != null) {
      if (heading !== before && turnEnd(last, courseM, speed, t) !== null) {
        track.run = 0;
        track.runM = 0;
        return heading;
      }
      const moved = line.step(last.courseM, courseM);
      if (Math.abs(moved) > SNAP_M) { track.run = 0; track.runM = 0; }
      else if (Math.abs(moved) >= STEP_M) {
        const same = track.run > 0 && Math.sign(moved) === Math.sign(track.runM);
        track.run = same ? track.run + 1 : 1;
        track.runM = same ? track.runM + moved : moved;
      }
    }
    if (track.run >= 2 && Math.abs(track.runM) >= JITTER_M) {
      const reverse = track.runM < 0;
      // 늦게 알아챈 만큼 앞 표본도 같은 방향으로 고친다.
      if (reverse !== before) for (const sample of track.samples.slice(-(track.run - 1))) sample.reverse = reverse;
      return reverse;
    }
    return heading;
  }

  /** 그릴 코스 위 거리. 겹친 길에서는 서버 값이 다른 쪽 길을 고를 수 있어 이어지는 쪽을 고른다. 순위·격차는 건드리지 않는다. */
  function drawnAt(rider: PlaybackInput, known: number | null, last: Sample | undefined, speed: number, t: number) {
    if (!line) return known;
    if (last?.courseM == null) return known === null ? line.locate(rider, rider.headingDeg) : line.orient(rider, known, rider.headingDeg);
    const sign = last.reverse ? -1 : 1;
    const expected = line.wrap(last.courseM + sign * speed * (t - last.t) / 1000);
    const chosen = line.choose(rider, known, expected, rider.headingDeg, last.reverse);
    // 서버 값이 없을 때 멀리 떨어진 자리(교차하는 길)는 고르지 않는다.
    if (chosen !== null && (known !== null || Math.abs(line.step(expected, chosen)) <= SNAP_M)) return chosen;
    return known ?? line.project(rider, last.courseM, last.reverse) ?? last.courseM;
  }

  return {
    /** serverNowMs 는 이 표본을 받은 때의 서버 시각이다. */
    push(riders: readonly PlaybackInput[], serverNowMs: number, localNowMs: number, source: SampleSource = "world") {
      // 같은 서버 시각을 다시 넣은 것은 새 관측이 아니다.
      if (serverNowMs !== serverSeen) {
        serverSeen = serverNowMs;
        const observed = serverNowMs - localNowMs;
        offset = observed < offset - CLOCK_JUMP_MS ? observed : Math.max(offset, observed);
      }
      const seen = new Set<string>();
      for (const rider of riders) {
        seen.add(rider.uid);
        const track = tracks.get(rider.uid) ?? newTrack(rider.status, source);
        tracks.set(rider.uid, track);
        track.status = rider.status;
        track.present = true;
        if (rider.sampledAtMs === track.sentAtMs) continue;
        // 기기 시계가 앞선 사람은 그만큼 그 사람의 표본만 당긴다. 앞선 폭이 커지면 앞 표본도 함께 당겨 간격을 지킨다.
        const ahead = rider.sampledAtMs - serverNowMs;
        const aheadMs = ahead > 0 ? Math.max(track.aheadMs, ahead) : 0;
        for (const sample of track.samples) sample.t -= Math.max(0, aheadMs - track.aheadMs);
        track.aheadMs = aheadMs;
        const t = rider.sampledAtMs - aheadMs;
        const last = track.samples[track.samples.length - 1];
        if (last && t <= last.t) continue;
        track.sentAtMs = rider.sampledAtMs;
        track.source = source;
        const speed = Number.isFinite(rider.speedMps) ? Math.max(0, rider.speedMps!) : 0;
        const known = rider.courseM !== null && Number.isFinite(rider.courseM) && rider.courseM >= 0 ? rider.courseM : null;
        const courseM = drawnAt(rider, known, last, speed, t);
        const reverse = direction(track, rider, speed, courseM, t);
        track.samples.push({t, courseM, lat: rider.lat, lng: rider.lng, speed, reverse});
        if (track.samples.length > 8) track.samples.shift();
      }
      // 동의 철회 등을 바로 반영해야 하는 화면만 빠진 사람을 바로 지운다.
      for (const [uid, track] of tracks) {
        if (seen.has(uid)) continue;
        track.present = false;
        if (strictPresence) tracks.delete(uid);
      }
    },
    sample(localNowMs: number): PlaybackRider[] {
      const serverNow = localNowMs + offset;
      const result: PlaybackRider[] = [];
      for (const [uid, track] of tracks) {
        const {samples} = track;
        const timing = TIMING[track.source];
        const time = serverNow - timing.delayMs;
        const last = samples[samples.length - 1];
        if (!last || serverNow - last.t > timing.removeMs) {
          // 목록에 남아 있는 동안은 마지막 표본을 기억해, 같은 표본이 새것으로 다시 보이지 않게 한다.
          if (!track.present) tracks.delete(uid);
          else if (last) tracks.set(uid, {...newTrack(track.status, track.source), sentAtMs: track.sentAtMs, aheadMs: track.aheadMs});
          continue;
        }
        if (track.status === "LOST_SIGNAL" || track.status === "DNF") continue;
        let index = samples.length - 1;
        while (index > 0 && samples[index]!.t > time) index -= 1;
        const a = samples[index]!;
        const b = samples[index + 1];
        let {courseM, lat, lng, speed, reverse} = a;
        let bearing = track.bearing;
        if (b && time > a.t) {
          const move = offsetM(a, b);
          const along = a.courseM !== null && b.courseM !== null ? line ? line.step(a.courseM, b.courseM) : b.courseM - a.courseM : null;
          const jumped = Math.hypot(move.east, move.north) > SNAP_M || (along !== null && Math.abs(along) > SNAP_M);
          if (!jumped) {
            const f = (time - a.t) / (b.t - a.t);
            courseM = a.courseM === null || along === null ? a.courseM : line ? line.wrap(a.courseM + along * f) : a.courseM + along * f;
            lat = a.lat + (b.lat - a.lat) * f;
            lng = a.lng + (b.lng - a.lng) * f;
            speed = a.speed + (b.speed - a.speed) * f;
            reverse = b.reverse;
            // 반환 전후의 두 자리를 곧장 이으면 끝에 닿기 전에 방향이 바뀐다.
            if (a.reverse !== b.reverse && a.courseM !== null && b.courseM !== null) {
              const end = turnEnd(a, b.courseM, b.speed, b.t);
              if (end !== null) {
                const left = Math.abs(end - a.courseM);
                const remaining = left - (left + Math.abs(end - b.courseM)) * f;
                courseM = end + (a.reverse ? 1 : -1) * Math.abs(remaining);
                reverse = remaining > 0 ? a.reverse : b.reverse;
              }
            }
            if (Math.hypot(move.east, move.north) > 1) bearing = bearingOf(move.east, move.north);
          }
        } else if (!b) {
          const previous = samples[index - 1];
          if (previous) {
            const move = offsetM(previous, a);
            if (Math.hypot(move.east, move.north) > 1) bearing = bearingOf(move.east, move.north);
          }
        }
        const sign = reverse ? -1 : 1;
        if (courseM !== null && line) {
          const along = line.bearing(courseM);
          if (along !== null) bearing = (along + (reverse ? 180 : 0)) % 360;
        }
        // 표본이 늦으면 마지막 속도로 1초까지만 더 간다.
        if (!b && time > a.t && track.status === "RIDING") {
          const meters = a.speed * Math.min(time - a.t, COAST_MS) / 1000;
          if (courseM !== null) courseM = line ? line.wrap(courseM + sign * meters) : courseM + meters;
          if (bearing !== null) {
            lat += meters * Math.cos(bearing * Math.PI / 180) / M_PER_DEG;
            lng += meters * Math.sin(bearing * Math.PI / 180) / (M_PER_DEG * Math.cos(lat * Math.PI / 180));
          }
        }
        // 작은 보정으로는 가는 방향의 뒤로 가지 않는다. 150m 넘게 튀거나 방향이 바뀌면 바로 옮긴다.
        if (courseM !== null && track.courseM !== null && reverse === track.drawnReverse) {
          const moved = (line ? line.step(track.courseM, courseM) : courseM - track.courseM) * sign;
          if (moved < 0 && -moved <= SNAP_M) courseM = track.courseM;
        }
        if (track.lat !== null && bearing !== null) {
          const back = offsetM({lat: track.lat, lng: track.lng}, {lat, lng});
          const along = back.east * Math.sin(bearing * Math.PI / 180) + back.north * Math.cos(bearing * Math.PI / 180);
          if (along < 0 && Math.hypot(back.east, back.north) <= JITTER_M) { lat = track.lat; lng = track.lng; }
        }
        Object.assign(track, {courseM, lat, lng, bearing, drawnReverse: reverse});
        result.push({uid, courseM, lat, lng, bearingDeg: bearing, speedMps: speed, status: track.status, reverse,
          delayed: serverNow - last.t > timing.delayedMs});
      }
      return result;
    },
  };
}
export type Playback = ReturnType<typeof createPlayback>;

/** 재생 결과를 3D 장면에 넘길 모양으로 바꾼다. 코스 위 자리를 모르는 사람은 뺀다. */
export const posesFrom = (riders: readonly PlaybackRider[]): ObserverPose[] => riders.flatMap(r => r.courseM === null ? [] : [{
  uid: r.uid, courseM: r.courseM, lateralM: laneFor(r.uid), speedMps: r.speedMps, reverse: r.reverse,
  riding: r.status === "RIDING" && !r.delayed && r.speedMps > MOVING_MPS, jersey: jerseyFor(r.uid),
}]);
