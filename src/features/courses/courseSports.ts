/**
 * 코스 종목 태그 (#2230, 기획 miranae/orider-doc#74 v1.3, 서버 miranae/orider-g1-web#4465).
 *
 * 코스는 종목 공용(확정 45)이다. `sports` 칸은 한 종목에만 맞는 코스를 표시할 때만 쓴다.
 * 칸이 없으면(`null`) "러닝·자전거 둘 다"로 읽는다 — 서버도 둘 다 고르면 칸을 지운다.
 */
import type { Discipline } from "../../utils/disciplineFilter";

export const COURSE_SPORTS = ["run", "bike"] as const;
export type CourseSport = (typeof COURSE_SPORTS)[number];

/** 만들기·수정 화면의 선택지. "둘 다"는 저장할 때 칸 없음(`null`)이다. */
export type CourseSportChoice = "both" | CourseSport;
export const COURSE_SPORT_CHOICES: readonly CourseSportChoice[] = ["both", "run", "bike"];

/** 문서 값 → 화면 값. 허용 값만 남기고, 남는 게 없거나 모든 종목이면 `null`(= 둘 다) — 서버 정규화와 같다. */
export function courseSportsFromData(value: unknown): CourseSport[] | null {
  if (!Array.isArray(value)) return null;
  const picked = COURSE_SPORTS.filter((sport) => value.includes(sport));
  return picked.length > 0 && picked.length < COURSE_SPORTS.length ? picked : null;
}

export function courseSportChoice(sports: readonly CourseSport[] | null): CourseSportChoice {
  return sports && sports.length === 1 ? sports[0]! : "both";
}

/** 선택 → 서버로 보낼 값. "둘 다"는 `null`(만들기는 칸 없음, 수정은 칸 지움). */
export function courseSportsForChoice(choice: CourseSportChoice): CourseSport[] | null {
  return choice === "both" ? null : [choice];
}

/** 목록 조건 칸의 "종목" 거르기. "전체"는 아무것도 빼지 않는다. */
export type CourseSportFilter = "all" | CourseSport;
export const COURSE_SPORT_FILTERS: readonly CourseSportFilter[] = ["all", "run", "bike"];

/**
 * 처음 선택 = 보는 사람의 종목 — 러너는 "러닝", 라이더는 "자전거"로 시작해 다른 종목 전용 코스를 기본으로 숨긴다.
 * 철인3종·수영, 그리고 종목을 모르는 방문자(`null`)는 "전체"로 시작한다(기획 §2.4, P9).
 */
export function defaultCourseSportFilter(viewer: Discipline | null): CourseSportFilter {
  return viewer === "run" || viewer === "bike" ? viewer : "all";
}

/** 고른 종목에서 뺄 코스인가 — "러닝"이면 "자전거만", "자전거"면 "러닝만"을 뺀다. 둘 다(칸 없음)는 늘 남는다. */
export function isOtherSportCourse(sports: readonly CourseSport[] | null, filter: CourseSportFilter): boolean {
  if (filter === "all" || !sports || sports.length !== 1) return false;
  return sports[0] !== filter;
}

/**
 * 고른 종목으로 거르고, 뺀 수를 함께 돌려준다. 다른 거르기(검색·노면·거리·지역·내 주변)를 다 건 뒤에 부른다 —
 * "N개 숨김"이 지금 조건에서 보였을 코스 수가 되게.
 */
export function applyCourseSportFilter<T extends { sports: CourseSport[] | null }>(
  courses: T[],
  filter: CourseSportFilter,
): { courses: T[]; hiddenCount: number } {
  if (filter === "all") return { courses, hiddenCount: 0 };
  const visible = courses.filter((course) => !isOtherSportCourse(course.sports, filter));
  return { courses: visible, hiddenCount: courses.length - visible.length };
}

/** 거리·고도 칸 범위를 정할 종목 — 종목을 고르면 그 종목, "전체"면 보는 사람의 종목. */
export function courseFilterScaleSport(filter: CourseSportFilter, viewer: Discipline): Discipline {
  return filter === "all" ? viewer : filter;
}
