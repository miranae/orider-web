import { embeddedCoachDestination, embeddedCoachPage } from "../embedded/coachNavigation";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, matchPath, useParams, useLocation, type NavLinkProps } from "react-router-dom";
import { SUPPORTED_LANGS } from "../i18n/detector";
import { ToggleButton, ToggleControls } from "../theme/components";
import "./TabNav.css";

const langSet = new Set<string>([...SUPPORTED_LANGS]);
const tabFocusClass = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lime)]";

/** RouteTab `to` 에 현재 로케일 prefix(`/ko` 등) 부여. 절대 URL·이미 prefix 된 경로는 이중화 없이 그대로. */
function localizeTo(to: string, lang: string | undefined): string {
  if (/^[a-z]+:\/\//i.test(to) || to.startsWith("//") || to.startsWith("mailto:") || to.startsWith("tel:")) return to;
  const norm = to.startsWith("/") ? to : "/" + to;
  const firstSeg = norm.split("/")[1];
  if (firstSeg !== undefined && langSet.has(firstSeg)) return norm; // 이미 lang prefix 있음 → /ko/ko 방지
  return `/${lang ?? "ko"}${norm}`;
}

interface TabNavProps {
  tabs: { id: string; label: string; count?: number; specId?: string; disabled?: boolean; title?: string }[];
  activeTab: string;
  onChange: (id: string) => void;
  /** `segmented` — 상위 하위탭(밑줄) 아래 2단계 탭. HIG 세그먼트 컨트롤 모양으로 단계를 구분한다. */
  appearance?: "underline" | "segmented";
  /** 탭 줄 이름(화면 읽기). 둘레에 이름 붙은 nav 가 없을 때 준다. */
  "aria-label"?: string;
}

export default function TabNav({ tabs, activeTab, onChange, appearance = "underline", "aria-label": ariaLabel }: TabNavProps) {
  if (appearance === "segmented") {
    // 탭 패턴 — 선택된 탭만 Tab 순서에 두고 화살표·Home·End 로 이동
    const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
      const current = tabs.findIndex((tab) => tab.id === activeTab);
      const last = tabs.length - 1;
      const next = event.key === "ArrowRight" ? (current >= last ? 0 : current + 1)
        : event.key === "ArrowLeft" ? (current <= 0 ? last : current - 1)
        : event.key === "Home" ? 0
        : event.key === "End" ? last
        : -1;
      const target = tabs[next];
      if (!target) return;
      event.preventDefault();
      onChange(target.id);
      event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    };
    return (
      <ToggleControls variant="axis" role="tablist" aria-label={ariaLabel} className="tab-nav--segmented" onKeyDown={moveFocus}>
        {tabs.map((tab) => (
          <ToggleButton key={tab.id} data-testid={tab.specId} role="tab" tabIndex={activeTab === tab.id ? 0 : -1} selected={activeTab === tab.id} onClick={() => onChange(tab.id)}>
            {tab.label}{tab.count != null && ` (${tab.count})`}
          </ToggleButton>
        ))}
      </ToggleControls>
    );
  }
  return (
    <div className="flex border-b overflow-x-auto" role="tablist" aria-label={ariaLabel} style={{ borderColor: "var(--line-soft)" }}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          data-testid={tab.specId}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.id}
          aria-disabled={tab.disabled || undefined}
          title={tab.title}
          onClick={() => { if (!tab.disabled) onChange(tab.id); }}
          className={`flex-shrink-0 whitespace-nowrap min-h-[44px] flex items-center rounded-t-[var(--r-sm)] px-2.5 py-2.5 text-[length:var(--fs-sm)] font-medium border-b-[3px] transition-colors ${tabFocusClass} ${
            activeTab === tab.id
              ? ""
              : tab.disabled ? "border-transparent cursor-default" : "border-transparent hover:border-[var(--line)]"
          }`}
          style={activeTab === tab.id ? { borderColor: "var(--lime)", color: "var(--lime)" } : tab.disabled ? { color: "var(--ink-4)", opacity: 0.45 } : { color: "var(--ink-2)" }}
        >
          {tab.label}
          {tab.count != null && (
            <span className="ml-1.5 text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>({tab.count})</span>
          )}
        </button>
      ))}
    </div>
  );
}

interface RouteTab {
  to: string;
  /** 같은 탐색 탭에 속하는 하위 경로. 링크 목적지는 to를 유지한다. */
  activePaths?: string[];
  label: string;
  end?: boolean;
  specId?: string;
}

interface RouteTabNavProps {
  revealActive?: boolean;
  replace?: boolean;
  tabs: RouteTab[];
  state?: NavLinkProps["state"];
}

