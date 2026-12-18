import type { CourseData } from "./courseSnapshot";
import { courseTagLabel, uniqueCourseTags } from "./courseTags";

export type SortMode = "latest" | "popular";
export type SurfaceFilter = "" | "paved" | "gravel" | "mixed";

export interface CourseCatalogFilters {
  searchQuery: string;
  sortMode: SortMode;
  surfaceFilter: SurfaceFilter;
  difficultyFilter: number | null;
  distanceMinKm: number | null;
  distanceMaxKm: number | null;
  elevationMinM: number | null;
  elevationMaxM: number | null;
  regionFilter: string;
  myLoc: { lat: number; lng: number } | null;
  radiusKm: number | null;
}

/** 두 좌표 간 거리(km) — Haversine. 위치+반경 필터용. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function tokenizeCourseSearch(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(Boolean);
}

export const COURSE_SEARCH_METADATA_FIELDS = [
  "regions", "tags", "autoTags", "segmentNames", "distanceBand", "elevationBand", "difficultyBand",
] as const;

export function matchesCourseSearch(course: CourseData, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const text = [
    course.name,
    ...COURSE_SEARCH_METADATA_FIELDS.flatMap((field) => course[field]),
    ...uniqueCourseTags(course).map(courseTagLabel),
  ].filter(Boolean).join(" ").toLowerCase();
  return tokens.every((token) => text.includes(token));
}

/**
 * 체감난도 거르기에 쓰는 난도 — 사용자가 고른 `difficulty` 가 있으면 그 값, 없으면 서버 계산 난도(#2246).
 * `difficulty` 는 만들 때 고르지 않아도 되는 칸이라 대부분 비어 있어, 그것만 비교하면 결과가 0개가 된다.
 */
export function courseFilterDifficulty(course: Pick<CourseData, "difficulty" | "computedDifficulty">): number | null {
  return course.difficulty ?? course.computedDifficulty ?? null;
}

export function filterAndSortCourses(courses: CourseData[], filters: CourseCatalogFilters): CourseData[] {
  let filtered = courses;
  const queryTokens = tokenizeCourseSearch(filters.searchQuery);

  if (queryTokens.length > 0) {
    filtered = filtered.filter((course) => matchesCourseSearch(course, queryTokens));
  }

  if (filters.surfaceFilter) {
    filtered = filtered.filter((course) => course.surface === filters.surfaceFilter);
  }

  if (filters.difficultyFilter != null) {
    filtered = filtered.filter((course) => courseFilterDifficulty(course) === filters.difficultyFilter);
  }

  if (filters.distanceMinKm != null) {
    filtered = filtered.filter((course) => course.distance / 1000 >= filters.distanceMinKm!);
  }

  if (filters.distanceMaxKm != null) {
    filtered = filtered.filter((course) => course.distance / 1000 <= filters.distanceMaxKm!);
  }

  if (filters.elevationMinM != null) {
    filtered = filtered.filter((course) => course.elevationGain >= filters.elevationMinM!);
  }

  if (filters.elevationMaxM != null) {
    filtered = filtered.filter((course) => course.elevationGain <= filters.elevationMaxM!);
  }

  if (filters.regionFilter) {
    filtered = filtered.filter((course) => course.regions.includes(filters.regionFilter));
  }

  if (filters.myLoc && filters.radiusKm != null) {
    filtered = filtered.filter((course) =>
      course.startLat !== 0 &&
      course.startLon !== 0 &&
      distanceKm(filters.myLoc!.lat, filters.myLoc!.lng, course.startLat, course.startLon) <= filters.radiusKm!,
    );
  }

  const sorted = [...filtered];
  if (filters.sortMode === "popular") {
    sorted.sort((a, b) => b.likeCount - a.likeCount);
  } else {
    sorted.sort((a, b) => b.createdAt - a.createdAt);
  }
  return sorted;
}
