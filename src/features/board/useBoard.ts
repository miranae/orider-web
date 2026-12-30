import { resolveProfilePhotoUrl } from "@shared/profileAvatar";
import { readBoardCount, clearBoardCountCache } from "./countCache";
import { clearBoardPageCursors, nearestBoardPageCursor, saveBoardPageCursor } from "./pageCursorCache";
import { SEARCH_PAGE_SIZE, usePagedSearch } from "../../hooks/usePagedSearch";
import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import {
  collection,
  query,
  where,
  orderBy,
  documentId,
  limit,
  startAfter,
  getDocs,
  getDoc,
  getCountFromServer,
  doc,
  updateDoc,
  setDoc,
  addDoc,
  type QueryConstraint,
  type DocumentSnapshot,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
// 임베드(앱 탐색 탭 게시판)는 별도 Firebase app 을 쓴다 — 싱글턴 대신 주입된 인스턴스(#847).
import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useAuth } from "../../contexts/AuthContext";
import type { BoardPost, BoardType } from "@shared/types";
import { logClientError } from "../../services/errorLogger";
import { useRevisitRemovedPosts } from "./useRevisitRemovedPosts";
import type { BoardReportPayload } from "./reportPayload";


/**
 * 전체 태그 목록 훅 (board_meta/tags 문서)
 */
export function useBoardMeta() {
  const { firestore } = useFirebaseServices();
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);

  useEffect(() => {
    getDoc(doc(firestore, "board_meta", "tags")).then(snap => {
      if (snap.exists()) setTags(snap.data().tags || []);
    }).catch((err) => { logClientError("board:meta", err); });
  }, [firestore]);

  return { tags };
}

const boardMutationListeners = new Set<() => void>();
let boardMutationRevision = 0;
const getBoardMutationRevision = () => boardMutationRevision;
const subscribeBoardMutations = (listener: () => void) => {
  boardMutationListeners.add(listener);
  return () => { boardMutationListeners.delete(listener); };
};
function notifyBoardMutation(services: FirebaseServices) {
  clearBoardPageCursors(services);
  clearBoardCountCache(services);
  boardMutationRevision += 1;
  for (const listener of boardMutationListeners) listener();
}
const useBoardMutationRevision = () => useSyncExternalStore(subscribeBoardMutations, getBoardMutationRevision, getBoardMutationRevision);

/**
 * 페이지 기반 게시글 목록 훅
 * keyword가 있으면 Cloud Function 검색, 없으면 Firestore 페이지 쿼리
 */
