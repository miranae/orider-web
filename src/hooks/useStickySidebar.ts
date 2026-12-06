import { useLayoutEffect, useState } from "react";

/**
 * 홈 양옆 칸을 스크롤 영역에 붙여 둔다.
 * 칸이 화면보다 짧으면 위쪽에 붙고, 길면 끝까지 스크롤된 뒤 아래쪽에 붙는다(sticky top 을 음수로).
 * 계산한 값은 `--dashboard-sticky-top` 으로만 내보내고, 위치 규칙은 CSS 가 가진다.
 * 콜백 ref 라서 모바일→데스크톱 전환처럼 칸이 나중에 생겨도 다시 붙는다.
 */
export function useStickySidebar<T extends HTMLElement>() {
  const [element, setElement] = useState<T | null>(null);
  useLayoutEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const scroller = element.closest<HTMLElement>("main") ?? document.documentElement;
    const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-6")) || 24;
    const update = () => {
      const top = Math.min(gap, scroller.clientHeight - element.offsetHeight - gap);
      element.style.setProperty("--dashboard-sticky-top", `${Math.round(top)}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(scroller);
    update();
    return () => observer.disconnect();
  }, [element]);
  return setElement;
}
