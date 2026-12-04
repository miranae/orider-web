import { Activity, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * 숨긴 표면의 React 상태는 보존하고 구독·타이머 효과는 정리한다. 인증 브리지는 이 경계 밖에 둔다.
 *
 * [contentVisible] 은 호스트가 표면 선택을 비운 동안(코치 탭을 떠남) false 다. 숨김은 `display: none` 이라
 * 문서 높이가 0 이 되며 스크롤이 맨 위로 잘린다 — 숨기기 직전 위치를 기억했다가 다시 보일 때 되돌린다.
 * [scrollKey] 는 같은 문서 안의 서로 다른 화면(표면·코치 하위 페이지·종목)을 구분해 위치를 따로 기억한다.
 */
export function RetainedSurfaceActivity({ foreground, contentVisible = true, scrollKey = "", scrollReset = 0, onScrollReset, onVisibilityChange, children }: {
  foreground: boolean;
  contentVisible?: boolean;
  scrollKey?: string;
  scrollReset?: number;
  onScrollReset?: () => void;
  onVisibilityChange?: (visible: boolean) => void;
  children: ReactNode;
}) {
  const [documentVisible, setDocumentVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const refresh = () => setDocumentVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);
  const active = foreground && documentVisible;
  useLayoutEffect(() => onVisibilityChange?.(active && contentVisible), [active, contentVisible, onVisibilityChange]);
  useDocumentScrollRetention(active && contentVisible, scrollKey, scrollReset, onScrollReset);
  return <Activity mode={active ? "visible" : "hidden"}>{children}</Activity>;
}

/** 다시 보인 뒤 내용이 비동기로 다시 커지는 동안 위치를 계속 맞추는 최대 시간. */
export const SCROLL_RESTORE_WINDOW_MS = 4000;
/** 사용자가 직접 화면을 움직이기 시작한 신호 — 이후로는 복원이 위치를 빼앗지 않는다. */
const USER_SCROLL_INTENT_EVENTS = ["touchstart", "wheel", "keydown", "pointerdown"] as const;

/**
 * 보이는 동안의 문서 스크롤 위치를 [key] 별로 기억하고, 숨겼다 다시 보일 때 그 화면의 위치로 되돌린다.
 * 숨긴 뒤 문서가 줄며 생기는 스크롤 이벤트(위치 0)는 보이지 않는 동안이라 기록하지 않는다.
 * 보이는 채로 key 가 바뀌면(종목·하위 페이지 전환) 그 화면에서 마지막으로 보던 위치로 옮기고,
 * 처음 보는 화면이면 위치를 건드리지 않는다.
 *
 * 숨겼다 다시 보이면 숨김 동안 정리된 효과가 재실행돼 표면이 목록을 비우고 다시 읽는 일이 흔하다(선수 프로필 등).
 * 그동안 문서가 짧아져 위치가 문서 끝(= 맨 아래)으로 잘리므로, 숨김→표시일 때만 복원을 기다리는 동안([SCROLL_RESTORE_WINDOW_MS])
 * 문서 크기가 바뀔 때마다 목표 위치로 다시 맞춘다. 사용자가 화면을 만지면 즉시 멈추고,
 * 기다리는 동안 생긴 잘린 위치는 기록하지 않는다(#2067).
 */
export function useDocumentScrollRetention(visible: boolean, key = "", reset = 0, onReset?: () => void) {
  const lastReset = useRef(reset);
  const saved = useRef(new Map<string, number>());
  const visibleRef = useRef(visible);
  const keyRef = useRef(key);
  // 복원을 기다리는 중이면 그 목표. 이 동안의 스크롤 이벤트는 복원·잘림이 만든 것이라 기록하지 않는다.
  const pendingRef = useRef<{ key: string; y: number } | null>(null);
  useEffect(() => {
    const record = () => {
      if (visibleRef.current && !pendingRef.current) saved.current.set(keyRef.current, window.scrollY);
    };
    window.addEventListener("scroll", record, { passive: true });
    return () => window.removeEventListener("scroll", record);
  }, []);
  useLayoutEffect(() => {
    const wasVisible = visibleRef.current;
    const sameKey = keyRef.current === key;
    visibleRef.current = visible;
    keyRef.current = key;
    pendingRef.current = null;
    if (visible && lastReset.current !== reset) {
      lastReset.current = reset;
      saved.current.set(key, 0);
      window.scrollTo(0, 0);
      onReset?.();
      return;
    }
    const y = saved.current.get(key);
    if (!visible || (wasVisible && sameKey) || y === undefined) return;
    // 다시 보일 때 맨 위였던 화면은 그대로 둔다. 보이는 채로 화면이 바뀌면 맨 위였던 위치도 되돌린다.
    if (!wasVisible && y <= 0) return;
    if (wasVisible) {
      // 보이는 채로 화면만 바뀌면(코치 종목·하위 페이지, 딥링크의 scrollIntoView) 종전처럼 바로 옮기고
      // 한 프레임 뒤 한 번만 더 맞춘다 — 화면이 스스로 정한 위치를 몇 초씩 붙잡지 않는다.
      window.scrollTo(0, y);
      const frame = window.requestAnimationFrame(() => {
        if (visibleRef.current && keyRef.current === key && window.scrollY !== y) window.scrollTo(0, y);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    const target = { key, y };
    pendingRef.current = target;
    const align = () => {
      if (pendingRef.current === target && window.scrollY !== y) window.scrollTo(0, y);
    };
    align();
    // 다시 보인 직후 레이아웃이 한 프레임 늦게 커지면 첫 이동이 잘린다 — 한 번 더 맞춘다.
    const frame = window.requestAnimationFrame(align);
    // 효과 재실행으로 내용이 줄었다 다시 커지는 동안은 문서 크기가 바뀔 때마다 맞춘다.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(align) : null;
    observer?.observe(document.documentElement);
    observer?.observe(document.body);
    const stop = () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      observer?.disconnect();
      for (const type of USER_SCROLL_INTENT_EVENTS) window.removeEventListener(type, finish, true);
      if (pendingRef.current === target) pendingRef.current = null;
    };
    // 기한이 지나도 못 맞춘 위치(내용이 끝내 짧음)는 기록하지 않는다 — 다음 스크롤부터 다시 기록한다.
    const finish = () => stop();
    const timer = window.setTimeout(finish, SCROLL_RESTORE_WINDOW_MS);
    for (const type of USER_SCROLL_INTENT_EVENTS) window.addEventListener(type, finish, { capture: true, passive: true });
    return stop;
  }, [visible, key, reset, onReset]);
}
