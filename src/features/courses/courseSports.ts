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

/**
 * 보는 사람에게 기본으로 숨길 코스인가 — 러너는 "자전거만", 라이더는 "러닝만"을 숨긴다.
 * 둘 다(칸 없음)는 누구에게나 보이고, 철인3종·수영은 아무것도 숨기지 않는다(기획 §2.4).
 */
export function isOtherSportCourse(sports: readonly CourseSport[] | null, viewer: Discipline): boolean {
  if (!sports || sports.length !== 1) return false;
  if (viewer === "run") return sports[0] === "bike";
  if (viewer === "bike") return sports[0] === "run";
  return false;
}

/**
 * 다른 종목 코스를 기본으로 빼고, 뺀 수를 함께 돌려준다. 다른 거르기(검색·노면·거리·지역·내 주변)를 다 건
 * 뒤에 부른다 — "N개 숨김"이 지금 조건에서 보였을 코스 수가 되게.
 */
export function applyViewerSport<T extends { sports: CourseSport[] | null }>(
  courses: T[],
  viewer: Discipline,
  showOtherSports: boolean,
): { courses: T[]; hiddenCount: number } {
  if (showOtherSports) return { courses, hiddenCount: 0 };
  const visible = courses.filter((course) => !isOtherSportCourse(course.sports, viewer));
  return { courses: visible, hiddenCount: courses.length - visible.length };
}

/** 보는 종목에서 숨길 수 있는 코스가 있는 종목인가(철인3종·수영은 아니다). */
export function viewerHidesOtherSports(viewer: Discipline): boolean {
  return viewer === "run" || viewer === "bike";
}