export function useBoardPosts(boardType: BoardType | 'all', pageSize = 20, tag?: string, keyword?: string, excludeTags: string[] = [], initialPage = 1, ownerOnly = false) {
  const { user } = useAuth();
  const services = useFirebaseServices();
  const { firestore, functions } = services;
  // 쿼리는 "로그인 여부"에만 의존(비로그인=공개글만). user 객체는 auth init 중 레퍼런스가
  // 여러 번 바뀌어 effect 를 중복 발사(count 쿼리 N회)시키므로, 안정적인 uid 문자열을 dep 로 쓴다.
  const uid = user?.uid ?? null;
  // 제외 태그는 호출부에서 매 렌더 새 배열로 오므로, 값 기준의 안정적인 키를 dep 로 쓴다.
  // 태그에 구분자가 들어갈 수 있으니(['a|b'] vs ['a','b']) JSON 으로 직렬화해 충돌을 막는다.
  const excludeKey = JSON.stringify([...excludeTags].sort());
  // 수집 글(AI)만 서버에서 미리 좁힐 수 있다 — 나머지 태그는 Firestore 가 못 거른다.
  const excludeAiSourced = excludeTags.includes('AI');
  const [posts, setPosts] = useState<BoardPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const mutationRevision = useBoardMutationRevision();

  const pagedSearch = !ownerOnly && (!!keyword?.trim() || boardType === "archive");
  type SearchCursor = { createdAt: number; id: string };
  const searchPages = usePagedSearch(pagedSearch ? JSON.stringify([boardType, keyword, tag, excludeKey, refreshKey, mutationRevision, uid]) : null,
    async (cursor: SearchCursor | null) => {
      const search = httpsCallable<Record<string, unknown>, { posts: BoardPost[]; hasMore: boolean; nextCursor: SearchCursor | null }>(functions, "searchBoardPosts");
      const { data } = await search({ keyword: keyword?.trim(), boardType, tag, publicOnly: true, excludeTags, pageOnly: true, limitCount: SEARCH_PAGE_SIZE, pageCursor: cursor });
      if (data.hasMore && !data.nextCursor) throw new Error("Search pagination is not available on this server");
      return { items: data.posts, hasMore: data.hasMore, cursor: data.nextCursor };
    });

  // 페이지별 마지막 문서 스냅샷 캐시
  const pageLastDocs = useRef<{ key: string; docs: Map<number, DocumentSnapshot> }>({ key: "", docs: new Map() });

  // Count reuse is scoped to the injected Firebase session and survives list remounts.
  const refresh = () => { clearBoardCountCache(services); clearBoardPageCursors(services); setRefreshKey((k) => k + 1); setPage(1); };

  // 필터 변경 시 1페이지로 리셋 (실제 값 변경만 감지, strict mode 안전)
  const filterKey = JSON.stringify([boardType, tag, keyword, excludeKey, refreshKey, mutationRevision, ownerOnly, uid]);
  const cursorScope = JSON.stringify([uid, ownerOnly, boardType, pageSize, tag ?? null, excludeKey]);
  const [loadedFilterKey, setLoadedFilterKey] = useState<string | null>(null);
  // URL이 필터와 페이지의 정본이다. 뒤로가기와 상세 화면 복귀도 같은 페이지를 읽는다.
  // effect 로 맞추면 새 필터를 옛 쪽 번호로 먼저 읽으므로(앞 문서 건너뛰기 조회까지) 렌더 중에 맞춘다.
  const pageScope = JSON.stringify([filterKey, initialPage]);
  const [pageState, setPageState] = useState({ scope: pageScope, page: initialPage });
  if (pageState.scope !== pageScope) setPageState({ scope: pageScope, page: initialPage });
  const page = pageState.scope === pageScope ? pageState.page : initialPage;
  const setPage = (next: number) => setPageState({ scope: pageScope, page: next });

  useEffect(() => {
    let cancelled = false;
    if (ownerOnly && !uid) { setPosts([]); setTotal(0); setTotalPages(1); setLoading(false); setLoadedFilterKey(filterKey); return; }

    if (pagedSearch) {
      return;

    } else {
      // Firestore 페이지 쿼리
      const baseConstraints: QueryConstraint[] = [];

      // 공개 게시글만 목록 조회 — 로그인 여부 무관 항상 isPrivate==false.
      // board_posts read 규칙은 공개 글 또는 작성자 본인 열람만 허용한다.
      // list 쿼리는 쿼리 제약만으로 전 doc 의 가독을 보장해야 한다. 로그인 사용자가 이
      // 필터 없이 쿼리하면 비공개 글 포함 가능성 때문에 permission-denied → 캐시 없는
      // 사용자(예: 신규 iPhone)는 커뮤니티가 통째로 안 뜬다(2026-06 실장애). 비공개 글
      // (본인 문의 등)은 별도 owner 쿼리 경로가 필요(후속).
      baseConstraints.push(ownerOnly ? where("userId", "==", uid) : where("isPrivate", "==", false));

      if (!ownerOnly && boardType !== 'all') {
        baseConstraints.push(where("boardType", "==", boardType));
      }
      if (!ownerOnly && tag) {
        baseConstraints.push(where("tags", "array-contains", tag));
      }
      if (!ownerOnly && excludeAiSourced) {
        // #AI 제외의 사전 축소 — 크롤러 수집 글은 sourceSite 와 AI 태그를 항상 함께 갖는다.
        // Firestore 에 array-not-contains 가 없어 태그로는 서버에서 못 거르므로, 이 조건으로
        // 좁힌 뒤 BoardPage 가 tags 기준으로 최종 판정한다(총개수·페이지네이션은 여기서 정확).
        baseConstraints.push(where("sourceSite", "==", null));
      }
      baseConstraints.push(where("deletedAt", "==", null));

      setLoading(true);
      setPosts([]);
      setError(null);

      const fetchPage = async () => {
        // 총 개수(페이지네이션 "N개" 라벨용)는 글 렌더에 불필요 → 비차단으로 발사한다.
        // 목록 쿼리가 count 왕복을 기다리지 않아 콘텐츠가 더 빨리 뜬다(전: count→목록 순차 2왕복).
        // count 실패는 라벨에만 영향이라 무시.
        const countKey = JSON.stringify([boardType, tag ?? null, keyword ?? "", excludeKey, mutationRevision, ownerOnly, uid ?? null]);
        void readBoardCount(services, countKey, async () =>
          (await getCountFromServer(query(collection(firestore, "board_posts"), ...baseConstraints))).data().count)
          .then(totalCount => {
            if (cancelled) return;
            setTotal(totalCount);
            setTotalPages(Math.max(1, Math.ceil(totalCount / pageSize)));
          })
          .catch(error => logClientError("board:count", error, { ownerOnly }, services));

        try {
          // 페이지 쿼리 (실제 콘텐츠)
          const pageConstraints: QueryConstraint[] = [
            ...baseConstraints,
            orderBy("createdAt", "desc"),
            orderBy(documentId(), "desc"),
          ];

          if (page === 1) {
            pageConstraints.push(limit(pageSize));
          } else {
            const lastDoc = pageLastDocs.current.key === filterKey ? pageLastDocs.current.docs.get(page - 1) : undefined;
            if (lastDoc) {
              pageConstraints.push(startAfter(lastDoc), limit(pageSize));
            } else {
              const anchor = nearestBoardPageCursor(firestore, cursorScope, page, services);
              const skipCount = (page - 1 - (anchor?.page ?? 0)) * pageSize;
              if (anchor && skipCount === 0) {
                pageConstraints.push(startAfter(anchor.value, anchor.id), limit(pageSize));
              } else {
                const skipSnap = await getDocs(query(collection(firestore, "board_posts"), ...baseConstraints,
                  orderBy("createdAt", "desc"), orderBy(documentId(), "desc"),
                  ...(anchor ? [startAfter(anchor.value, anchor.id)] : []), limit(skipCount)));
                if (cancelled) return;
                const lastVisible = skipSnap.docs[skipSnap.docs.length - 1];
                if (lastVisible) {
                  saveBoardPageCursor(firestore, cursorScope, page - 1, lastVisible, services);
                  pageConstraints.push(startAfter(lastVisible), limit(pageSize));
                } else pageConstraints.push(...(anchor ? [startAfter(anchor.value, anchor.id)] : []), limit(pageSize));
              }
            }
          }

          const snap = await getDocs(query(collection(firestore, "board_posts"), ...pageConstraints));
          if (cancelled) return;

          const items = snap.docs.map(d => ({ id: d.id, ...d.data() } as BoardPost));
          setPosts(items);

          // 스냅샷 캐시 저장
          if (snap.docs.length > 0) {
            if (pageLastDocs.current.key !== filterKey) pageLastDocs.current = { key: filterKey, docs: new Map() };
            pageLastDocs.current.docs.set(page, snap.docs[snap.docs.length - 1]!);
            saveBoardPageCursor(firestore, cursorScope, page, snap.docs[snap.docs.length - 1]!, services);
          }
        } catch (err) {
          if (cancelled) return;
          logClientError("board:list", err, { boardType, tag, excludeTags: excludeKey, page });
          setError(err as Error);
        } finally {
          if (!cancelled) { setLoading(false); setLoadedFilterKey(filterKey); }
        }
      };

      fetchPage();
      return () => { cancelled = true; };
    }
  }, [firestore, boardType, pageSize, tag, keyword, excludeKey, refreshKey, mutationRevision, page, uid, ownerOnly, pagedSearch, cursorScope, services]);

  const goToPage = (p: number) => {
    if (p >= 1 && p <= totalPages) setPage(p);
  };

  const currentScope = loadedFilterKey === filterKey;
  const shown = pagedSearch ? searchPages.items : currentScope ? posts : [];
  const removed = useRevisitRemovedPosts(firestore, shown, JSON.stringify([filterKey, page]), ownerOnly ? uid : null);
  const listed = removed.size ? shown.filter(post => !removed.has(post.id)) : shown;
  if (pagedSearch) return { posts: listed, loading: searchPages.loading, error: searchPages.error as Error | null, total: listed.length, page: 1, totalPages: 1, goToPage, refresh,
    pagedSearch: true, searchHasMore: searchPages.hasMore, searchLoadingMore: searchPages.loadingMore, loadMoreSearch: searchPages.loadMore };
  return { posts: listed, loading: loading || !currentScope, error: currentScope ? error : null, total: currentScope ? Math.max(0, total - removed.size) : 0, page, totalPages: currentScope ? totalPages : 1, goToPage, refresh };
}

