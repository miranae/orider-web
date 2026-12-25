import { useEffect, useMemo, useRef, useState } from "react";
import { collection, query, where, getDocs, orderBy, limit, startAfter, type QueryDocumentSnapshot, type DocumentData, type Firestore } from "firebase/firestore";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useAuth } from "../contexts/AuthContext";
import { logClientError } from "../services/errorLogger";
import { isVisibleCourseDocData } from "../features/courses/courseVisibility";
import { replaceCourseSnapshotDocs, type LatLngTuple } from "../features/courses/courseSnapshot";
import { indexedCourseQueries } from "../features/courses/catalogQueryMode";
import { SEARCH_PAGE_SIZE, usePagedSearch } from "./usePagedSearch";
import type { Course } from "@shared/types";

let cacheVersion = 0;
/** 코스 검색에서 내 코스를 끝까지 읽을 때의 상한. */
const MY_COURSE_SEARCH_LIMIT = 200;
export interface UseCoursesOptions { enabled?: boolean }
type Cursor = Array<{ last: QueryDocumentSnapshot<DocumentData> | null; exhausted: boolean }>;

/** ownerId 가 있으면 그 사람의 코스(비공개 포함), 없으면 인기순 목록의 한 페이지. */
function getCoursePage(firestore: Firestore, indexed: boolean, ownerId: string | null, last?: QueryDocumentSnapshot<DocumentData> | null) {
  return getDocs(query(collection(firestore, "courses"),
    where("deletedAt", "==", null),
    ...(indexed ? [where("hidden", "==", false)] : []),
    ...(ownerId ? [where("creatorId", "==", ownerId), orderBy("createdAt", "desc")] : [orderBy("likeCount", "desc")]),
    ...(last ? [startAfter(last)] : []), limit(SEARCH_PAGE_SIZE),
  ));
}

function matchesNameOrRegion(course: Course, text: string) {
  const tokens = text.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(Boolean);
  return tokens.every(token => `${course.name} ${course.regions?.join(" ") ?? ""}`.toLowerCase().includes(token));
}

export function useCourses(options: UseCoursesOptions = {}) {
  const services = useFirebaseServices();
  const { firestore } = services;
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const page = usePagedSearch(options.enabled === false ? null : JSON.stringify([uid, cacheVersion]), async (cursor: Cursor | null) => {
    const sources = uid ? ["mine", "public"] : ["public"];
    const items = new Map<string, Course>();
    const indexed = await indexedCourseQueries(firestore, services);
    const pages = await Promise.all(sources.map(async (source, index) => {
      const previous = cursor?.[index];
      if (previous?.exhausted) return { previous, docs: [] };
      const snap = await getCoursePage(firestore, indexed, source === "mine" ? uid : null, previous?.last);
      return { previous, docs: snap.docs };
    }));
    const cursors: Cursor = pages.map(({ previous, docs }) => {
      for (const doc of docs) {
        if (isVisibleCourseDocData(doc.data())) items.set(doc.id, { id: doc.id, ...doc.data() } as Course);
      }
      return previous?.exhausted ? previous : { last: docs[docs.length - 1] ?? previous?.last ?? null, exhausted: docs.length < SEARCH_PAGE_SIZE };
    });
    return { items: [...items.values()], cursor: cursors, hasMore: cursors.some(source => !source.exhausted) };
  });
  const search = (text: string) => page.items.filter(course => matchesNameOrRegion(course, text));
  return { ...page, error: !!page.error, courses: page.items, search };
}

/** 내 코스를 상한까지 이어서 읽는다. 껐다 켜면 처음부터 다시 읽는다. */
function useMyCoursePages(enabled: boolean, maxCount: number) {
  const services = useFirebaseServices();
  const { firestore } = services;
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const page = usePagedSearch(enabled && uid ? JSON.stringify([uid, cacheVersion]) : null, async (cursor: QueryDocumentSnapshot<DocumentData> | null) => {
    const snap = await getCoursePage(firestore, await indexedCourseQueries(firestore, services), uid, cursor).catch((error: unknown) => {
      logClientError("useMyCourseSearch.page", error, {});
      throw error;
    });
    return {
      items: snap.docs.filter(doc => isVisibleCourseDocData(doc.data())).map(doc => ({ id: doc.id, ...doc.data() } as Course)),
      cursor: snap.docs[snap.docs.length - 1] ?? null,
      hasMore: snap.docs.length === SEARCH_PAGE_SIZE,
    };
  });
  const more = page.hasMore && !page.error && page.items.length < maxCount;
  const { loading, loadingMore, loadMore } = page;
  useEffect(() => {
    if (more && !loading && !loadingMore) void loadMore();
  });
  return {
    loading: loading || more,
    error: !!page.error,
    retry: page.retry,
    courses: page.items,
  };
}

/**
 * 내 코스(비공개 포함) 전체에서 찾는다. 서버 검색은 공개 코스만 돌려주므로 내 코스는 직접 읽는다.
 * 처음 검색할 때부터 상한까지 이어서 읽고, 검색어가 바뀌어도 다시 읽지 않는다.
 */
export function useMyCourseSearch(active: boolean) {
  const [wanted, setWanted] = useState(active);
  if (active && !wanted) setWanted(true);
  const result = useMyCoursePages(wanted, MY_COURSE_SEARCH_LIMIT);
  return {
    ...result,
    search: (text: string) => result.courses.filter(course => matchesNameOrRegion(course, text)),
  };
}

/**
 * '내 코스' 목록 — 비공개 코스까지 직접 읽는다(공개 목록 서버는 비공개를 거른다).
 * 거르기·정렬·검색을 화면이 하므로 끝까지 읽는다. 켤 때마다 다시 읽는다.
 */
export function useMyCourseCatalog(active: boolean) {
  const { loading, error, retry, courses } = useMyCoursePages(active, Number.POSITIVE_INFINITY);
  const polylineCache = useRef<Map<string, LatLngTuple[]>>(new Map());
  const polylineValueCache = useRef<Map<string, string>>(new Map());
  const catalog = useMemo(() => replaceCourseSnapshotDocs(
    active ? courses.map(course => ({ id: course.id, data: { ...course } })) : [],
    polylineCache.current, polylineValueCache.current,
  ), [active, courses]);
  return { courses: catalog, loading: active && loading, error: active && error, retry, polylineCache };
}

export function invalidateCoursesCache() { cacheVersion += 1; }
