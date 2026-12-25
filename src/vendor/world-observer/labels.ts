/**
 * 이름표 자리 잡기. 3D 와 지도가 같이 쓴다.
 * 자리는 기억해 두고, 한동안 막혀 있을 때만 옮긴다. 기준점은 그대로 따라가고 기준점에서 떨어진 거리만 부드럽게 바꾼다.
 */
import type { ObserverLabel } from "./types";

export interface Box { left: number; top: number; right: number; bottom: number }
/** 기준점에서 본 이름표 왼쪽 위 */
export interface Spot { dx: number; dy: number }
export interface LabelRequest {
  uid: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 좋은 순서. 순번이 곧 자리 이름이라 프레임마다 같은 뜻이어야 한다. */
  spots: readonly Spot[];
  /** 자리가 없어도 감추지 않는다. */
  keep?: boolean;
}
export interface PlacedLabel { x: number; y: number; slot: number; shown: boolean }
export interface PlaceArea {
  stage: { width: number; height: number };
  /** 이름표가 가리면 안 되는 곳 */
  blocked: readonly Box[];
  nowMs: number;
  /** 무대 밖으로 나가면 안쪽으로 밀어 넣는다. */
  clamp?: boolean;
}
export interface LabelPlacer {
  /** 앞에 있는 요청이 먼저 자리를 잡는다. */
  place(requests: readonly LabelRequest[], area: PlaceArea): Map<string, PlacedLabel>;
}

/** 이만큼 막혀 있거나(또는 비어 있어야) 바꾼다. */
export const LABEL_WAIT_MS = 400;
/** 바꾼 뒤에는 이만큼 머문다. */
export const LABEL_STAY_MS = 1000;
/** 이 정도 겹침은 막힌 것으로 보지 않는다. */
export const LABEL_SLACK = 2;
const MOVE_MS = 240;
const FORGET_MS = 1000;

const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

interface State { slot: number; offset: Spot; from: Spot; movedAt: number; shown: boolean; changedAt: number; since: number | null; seenAt: number }

export function createLabelPlacer({ reducedMotion = () => false }: { reducedMotion?: () => boolean } = {}): LabelPlacer {
  const states = new Map<string, State>();
  return {
    place(requests, { stage, blocked, nowMs, clamp = false }) {
      const taken: Box[] = [...blocked];
      const result = new Map<string, PlacedLabel>();
      const still = reducedMotion();
      for (const request of requests) {
        const { uid, x, y, width, height, spots, keep = false } = request;
        const corner = (offset: Spot) => {
          const left = x + offset.dx, top = y + offset.dy;
          return clamp
            ? { left: Math.max(0, Math.min(left, stage.width - width)), top: Math.max(0, Math.min(top, stage.height - height)) }
            : { left, top };
        };
        const free = (slot: number, slack: number) => {
          const { left, top } = corner(spots[slot]!);
          const box = { left: left + slack, top: top + slack, right: left + width - slack, bottom: top + height - slack };
          return left >= -slack && top >= -slack && left + width <= stage.width + slack && top + height <= stage.height + slack
            && !taken.some(other => overlaps(box, other));
        };
        const open = () => spots.findIndex((_, slot) => free(slot, 0));
        const nearest = (from: Spot) => spots.reduce((best, spot, slot) => !free(slot, 0) ? best
          : best < 0 || Math.hypot(spot.dx - from.dx, spot.dy - from.dy) < Math.hypot(spots[best]!.dx - from.dx, spots[best]!.dy - from.dy) ? slot : best, -1);
        let state = states.get(uid);
        if (state && (nowMs - state.seenAt > FORGET_MS || state.slot >= spots.length)) state = undefined;
        if (!state) {
          const found = open();
          const slot = Math.max(0, found);
          state = { slot, offset: spots[slot]!, from: spots[slot]!, movedAt: -Infinity, shown: found >= 0 || keep, changedAt: nowMs, since: null, seenAt: nowMs };
          states.set(uid, state);
        } else if (state.shown) {
          if (free(state.slot, LABEL_SLACK)) state.since = null;
          else {
            state.since ??= nowMs;
            if (nowMs - state.since >= LABEL_WAIT_MS && nowMs - state.changedAt >= LABEL_STAY_MS) {
              // 덜 움직이도록 지금 자리에서 가장 가까운 빈자리로 간다.
              const found = nearest(state.offset);
              if (found >= 0) { state.slot = found; state.from = state.offset; state.movedAt = nowMs; }
              else if (!keep) state.shown = false;
              if (found >= 0 || !keep) { state.changedAt = nowMs; state.since = null; }
            }
          }
        } else {
          const found = open();
          if (found < 0) state.since = null;
          else state.since ??= nowMs;
          if (found >= 0 && (keep || (nowMs - state.since! >= LABEL_WAIT_MS && nowMs - state.changedAt >= LABEL_STAY_MS))) {
            state.slot = found;
            state.movedAt = -Infinity;
            state.shown = true;
            state.changedAt = nowMs;
            state.since = null;
          } else if (keep) state.shown = true;
        }
        const target = spots[state.slot]!;
        // 자리 사이만 천천히 옮긴다. 시작과 끝이 느려 한 프레임에 크게 뛰지 않는다.
        const t = still ? 1 : Math.min(1, Math.max(0, (nowMs - state.movedAt) / MOVE_MS));
        const k = t * t * (3 - 2 * t);
        state.offset = { dx: state.from.dx + (target.dx - state.from.dx) * k, dy: state.from.dy + (target.dy - state.from.dy) * k };
        if (t === 1) state.offset = target;
        state.seenAt = nowMs;
        if (state.shown) {
          const { left, top } = corner(target);
          taken.push({ left, top, right: left + width, bottom: top + height });
        }
        const at = corner(state.offset);
        result.set(uid, { x: at.left, y: at.top, slot: state.slot, shown: state.shown });
      }
      for (const [uid, state] of states) if (nowMs - state.seenAt > FORGET_MS) states.delete(uid);
      return result;
    },
  };
}

