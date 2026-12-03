import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { RouteTabNav } from "../../components/TabNav";
import { OWN_PROFILE_TABS, type OwnProfileTab } from "../hubNavigation";

/** 탭 줄이 위에 붙는 위치(앱 상단 안전 영역) — sticky `top` 과 같은 값. */
function stickyTop(row: HTMLElement | null): number {
  const value = row ? Number.parseFloat(getComputedStyle(row).top) : 0;
  return Number.isFinite(value) ? value : 0;
}

/**
 * 앱 임베드 내 프로필의 제자리 탭 줄(#2076). 프로필 머리 바로 아래에 두고 스크롤하면 위에 붙는다.
 * 탭은 같은 임베드의 `/embed/athlete/{uid}[/{tab}]` 로 가며, 선수 프로필 표면이 머리·탭 줄을 둔 채 아래 내용만 바꾼다.
 *
 * 탭을 바꿀 때 탭 줄이 보이게 둔다 — 머리를 지나 내려가 있었으면(탭 줄이 위에 붙은 상태) 탭 줄이 맨 위에 오게 옮기고,
 * 머리가 보이던 중이면 그대로 둔다. 탭마다 마지막으로 보던 위치를 기억해, 붙은 상태로 돌아오면 그 위치로 되돌린다.
 */
export default function OwnProfileTabRow({ userId, active }: { userId: string; active: OwnProfileTab }) {
  const { t } = useTranslation("athlete");
  const marker = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const lastScrollY = useRef(typeof window === "undefined" ? 0 : window.scrollY);
  const saved = useRef(new Map<OwnProfileTab, number>());
  const previous = useRef(active);

  useEffect(() => {
    const record = () => { lastScrollY.current = window.scrollY; };
    window.addEventListener("scroll", record, { passive: true });
    return () => window.removeEventListener("scroll", record);
  }, []);

  useLayoutEffect(() => {
    if (previous.current === active) return;
    const from = previous.current;
    previous.current = active;
    const anchor = marker.current;
    if (!anchor) return;
    // 내용이 바뀌며 문서가 줄어 위치가 잘리기 전, 마지막으로 보던 위치를 기준으로 판단한다.
    const before = lastScrollY.current;
    saved.current.set(from, before);
    // 탭 줄이 위에 붙기 시작하는 문서 위치 — 표식(머리와 탭 줄 사이 간격)의 아래 끝이 탭 줄의 제자리 위쪽이다.
    const stickAt = Math.max(0, Math.round(anchor.getBoundingClientRect().bottom + window.scrollY - stickyTop(row.current)));
    if (before <= stickAt) return;
    const remembered = saved.current.get(active);
    const target = remembered !== undefined && remembered > stickAt ? remembered : stickAt;
    window.scrollTo(0, target);
    lastScrollY.current = target;
    // 지연 로드되는 내용이 한 프레임 늦게 커지면 첫 이동이 잘린다 — 한 번 더 맞춘다.
    const frame = window.requestAnimationFrame(() => {
      if (previous.current === active && window.scrollY !== target) window.scrollTo(0, target);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  const base = `/embed/athlete/${encodeURIComponent(userId)}`;
  return <>
    <div ref={marker} aria-hidden="true" className="athlete-own-tabs__marker" />
    <div ref={row} data-testid="P0-3" className="athlete-own-tabs" data-active-tab={active}>
      <RouteTabNav tabs={[
        { to: base, label: t("self.overview"), end: true },
        ...OWN_PROFILE_TABS.map(target => ({ to: `${base}/${target}`, label: t(`self.${target}`), specId: "P0-3-1" })),
      ]} />
    </div>
  </>;
}