export function RouteTabNav({ tabs, state, revealActive = true, replace }: RouteTabNavProps) {
  const { lang } = useParams();
  const { pathname, search } = useLocation();
  const embeddedPage = embeddedCoachPage(new URLSearchParams(search).get("page")) ?? (pathname.endsWith("/plan") ? "plan" : "condition");
  const { t } = useTranslation("common");
  const scrollerRef = useRef<HTMLDivElement>(null);
  const cancelRevealRef = useRef(() => {});
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollForward, setCanScrollForward] = useState(false);

  const tabGeometryKey = tabs.map(tab => `${tab.to}:${tab.label}:${tab.activePaths?.join(",") ?? ""}`).join("|");
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let autoRevealAllowed = revealActive;
    let frame = 0;
    let settledFrame = 0;
    const measure = (reveal: boolean) => {
      const active = scroller.querySelector<HTMLElement>('[aria-current="page"]');
      if (reveal && active) {
        const box = scroller.getBoundingClientRect();
        const item = active.getBoundingClientRect();
        if (item.left < box.left || item.right > box.right) {
          scroller.scrollLeft = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth,
            scroller.scrollLeft + item.left - box.left - (box.width - item.width) / 2));
        }
      }
      setCanScrollBack(scroller.scrollLeft > 1);
      setCanScrollForward(scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settledFrame);
      measure(false);
      frame = requestAnimationFrame(() => {
        measure(autoRevealAllowed);
        // Repeat after layout settles; reserved arrow slots keep the viewport width stable.
        settledFrame = requestAnimationFrame(() => measure(autoRevealAllowed));
      });
    };
    const manualScroll = () => { autoRevealAllowed = false; };
    cancelRevealRef.current = manualScroll;
    const resize = () => { autoRevealAllowed = revealActive; schedule(); };
    const scroll = () => measure(false);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(scroller);
    scroller.querySelectorAll("a").forEach(tab => observer?.observe(tab));
    scroller.addEventListener("scroll", scroll);
    scroller.addEventListener("pointerdown", manualScroll);
    scroller.addEventListener("touchstart", manualScroll, { passive: true });
    scroller.addEventListener("wheel", manualScroll, { passive: true });
    window.addEventListener("resize", resize);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settledFrame);
      observer?.disconnect();
      scroller.removeEventListener("scroll", scroll);
      scroller.removeEventListener("pointerdown", manualScroll);
      scroller.removeEventListener("touchstart", manualScroll);
      scroller.removeEventListener("wheel", manualScroll);
      window.removeEventListener("resize", resize);
    };
  }, [pathname, revealActive, tabGeometryKey]);

  return (
    <div className="route-tab-nav" style={{ borderColor: "var(--line-soft)" }}>
      <button type="button" className="route-tab-nav__more ds-tap-target" disabled={!canScrollBack} style={{ visibility: canScrollBack ? "visible" : "hidden" }} aria-label={t("button.previousTabs")} onClick={() => {
        const scroller = scrollerRef.current;
        if (scroller) { cancelRevealRef.current(); scroller.scrollLeft -= scroller.clientWidth * 0.7; }
      }}>‹</button>
      <div ref={scrollerRef} className="route-tab-nav__scroller flex overflow-x-auto">
      {tabs.map((tab) => {
        const embeddedTo = embeddedCoachDestination(pathname, localizeTo(tab.to, lang));
        const aliasActive = tab.activePaths?.some(path => matchPath({ path: localizeTo(path, lang), end: false }, pathname)) ?? false;
        const className = (active: boolean) => `flex-shrink-0 whitespace-nowrap min-h-[44px] flex items-center rounded-t-[var(--r-sm)] px-2.5 py-2.5 text-[length:var(--fs-sm)] font-medium border-b-[3px] transition-colors ${tabFocusClass} ${active ? "" : "border-transparent hover:border-[var(--line)]"}`;
        const style = (active: boolean) => active ? { borderColor: "var(--lime)", color: "var(--lime)" } : { color: "var(--ink-2)" };
        if (embeddedTo) {
          const active = new URL(embeddedTo, "https://embedded.invalid").searchParams.get("page") === embeddedPage;
          return <Link key={tab.to} data-testid={tab.specId} to={embeddedTo} replace state={state} aria-current={active ? "page" : undefined} className={className(active)} style={style(active)}>{tab.label}</Link>;
        }
        // NavLink는 자체 목적지 일치 여부로 aria-current를 결정하므로 별칭은 실제 Link로 표현한다.
        return aliasActive ? (
          <Link key={tab.to} data-testid={tab.specId} to={localizeTo(tab.to, lang)} replace={replace} state={state} aria-current="page" className={className(true)} style={style(true)}>{tab.label}</Link>
        ) : (
          <NavLink key={tab.to} data-testid={tab.specId} to={localizeTo(tab.to, lang)} end={tab.end} replace={replace} state={state} className={({ isActive }) => className(isActive)} style={({ isActive }) => style(isActive)}>{tab.label}</NavLink>
        );
      })}
      </div>
      <button type="button" className="route-tab-nav__more ds-tap-target" disabled={!canScrollForward} style={{ visibility: canScrollForward ? "visible" : "hidden" }} aria-label={t("button.nextTabs")} onClick={() => {
        const scroller = scrollerRef.current;
        if (scroller) { cancelRevealRef.current(); scroller.scrollLeft += scroller.clientWidth * 0.7; }
      }}>›</button>
    </div>
  );
}
