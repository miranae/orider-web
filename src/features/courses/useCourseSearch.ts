import { useEffect, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { SEARCH_PAGE_SIZE, usePagedSearch } from "../../hooks/usePagedSearch";
import { matchesCourseSearch, tokenizeCourseSearch } from "./courseCatalog";
import { searchVisibleCoursesPage } from "./useCourseCatalog";

const SEARCH_DEBOUNCE_MS = 300;

/** 코스 선택 목록이 쓰는 필드. 불러온 코스와 서버 검색 결과가 함께 만족한다. */
export interface CourseOption {
  id: string;
  name: string;
  distance: number;
  elevationGain: number;
  regions?: string[];
  climbs?: Array<{ gain: number; dist: number; cat: number }>;
}

/**
 * 코스 선택 검색 — 불러온 코스의 부분 일치에 서버 검색을 합친다.
 * 서버는 공개 코스의 이름 단어 앞부분만 찾으므로, 내 비공개 코스·단어 중간·지역명은 불러온 코스 안에서만 찾는다.
 */
export function useCourseSearch(text: string, searchLoaded: (text: string) => CourseOption[]) {
  const services = useFirebaseServices();
  const { user } = useAuth();
  const query = text.trim();
  const tokens = tokenizeCourseSearch(query);
  const active = tokens.length > 0;
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);
  const server = usePagedSearch(
    active && tokenizeCourseSearch(settled).length > 0 ? JSON.stringify([settled, user?.uid ?? null]) : null,
    (cursor: string | null) => searchVisibleCoursesPage(services, settled, SEARCH_PAGE_SIZE, undefined, undefined, undefined, cursor),
  );
  const found = new Map(searchLoaded(text).map((course) => [course.id, course]));
  if (active) for (const course of server.items) {
    if (!found.has(course.id) && matchesCourseSearch(course, tokens)) found.set(course.id, course);
  }
  const current = active && settled === query;
  return {
    active,
    results: [...found.values()],
    searching: active && (!current || server.loading),
    failed: current && !server.loading && !!server.error,
    hasMore: current && server.hasMore,
    loadingMore: server.loadingMore,
    loadMore: server.loadMore,
    retry: server.retry,
  };
}
