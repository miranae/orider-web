/** setTimeout 이 받는 가장 긴 지연. 더 길면 나눠 예약한다. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** `ms` 뒤에 한 번 실행한다. 돌려주는 함수로 예약을 취소한다. */
export function afterDelay(ms: number, run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const wait = (left: number) => {
    timer = setTimeout(() => left > MAX_TIMER_MS ? wait(left - MAX_TIMER_MS) : run(), Math.min(left, MAX_TIMER_MS));
  };
  wait(ms);
  return () => clearTimeout(timer);
}
