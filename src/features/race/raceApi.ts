/**
 * 외부 대회 정보 (#2203, 서버 miranae/orider-g1-web#4467).
 *
 * 대회는 `races` 컬렉션에 따로 있고 탐색 > 이벤트 화면에서만 이벤트와 함께 보인다.
 * 상태는 서버가 응답 때 KST 오늘로 계산해 준다 — 화면에서 다시 계산하지 않는다(서버 계산 원칙).
 */
import { httpsCallable, type Functions } from "firebase/functions";

export type RaceSport = "run" | "bike";
export type RaceStatus = "ended" | "unknown" | "upcoming" | "open" | "closing_soon" | "closed";

export interface RaceDistance {
  label: string;
  distanceKm: number | null;
}

export interface RaceItem {
  id: string;
  name: string;
  sports: RaceSport[];
  startDate: string;
  endDate: string | null;
  regions: string[];
  venue: string | null;
  distances: RaceDistance[];
  registrationOpenDate: string | null;
  registrationCloseDate: string | null;
  registrationOpenTime: string | null;
  registrationCloseTime: string | null;
  /** https 공식 페이지. https 가 아니거나 모양이 틀리면 null — 링크를 그리지 않는다(#2228). */
  officialUrl: string | null;
  /** 운영자가 공식 페이지와 맞춰 본 시각(ms). 없으면 null — 줄을 숨긴다. */
  lastVerifiedAt: number | null;
  status: RaceStatus;
}

/** `getRace` 응답을 읽지 못했다 — "없는 대회"와 달리 기록하고 오류로 보인다(P12). */
export class RaceContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RaceContractError";
  }
}

/** 대회 구분의 상태 탭 — 종료된 대회는 목록에 오지 않는다. */
export const RACE_STATUS_TABS = ["ALL", "upcoming", "open", "closing_soon", "closed", "unknown"] as const;
export type RaceStatusTab = (typeof RACE_STATUS_TABS)[number];

const STATUSES: readonly RaceStatus[] = ["ended", "unknown", "upcoming", "open", "closing_soon", "closed"];
const SPORTS: readonly RaceSport[] = ["run", "bike"];

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * 공식 링크는 https 만 받는다. 서버도 https 만 저장하지만(validateRaceInput) 화면에서 한 번 더 막아
 * `javascript:`·`data:` 같은 주소가 href 로 그려지지 않게 한다.
 */
export function safeOfficialUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/** 응답 한 건을 방어적으로 읽는다 — 모양이 어긋난 칸은 버리고, 필수 칸이 없으면 건너뛴다. */
export function parseRaceItem(value: unknown): RaceItem | null {
  if (!value || typeof value !== "object") return null;
  const d = value as Record<string, unknown>;
  const id = str(d.id);
  const name = str(d.name);
  const startDate = str(d.startDate);
  const status = STATUSES.find((s) => s === d.status);
  if (!id || !name || !startDate || !status) return null;
  return {
    id,
    name,
    sports: Array.isArray(d.sports) ? SPORTS.filter((s) => (d.sports as unknown[]).includes(s)) : [],
    startDate,
    endDate: str(d.endDate),
    regions: Array.isArray(d.regions) ? d.regions.filter((r): r is string => typeof r === "string") : [],
    venue: str(d.venue),
    distances: Array.isArray(d.distances)
      ? d.distances.flatMap((e) => {
        if (!e || typeof e !== "object") return [];
        const { label, distanceKm } = e as Record<string, unknown>;
        return typeof label === "string" ? [{ label, distanceKm: typeof distanceKm === "number" ? distanceKm : null }] : [];
      })
      : [],
    registrationOpenDate: str(d.registrationOpenDate),
    registrationCloseDate: str(d.registrationCloseDate),
    registrationOpenTime: str(d.registrationOpenTime),
    registrationCloseTime: str(d.registrationCloseTime),
    officialUrl: safeOfficialUrl(d.officialUrl),
    lastVerifiedAt: typeof d.lastVerifiedAt === "number" && Number.isFinite(d.lastVerifiedAt) && d.lastVerifiedAt > 0
      ? d.lastVerifiedAt
      : null,
    status,
  };
}

export async function fetchRaces(functions: Functions): Promise<RaceItem[]> {
  const res = await httpsCallable<{ limit: number }, { items?: unknown[] }>(functions, "listRaces")({ limit: 200 });
  return (res.data.items ?? []).map(parseRaceItem).filter((item): item is RaceItem => item !== null && item.status !== "ended");
}

export async function fetchRace(functions: Functions, raceId: string): Promise<RaceItem | null> {
  const res = await httpsCallable<{ raceId: string }, { race?: unknown }>(functions, "getRace")({ raceId });
  const raw = res.data?.race;
  if (raw === undefined || raw === null) return null;
  const race = parseRaceItem(raw);
  if (!race) throw new RaceContractError("getRace 응답을 읽지 못했습니다");
  return race;
}

/** 대회 지역 표시용 첫 칸(시·도). 거르기는 시·도 기준이다. */
export function raceProvince(race: Pick<RaceItem, "regions">): string | null {
  return race.regions[0]?.trim() || null;
}

export function filterRaces(races: RaceItem[], status: RaceStatusTab, province: string): RaceItem[] {
  return races
    .filter((race) => status === "ALL" || race.status === status)
    .filter((race) => province === "ALL" || raceProvince(race) === province);
}

/** 서버가 다가오는 순으로 주지만, 화면에서도 대회일 순을 지킨다. */
export function sortRacesByDate(races: RaceItem[]): RaceItem[] {
  return [...races].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name));
}

/** 거리 표시 — 마라톤 거리는 소수 한 자리까지만(21.0975 → 21.1). */
export function formatRaceDistance(km: number): string {
  return Number.isInteger(km) ? String(km) : km.toFixed(1).replace(/\.0$/, "");
}

/** `YYYY-MM-DD`(KST) → 로캘 날짜. 시간대 밀림을 막으려고 UTC 정오로 만든다. */
export function formatRaceDate(date: string, locale: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", weekday: "short" }): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
}
