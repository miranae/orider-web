import { useLayoutEffect, useRef, type KeyboardEvent, type SyntheticEvent } from "react";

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
  const holding = useRef(false);
  const owner = uid ?? null;
  const held = last.current;
  // 기다리는 중에 원래 종목으로 되돌아와도 계속 유지한다.
  const result = status === "waiting" && held !== null && held.uid === owner && (held.sport !== sport || holding.current) ? held.value : null;
  useLayoutEffect(() => {
    holding.current = result !== null;
    if (status === "ready") last.current = { value, uid: owner, sport };
    else if (status === "failed" || last.current?.uid !== owner) last.current = null;
  });
  return result;
}

/** 화면 밖(body)에 뜬 대화상자는 React 이벤트만 올라오므로 막지 않는다. */
function blockOutsideTabs(event: SyntheticEvent) {
  if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
  if (event.target.closest(".discipline-tabs")) return;
  event.preventDefault();
  event.stopPropagation();
}

function blockKeysOutsideTabs(event: KeyboardEvent) {
  if (event.key !== "Tab") blockOutsideTabs(event);
}

/** 이전 종목을 유지하는 동안 종목 버튼 외의 조작을 막는다. */
export function sportSwitchProps(busy: boolean) {
  return {
    "aria-busy": busy || undefined,
    onClickCapture: busy ? blockOutsideTabs : undefined,
    onKeyDownCapture: busy ? blockKeysOutsideTabs : undefined,
  };
}
