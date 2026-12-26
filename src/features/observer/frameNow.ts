let skew: number | null = null;
/**
 * 지금 그리는 프레임의 시각(ms, Date.now 기준). 콜백이 늦게 불려도 같은 프레임이면 같은 값이라
 * 재생 위치가 프레임 간격대로 움직인다.
 */
export function frameNow(): number {
  const wall = Date.now();
  const frame = typeof document.timeline?.currentTime === "number" ? document.timeline.currentTime : performance.now();
  // 잠자기 뒤처럼 두 시계가 벌어지면 다시 맞춘다.
  if (skew === null || Math.abs(skew + frame - wall) > 100) skew = wall - frame;
  return skew + frame;
}