export function useMyInquiryPosts(limitCount = 100) {
  const { user } = useAuth();
  const { firestore } = useFirebaseServices();
  const uid = user?.uid ?? null;
  const [posts, setPosts] = useState<BoardPost[]>([]);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const mutationRevision = useBoardMutationRevision();

  const refresh = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    if (!uid) {
      setPosts([]);
      setLoading(false);
      setError(null);
      setLoadedUid(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setPosts([]);
    setError(null);

    getDocs(query(
      collection(firestore, "board_posts"),
      where("userId", "==", uid),
      where("boardType", "==", "inquiry"),
      where("deletedAt", "==", null),
      orderBy("createdAt", "desc"),
      limit(limitCount),
    ))
      .then((snap) => {
        if (cancelled) return;
        const items = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as BoardPost))
          .filter((post) => post.boardType === "inquiry" && post.deletedAt == null)
          .sort((a, b) => b.createdAt - a.createdAt);
        setPosts(items);
      })
      .catch((err) => {
        if (cancelled) return;
        logClientError("board:my-inquiries", err, { uid });
        setError(err as Error);
      })
      .finally(() => {
        if (!cancelled) { setLoading(false); setLoadedUid(uid); }
      });

    return () => { cancelled = true; };
  }, [firestore, limitCount, refreshKey, mutationRevision, uid]);

  const shown = uid === loadedUid ? posts : [];
  const removed = useRevisitRemovedPosts(firestore, shown, JSON.stringify([uid, refreshKey, mutationRevision]), uid);
  return { posts: removed.size ? shown.filter(post => !removed.has(post.id)) : shown, loading: loading || (uid !== null && uid !== loadedUid), error: uid === loadedUid ? error : null, refresh };
}

