import { useCallback, useEffect, useRef, useState } from "react";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { tokenizeCourseSearch, type SortMode } from "./courseCatalog";
import {
  applyCourseDocChanges,
  replaceCourseSnapshotDocs,
  type CourseData,
  type LatLngTuple,
} from "./courseSnapshot";
import { isVisibleCourseDocData } from "./courseVisibility";
import { listPublicCourses, type PublicCourseServices } from "../../services/publicCourses";

import { SEARCH_PAGE_SIZE } from "../../hooks/usePagedSearch";

const PAGE_SIZE = SEARCH_PAGE_SIZE;
const SEARCH_LIMIT = SEARCH_PAGE_SIZE;

export function useCourseCatalog(sortMode: SortMode = "latest", creatorId?: string, pageSize = PAGE_SIZE, enabled = true) {
  const [courses, setCourses] = useState<CourseData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [hasMore, setHasMore] = useState(true);
  const cursorRef = useRef<string | null>(null);
  const loadingMoreRef = useRef(false);
  const hasMoreRef = useRef(true);
  const requestIdRef = useRef(0);
  const polylineCache = useRef<Map<string, LatLngTuple[]>>(new Map());
  const polylineValueCache = useRef<Map<string, string>>(new Map());

  // 임베드는 별도 Firebase app 을 쓴다 — 싱글턴 대신 주입된 인스턴스(#847).
  const { auth, functions, ensureAppCheckReady } = useFirebaseServices();
  const fetchPage = useCallback(async (reset: boolean) => {
    if (!enabled) return;
    if (reset) {
      setLoading(true);
      setLoadingMore(false);
      setError(null);
      setHasMore(true);
      loadingMoreRef.current = true;
      hasMoreRef.current = true;
      cursorRef.current = null;
    } else {
      if (loadingMoreRef.current || !hasMoreRef.current) return;
      setLoadingMore(true);
      loadingMoreRef.current = true;
    }

    const requestId = ++requestIdRef.current;

    try {
      const pageLimit = Math.min(pageSize, SEARCH_PAGE_SIZE);
      // 목록에 필요한 필드만 받는다(#3235) — 전체 문서는 trackPoints 때문에 페이지당 수십 MB 다.
      const page = await listPublicCourses({ auth, functions, ensureAppCheckReady }, {
        mode: sortMode,
        limit: pageLimit,
        creatorId,
        cursor: reset ? null : cursorRef.current,
      });
      if (requestId !== requestIdRef.current) return;
      const docs = page.rows.filter((item) => isVisibleCourseDocData(item.data));
      const nextCourses = reset
        ? replaceCourseSnapshotDocs(docs, polylineCache.current, polylineValueCache.current)
        : applyCourseDocChanges([], docs.map(doc => ({ ...doc, type: "added" })), polylineCache.current, polylineValueCache.current);
      cursorRef.current = page.nextCursor;
      const nextHasMore = page.nextCursor !== null;
      hasMoreRef.current = nextHasMore;
      setHasMore(nextHasMore);
      setCourses((prev) => reset ? nextCourses : [...new Map([...prev, ...nextCourses].map(course => [course.id, course])).values()]);
    } catch (err) {
      if (reset && requestId === requestIdRef.current) {
        setCourses([]);
        setError(err);
      }
      logClientError("CoursesPage.coursePageLoad", err, { sortMode, reset });
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
        loadingMoreRef.current = false;
      }
    }
  }, [auth, functions, ensureAppCheckReady, sortMode, creatorId, pageSize, enabled]);

  useEffect(() => {
    if (enabled) {
      const requestId = requestIdRef.current;
      // StrictMode can discard this setup before any request should be sent.
      queueMicrotask(() => { if (requestId === requestIdRef.current) void fetchPage(true); });
    } else {
      setLoading(false);
      setCourses([]);
    }
    return () => { requestIdRef.current += 1; };
  }, [fetchPage, enabled]);

  return {
    courses,
    loading,
    loadingMore,
    error,
    hasMore,
    loadMore: () => fetchPage(false),
    retry: () => fetchPage(true),
    polylineCache,
  };
}

export async function searchVisibleCoursesPage(
  services: PublicCourseServices,
  searchText: string,
  maxCount = SEARCH_LIMIT,
  polylineCache: Map<string, LatLngTuple[]> = new Map(),
  polylineValueCache: Map<string, string> = new Map(),
  creatorId?: string,
  cursor: string | null = null,
): Promise<{ items: CourseData[]; cursor: string | null; hasMore: boolean }> {
  const [keyword] = tokenizeCourseSearch(searchText);
  if (!keyword) return { items: [], cursor: null, hasMore: false };

  const pageLimit = Math.min(maxCount, SEARCH_PAGE_SIZE);
  const page = await listPublicCourses(services, {
    mode: "latest",
    limit: pageLimit,
    creatorId,
    keyword,
    cursor,
  });

  const docs = page.rows.filter((item) => isVisibleCourseDocData(item.data));

  const items = cursor === null
    ? replaceCourseSnapshotDocs(docs, polylineCache, polylineValueCache)
    : applyCourseDocChanges([], docs.map(doc => ({ ...doc, type: "added" })), polylineCache, polylineValueCache);
  return { items, cursor: page.nextCursor, hasMore: page.nextCursor !== null };
}
