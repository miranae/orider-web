import { useLayoutEffect, useRef } from "react";

interface HeldValue<T> { value: T; uid: string | null; sport: string }

/**
 * 종목을 바꾸는 동안 마지막으로 완성된 화면의 값을 돌려준다. 유지할 값이 없으면 null.
 * 로딩 화면으로 갈아 끼우면 화면이 깜빡이고 스크롤이 처음으로 돌아간다.
 */
export function useHeldDuringSportSwitch<T>(value: T, { uid, sport, status }: {
  uid: string | null | undefined;
  sport: string;
  status: "waiting" | "ready" | "failed";
}): T | null {
  const last = useRef<HeldValue<T> | null>(null);
  const owner = uid ?? null;
  useLayoutEffect(() => {
    if (status === "ready") last.current = { value, uid: owner, sport };
    else if (status === "failed" || last.current?.uid !== owner) last.current = null;
  });
  const held = last.current;
  return status === "waiting" && held !== null && held.uid === owner && held.sport !== sport ? held.value : null;
}