export interface Placement { x: number; y: number; far: boolean; pointer: boolean; shown: boolean }
const FAR_M = 60;
/** 장면의 세로 화각 55도에서 1m 가 차지하는 화면 높이 비율 */
const FOCAL = 0.96;

/** 3D 이름표. 주행자 몸, 다른 이름표, 오버레이를 가리지 않는다. 보고 있는 사람이 먼저, 그다음은 `rankOf` 순이다. */
export function placeLabels(placer: LabelPlacer, list: readonly ObserverLabel[], size: (uid: string) => {width: number; height: number} | null,
  stage: {width: number; height: number}, panels: readonly Box[], watchedUid: string | null, nowMs: number,
  rankOf: (uid: string) => number = () => 0): Map<string, Placement> {
  // 이름표 기준점은 머리 위라 그 아래가 몸이다.
  const bodies = list.map(label => {
    const meter = stage.height * FOCAL / Math.max(1, label.distanceM);
    return {left: label.x - 0.45 * meter, right: label.x + 0.45 * meter, top: label.y, bottom: label.y + 1.8 * meter};
  });
  const order = [...list].sort((a, b) => Number(b.uid === watchedUid) - Number(a.uid === watchedUid)
    || rankOf(a.uid) - rankOf(b.uid) || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  const requests = order.flatMap(label => {
    const box = size(label.uid);
    if (!box) return [];
    const {width, height} = box;
    const above = [0, 1, 2, 3].map(step => ({dx: -width / 2, dy: -height - 6 - step * (height + 2)}));
    const beside = [1, -1].map(side => ({dx: side > 0 ? 22 : -width - 22, dy: -height}));
    return [{uid: label.uid, x: label.x, y: label.y, width, height, spots: [above[0]!, above[1]!, ...beside, above[2]!, above[3]!]}];
  });
  const placed = placer.place(requests, {stage, blocked: [...panels, ...bodies], nowMs});
  const distances = new Map(list.map(label => [label.uid, label.distanceM]));
  return new Map([...placed].map(([uid, {x, y, slot, shown}]) =>
    [uid, {x, y, shown, far: distances.get(uid)! > FAR_M, pointer: slot === 0}]));
}
