import type { ObserverOutfit } from "../types";

/**
 * 라이더를 다시 만들 모델. 지금 모습을 두면 undefined.
 * `ready` 는 지금 입힐 수 있는 차림이고, `wanted` 가 있는데 `ready` 가 없으면 읽는 중이거나 읽지 못한 것이다.
 */
export function changeOutfit<M>(
  worn: ObserverOutfit | undefined, wanted: ObserverOutfit | undefined, ready: { outfit: ObserverOutfit; models: M } | undefined, basic: M,
): { outfit?: ObserverOutfit; models: M } | undefined {
  if (ready) return ready.outfit === worn ? undefined : ready;
  return !wanted && worn ? { models: basic } : undefined;
}