export function useReportBoardContent() {
  const { t } = useTranslation("board");
  const { user } = useAuth();
  const { functions } = useFirebaseServices();
  const [submitting, setSubmitting] = useState(false);

  const report = async (payload: BoardReportPayload): Promise<{ reportId?: string; status?: string }> => {
    if (!user) throw new Error(t("error.loginRequired"));
    setSubmitting(true);
    try {
      const fn = httpsCallable<BoardReportPayload, { reportId?: string; status?: string }>(
        functions,
        "reportBoardContent",
      );
      const result = await fn(payload);
      return result.data;
    } finally {
      setSubmitting(false);
    }
  };

  return { report, submitting };
}

/**
 * 게시글 작성을 위한 훅
 */
export function useCreatePost() {
  const { t } = useTranslation("board");
  const { user, profile } = useAuth();
  const services = useFirebaseServices();
  const { firestore } = services;
  const [submitting, setSubmitting] = useState(false);

  const createPost = async (data: {
    boardType: BoardType;
    title: string;
    content: string;
    activityId?: string | null;
    tags?: string[];
    imageUrls?: string[];
    feedbackType?: string | null;
    isPrivate?: boolean;
  }, postId?: string): Promise<string> => {
    if (!user) throw new Error(t("error.loginRequired"));

    setSubmitting(true);
    try {
      const postData = {
        ...data,
        userId: user.uid,
        nickname: profile?.nickname || user.displayName || "익명",
        profileImage: resolveProfilePhotoUrl(profile?.photoURL, user.photoURL),
        activityId: data.activityId || null,
        tags: data.tags || [],
        imageUrls: data.imageUrls || [],
        sourceSite: null,
        feedbackType: data.feedbackType || null,
        isPrivate: data.isPrivate || false,
        // moderationStatus·inquiryStatus·lastModeratorActionAt·resolvedAt 는 넣지 않는다 —
        // firestore.rules hasNoModerationFields() 가 해당 키 존재 시 create 를 거부하며,
        // 관리자 API(normalizePost)가 읽기 시점에 기본값을 채운다.
        viewCount: 0,
        likeCount: 0,
        commentCount: 0,
        pinned: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deletedAt: null,
      };

      if (postId) {
        await setDoc(doc(firestore, "board_posts", postId), postData);
        notifyBoardMutation(services);
        return postId;
      }
      const docRef = await addDoc(collection(firestore, "board_posts"), postData);
      notifyBoardMutation(services);
      return docRef.id;
    } finally {
      setSubmitting(false);
    }
  };

  return { createPost, submitting };
}

/**
 * 게시글 삭제(soft delete)를 위한 훅
 */
export function useDeletePost() {
  const services = useFirebaseServices();
  const { firestore } = services;
  const [deleting, setDeleting] = useState(false);

  const deletePost = async (postId: string) => {
    setDeleting(true);
    try {
      const postRef = doc(firestore, "board_posts", postId);
      await updateDoc(postRef, { deletedAt: Date.now() });
      notifyBoardMutation(services);
    } finally {
      setDeleting(false);
    }
  };

  return { deletePost, deleting };
}

/**
 * 게시글 복구(soft delete 취소)를 위한 훅
 */
export function useRestorePost() {
  const services = useFirebaseServices();
  const { firestore } = services;
  const [restoring, setRestoring] = useState(false);

  const restorePost = async (postId: string) => {
    setRestoring(true);
    try {
      const postRef = doc(firestore, "board_posts", postId);
      await updateDoc(postRef, { deletedAt: null });
      notifyBoardMutation(services);
    } finally {
      setRestoring(false);
    }
  };

  return { restorePost, restoring };
}
