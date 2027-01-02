import { Home, ChartLine, Map, Users, MessageSquare, Settings, type LucideIcon } from "lucide-react";

/** 메뉴 IA 단일 진실원: 데스크톱·모바일의 기본 허브와 설정 유틸리티. */
export type HubKey = "home" | "coach" | "club" | "explore" | "community" | "settings";

export interface HubSub {
  /** i18n 키 (common 네임스페이스) */
  labelKey: string;
  /** lang prefix 없는 경로 — 소비처에서 로컬라이즈 */
  to: string;
}

export interface Hub {
  key: HubKey;
  labelKey: string;
  icon: LucideIcon;
  /** 허브 진입 경로 */
  to: string;
  /** 허브 내 서브탭 (길이 ≤1 이면 서브탭바 미표시) */
  subs: HubSub[];
  /** 이 경로가 이 허브에 속하는지 (상세 경로 포함) */
  match: (path: string) => boolean;
}

export const HUBS: Hub[] = [
  {
    key: "home",
    labelKey: "nav.home",
    icon: Home,
    to: "/",
    subs: [],
    match: (p) => p === "/" || p.startsWith("/activity/"),
  },
  {
    key: "coach",
    labelKey: "nav.coach",
    icon: ChartLine,
    to: "/coach/condition",
    subs: [
      { labelKey: "nav.fitness", to: "/coach/condition" },
      { labelKey: "nav.planRecords", to: "/coach/plan" },
      { labelKey: "nav.goals", to: "/coach/goals" },
      { labelKey: "nav.analysis", to: "/coach/analysis" },
      { labelKey: "nav.chat", to: "/coach/chat" },
    ],
    match: (p) =>
      p.startsWith("/coach/") || p === "/athlete/me/activities" || p === "/goal-setup" || p === "/goal/climb",
  },
  {
    key: "club",
    labelKey: "nav.clubs",
    icon: Users,
    to: "/clubs",
    subs: [],
    match: (p) => p === "/clubs" || p.startsWith("/club/") || p.startsWith("/group/join/"),
  },
  {
    key: "explore",
    labelKey: "nav.explore",
    icon: Map,
    to: "/explore/courses",
    // 허브 진입은 코스다. 「실시간」은 로그인해야 보이고 타는 사람이 없을 때가 많다.
    subs: [
      { labelKey: "nav.live", to: "/explore/courses/live" },
      { labelKey: "nav.courses", to: "/explore/courses" },
      { labelKey: "nav.segments", to: "/explore/segments" },
      { labelKey: "nav.events", to: "/explore/events" },
      { labelKey: "nav.challenges", to: "/explore/challenges" },
      { labelKey: "nav.people", to: "/explore/athletes" },
      // 「기록 활용」은 탐색(어디를 탈지 찾기)이 아니라 내 기록 쪽이라 /records/studio 로 옮겼다(#3956).
    ],
    match: (p) =>
      p.startsWith("/explore/") || p.startsWith("/course/") || p === "/voice-room" ||
      p.startsWith("/segment/") || p.startsWith("/event/") || p.startsWith("/race/") || p.startsWith("/live/"),
  },
  {
    key: "community",
    labelKey: "nav.community",
    icon: MessageSquare,
    to: "/community/board",
    subs: [],
    match: (p) => p.startsWith("/community/board"),
  },
  {
    key: "settings",
    labelKey: "nav.settings",
    icon: Settings,
    to: "/athlete/me",
    // 하위탭 없음(#2516) — 프로필 화면에 자체 이동 탭이 있고, 계정은 프로필 편집(연필)에서 연다.
    subs: [],
    match: (p) =>
      p === "/settings" || p.startsWith("/settings/") ||
      p.startsWith("/athlete/") || p.startsWith("/friend/") || p === "/about" ||
      p === "/records/studio" || p.startsWith("/records/studio/"),
  },
];

/** 데스크톱·모바일 기본 내비게이션에 노출되는 정확히 5개 허브. */
export const PRIMARY_HUBS: Hub[] = HUBS.filter((hub) => hub.key !== "settings");

/** 경로 → 활성 허브 key (매칭 없으면 home 폴백). */
export function getActiveHub(path: string): HubKey {
  return HUBS.find((h) => h.match(path))?.key ?? "home";
}

/** 활성 허브 객체 (서브탭바 렌더용). */
export function getHub(key: HubKey): Hub {
  return HUBS.find((h) => h.key === key) ?? HUBS[0]!;
}

/** 정확히 서브탭 목적지에서만 서브탭바를 노출한다. */
export function isHubSubRoute(path: string): boolean {
  return path === "/athlete/me/activities" || path === "/coach/today" || HUBS.some((h) => h.subs.some((s) => s.to === path));
}

/** 상세는 진입 허브를 유지한다. 직접 진입은 활동/선수는 홈, 나머지는 탐색. */
export function isDetailRoute(path: string): boolean {
  const match = /^\/(activity|athlete|course|segment|event)\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (!match || /^(?:me|create|join|new|list)$/.test(match[2]!)) return false;
  const [, kind, , suffix] = match;
  if (suffix === undefined) return true;
  if (kind === "activity" || kind === "course") return suffix === "edit";
  return kind === "event" && /^(?:register|results|host(?:\/(?:edit|participants))?)$/.test(suffix);
}
/**
 * 내비게이션에 "지금 여기" 로 켤 허브. 어느 허브에도 속하지 않는 경로(계산기·약관·파트너십 등)는
 * null — getActiveHub 의 home 폴백은 허브 복귀 기억용이고, 화면에 홈을 켜면 홈에 있다고 잘못 알린다.
 */
export function resolveNavHighlight(path: string, state?: unknown): HubKey | null {
  if (isDetailRoute(path)) return resolveDetailHub(path, state);
  return HUBS.find((h) => h.match(path))?.key ?? null;
}

export function resolveDetailHub(path: string, state?: unknown): HubKey {
  if (!isDetailRoute(path)) return getActiveHub(path);
  const fromHub = state && typeof state === "object" ? (state as { fromHub?: unknown }).fromHub : undefined;
  if (typeof fromHub === "string" && PRIMARY_HUBS.some((hub) => hub.key === fromHub)) return fromHub as HubKey;
  return /^\/(?:activity|athlete)\//.test(path) ? "home" : "explore";
}
