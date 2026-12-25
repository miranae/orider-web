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
 * 머리가 보이던 중이면 그대로 둔다. 탭 전환 스크롤은 이 컴포넌트만 맡는다(표면 스크롤 보존 키는 탭·종목을 구분하지 않는다).
 *
 * 붙은 상태로 돌아올 때 위치를 되돌리는 것은 「프로필」 탭뿐이다 — 프로필 내용은 숨긴 채 상태를 두어 높이가 그대로라
 * 정확히 돌아간다. 다른 탭은 다시 마운트되며 처음엔 짧아 기억한 위치가 잘리고, 내용 위쪽이 탭 줄 밑에 가려질 수 있어
 * 항상 탭 줄 바로 아래(내용 시작)에 맞춘다.
 */
export default function OwnProfileTabRow({ userId, active }: { userId: string; active: OwnProfileTab }) {
  const { t } = useTranslation("athlete");
  const marker = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const lastScrollY = useRef(typeof window === "undefined" ? 0 : window.scrollY);
  // 붙은 상태에서 「프로필」을 떠날 때의 위치.
  const savedProfile = useRef<number | null>(null);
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
    if (from === "profile") savedProfile.current = before;
    // 탭 줄이 위에 붙기 시작하는 문서 위치 — 표식(머리와 탭 줄 사이 간격)의 아래 끝이 탭 줄의 제자리 위쪽이다.
    const stickAt = Math.max(0, Math.round(anchor.getBoundingClientRect().bottom + window.scrollY - stickyTop(row.current)));
    if (before <= stickAt) return;
    const remembered = active === "profile" ? savedProfile.current : null;
    const target = remembered !== null && remembered > stickAt ? remembered : stickAt;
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
      {/* 탭은 같은 화면의 옆 이동이라 이력을 쌓지 않는다 — 쌓으면 앱이 깊이를 보고 왼쪽 위 ✕ 를 「뒤로」로 바꾼다. */}
      <RouteTabNav replace tabs={[
        { to: base, label: t("self.overview"), end: true },
        ...OWN_PROFILE_TABS.map(target => ({ to: `${base}/${target}`, label: t(`self.${target}`), specId: "P0-3-1" })),
      ]} />
    </div>
  </>;
}
