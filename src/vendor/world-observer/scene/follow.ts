import type { Vector3 } from "three";

/** 라이더 키와 몸 폭, 카메라가 몸에 닿는 거리(m) */
const TOP_M = 1.75;
const WIDTH_M = 0.6;
const TOUCH_M = 1.2;
/** 가림을 풀 때 더하는 여유. 경계에서 깜빡이지 않게 한다. */
const KEEP_M = 0.15;

/** rider 가 카메라와 대상 사이를 막는가. 자리는 모두 바닥이고 카메라만 눈높이다. */
export function blocksView(eye: Vector3, target: Vector3, rider: Vector3, blocked: boolean) {
  const keep = blocked ? KEEP_M : 0;
  const x = target.x - eye.x, z = target.z - eye.z;
  const dx = rider.x - eye.x, dz = rider.z - eye.z;
  const top = rider.y + TOP_M + keep;
  if (Math.hypot(dx, dz) < TOUCH_M + keep) return eye.y < top + 0.6;
  const length = Math.hypot(x, z);
  if (length < 0.1) return false;
  const along = (dx * x + dz * z) / length;
  if (along <= 0 || along >= length - 0.8 + keep) return false;
  if (Math.abs(dx * z - dz * x) / length >= WIDTH_M + keep) return false;
  // 대상의 발까지 이은 시선이 그 자리에서 머리보다 높으면 가리지 않는다.
  return eye.y + (target.y + 0.2 - eye.y) * along / length < top;
}

/**
 * 카메라가 따라갈 사람. undefined 면 마지막 자리에 머문다.
 * 고른 사람이 화면에 없으면(완주·끊김) 지금 보던 사람, 그다음 첫 사람을 따라간다. 보던 그 사람이 사라진 것이면 머문다.
 */
export function pickTarget(targetUid: string | null, anchorUid: string | undefined, has: (uid: string) => boolean,
  first: string | undefined) {
  if (targetUid !== null && has(targetUid)) return targetUid;
  if (targetUid !== null && anchorUid === targetUid) return undefined;
  return anchorUid !== undefined && has(anchorUid) ? anchorUid : first;
}
