/** 도로 표본 위의 자리 계산. 거리는 도로 시작점에서 잰 m 다. */
export interface Road {
  roadLengthM: number;
  loop: boolean;
  /** 표본마다 (동, 북, 고도, 동쪽에서 북쪽으로 잰 방향) */
  road: Float32Array;
}

const MAX_LENGTH_GAP = 0.02;

/** 순환 코스는 한 바퀴로 접고, 아니면 양 끝에서 멈춘다. */
export function wrapAlong({ roadLengthM, loop }: Road, alongM: number) {
  if (loop) return ((alongM % roadLengthM) + roadLengthM) % roadLengthM;
  return Math.min(roadLengthM, Math.max(0, alongM));
}

export function roadAt(road: Road, alongM: number) {
  const last = road.road.length / 4 - 1;
  const exact = wrapAlong(road, alongM) / road.roadLengthM * last;
  const i = Math.min(last - 1, Math.floor(exact));
  const t = exact - i;
  const value = (offset: number) => road.road[i * 4 + offset]! * (1 - t) + road.road[(i + 1) * 4 + offset]! * t;
  return { east: value(0), north: value(1), up: value(2), heading: road.road[Math.round(exact) * 4 + 3]! };
}

/** 두 방향의 차이. -π~π */
export const turnBetween = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** 앞뒤 표본을 이어 잰 방향·경사·굽음. 표본 사이에서 튀지 않는다. */
export function slopeAt(road: Road, alongM: number) {
  const back = roadAt(road, alongM - 8);
  const here = roadAt(road, alongM);
  const front = roadAt(road, alongM + 8);
  const before = Math.atan2(here.north - back.north, here.east - back.east);
  const after = Math.atan2(front.north - here.north, front.east - here.east);
  const run = Math.hypot(front.east - back.east, front.north - back.north);
  return {
    heading: run > 0.1 ? Math.atan2(front.north - back.north, front.east - back.east) : here.heading,
    pitch: run > 0.1 ? Math.atan2(front.up - back.up, run) : 0,
    /** 왼쪽으로 굽으면 + (1/m) */
    curvature: run > 8 ? turnBetween(before, after) / 8 : 0,
  };
}

/** 배경은 가시 구간 두 칸마다 새로 만든다. */
export const levelAt = (road: Road & { segmentM: number }, alongM: number) =>
  Math.floor(wrapAlong(road, alongM) / (2 * road.segmentM));

export const levelCenter = (road: Road & { segmentM: number }, level: number) =>
  Math.min(road.roadLengthM, (2 * level + 1) * road.segmentM);

/** 달리는 방향의 다음 구간. 순환 코스는 처음으로 돌아가고, 끝이면 그대로다. */
export function nextLevel(road: Road & { segmentM: number }, level: number) {
  const last = Math.floor((road.roadLengthM - 1e-6) / (2 * road.segmentM));
  if (level < last) return level + 1;
  return road.loop ? 0 : level;
}

/** 거꾸로 달릴 때의 다음 구간 */
export function previousLevel(road: Road & { segmentM: number }, level: number) {
  if (level > 0) return level - 1;
  return road.loop ? Math.floor((road.roadLengthM - 1e-6) / (2 * road.segmentM)) : 0;
}

/** 돌아서는 데 걸리는 시간(초) */
const TURN_S = 1.2;

/** 0(정방향)과 1(거꾸로) 사이를 dt 만큼 옮긴다. */
export const turnToward = (turn: number, reverse: boolean, dt: number) =>
  reverse ? Math.min(1, turn + dt / TURN_S) : Math.max(0, turn - dt / TURN_S);

/** 돌아선 정도만큼 돌린 방향. flip 은 경사·굽음에 곱한다(정방향 1, 거꾸로 -1). */
export function facing(roadHeading: number, turn: number) {
  const angle = turn * turn * (3 - 2 * turn) * Math.PI;
  return { heading: roadHeading + angle, flip: Math.cos(angle) };
}

/** 모임 코스 거리를 배경 도로 거리로 바꾸는 함수. 길이가 2% 넘게 다르면 다른 코스다. */
export function courseMapping(roadLengthM: number, courseDistanceM: number) {
  if (!(courseDistanceM > 0) || !(Math.abs(roadLengthM - courseDistanceM) / courseDistanceM <= MAX_LENGTH_GAP)) {
    throw new Error("배경 도로와 코스의 길이가 맞지 않습니다.");
  }
  return (courseM: number) => courseM * roadLengthM / courseDistanceM;
}
