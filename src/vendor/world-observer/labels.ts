/** 3D 이름표 자리 잡기. 주행자 몸, 다른 이름표, 오버레이를 가리지 않는다. */
import type { ObserverLabel } from "./types";

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Placement { x: number; y: number; far: boolean; pointer: boolean }
const FAR_M = 60;
/** 장면의 세로 화각 55도에서 1m 가 차지하는 화면 높이 비율 */
const FOCAL = 0.96;
const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export function placeLabels(list: readonly ObserverLabel[], size: (uid: string) => {width: number; height: number} | null,
  stage: {width: number; height: number}, panels: readonly Box[], watchedUid: string | null): Map<string, Placement> {
  // 이름표 기준점은 머리 위라 그 아래가 몸이다.
  const taken: Box[] = [...panels, ...list.map(label => {
    const meter = stage.height * FOCAL / Math.max(1, label.distanceM);
    return {left: label.x - 0.45 * meter, right: label.x + 0.45 * meter, top: label.y, bottom: label.y + 1.8 * meter};
  })];
  const result = new Map<string, Placement>();
  for (const label of [...list].sort((a, b) => Number(b.uid === watchedUid) - Number(a.uid === watchedUid) || a.distanceM - b.distanceM)) {
    const box = size(label.uid);
    if (!box) continue;
    const {width, height} = box;
    const above = [0, 1, 2, 3].map(step => ({left: label.x - width / 2, top: label.y - height - 6 - step * (height + 2), pointer: step === 0}));
    const beside = [1, -1].map(side => ({left: side > 0 ? label.x + 22 : label.x - width - 22, top: label.y - height, pointer: false}));
    const spot = [above[0]!, above[1]!, ...beside, above[2]!, above[3]!].find(({left, top}) => {
      const next = {left, top, right: left + width, bottom: top + height};
      return left >= 0 && top >= 0 && next.right <= stage.width && !taken.some(other => overlaps(next, other));
    });
    if (!spot) continue;
    taken.push({left: spot.left, top: spot.top, right: spot.left + width, bottom: spot.top + height});
    result.set(label.uid, {x: spot.left, y: spot.top, far: label.distanceM > FAR_M, pointer: spot.pointer});
  }
  return result;
}
