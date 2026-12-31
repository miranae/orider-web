import { loadActivityDiscovery } from "../services/activityDiscovery";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { feedSessionKey } from "../services/feedSessionKey";
import { useActivityListMemory, type ActivityListSnapshot } from "../contexts/ActivityListMemory";
import { useRetainedPageVisible } from "../contexts/RetainedPageContext";
import { useActivitySafety } from "./useActivitySafety";
import { ACTIVITY_SUBSCRIPTIONS_ENABLED } from "../config/activitySubscriptions";
import { SEARCH_PAGE_SIZE } from "../constants/pagination";
import { countableActivities } from "../utils/activitySanity";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
} from "firebase/firestore";
import { debugLog, logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import type { Activity } from "@shared/types";
import { disciplineOfType } from "@shared/sport/discipline";
import type { WeeklyStat } from "../components/WeeklyChart";
import { acceptedTrainingActivities, acceptedStatsActivities } from "../utils/estimateTSS";
import { buildWeeklyLoadEvidence } from "../utils/weeklyLoadEvidence";
import { getDiscipline, type Discipline } from "../utils/disciplineFilter";
import { seoulWeekStartMs, seoulYearStartMs } from "../utils/seoulWeek";
import {
  executeFirestoreSessionRecovery,
  firestoreRecoveryLogContext,
  noteFirestoreServerSuccess,
  prepareFirestoreSessionRecovery,
} from "../utils/firestoreSessionRecovery";

export type DatePreset = "all" | "7d" | "30d" | "90d" | "year";

// 첫 로드 비용 절감 (perf, 2026-06): 피드 첫 페이지를 10개로. 활동 문서는 thumbnailTrack
// (인코딩 폴리라인) 을 품어 doc 당 수~수십 KB → 20→10 으로 초기 전송량 반감. 더불어
// mapImageUrl 없는 활동이 초기 뷰포트에 끼어 RouteMap(mapbox-gl 1.6MB)을 끌어올 확률도 감소.
// 추가 로드는 loadMore() 무한스크롤로 충당.
const FEED_PAGE_SIZE = 10;
// 첫 카드 노출을 앞당기기 위해 첫 쿼리는 접힘 영역에 필요한 카드만 가져오고,
// 나머지 첫 페이지는 백그라운드에서 이어 붙인다.
const FIRST_FEED_CHUNK_SIZE = 3;
const FEED_LOAD_RETRY_DELAYS_MS = [600, 1600] as const;
const FEED_LOAD_TIMEOUT_MS = 12_000;
// 친구 피드는 userId(in)의 각 후보마다 rules의 양방향 친구 exists() 검사를 수행한다.
// 단일 쿼리의 rules 문서 접근 호출 한도(10)를 넘지 않도록 5명씩 나눈다.
// visibility(in) 두 값과 곱해진 DNF 분기도 Firestore의 30-disjunction 한도 안에 남는다.


class ActivityFeedTimeoutError extends Error {
  constructor() {
    super("activity-feed-timeout");
    this.name = "ActivityFeedTimeoutError";
  }
}

function isActivityFeedTimeoutError(error: unknown): error is ActivityFeedTimeoutError {
  return error instanceof ActivityFeedTimeoutError;
}

function withActivityFeedTimeout<T>(request: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = globalThis.setTimeout(() => {
      reject(new ActivityFeedTimeoutError());
    }, FEED_LOAD_TIMEOUT_MS);
    request.then(
      (value) => {
        globalThis.clearTimeout(timeoutId);
        resolve(value);
      },
      (error) => {
        globalThis.clearTimeout(timeoutId);
        reject(error);
      },
    );
  });
}

// Firebase blocks further exchanges after an attestation refusal. A feed
// retry cannot recover it. Keep transport errors and API 403s separate.
function isAppCheckRefusal(error: unknown): boolean {
  const e = error as { code?: unknown; customData?: { httpStatus?: unknown } } | null;
  return (e?.code === "appCheck/initial-throttle" || e?.code === "appCheck/throttled")
    && e.customData?.httpStatus === 403;
}

function handleActivityFeedError(
  source: string,
  error: unknown,
  context?: Record<string, unknown>,
): boolean {
  const recovery = prepareFirestoreSessionRecovery(error);
  logClientError(source, error, {
    ...context,
    ...firestoreRecoveryLogContext(recovery),
  });
  if (recovery.action === "reload-ready") executeFirestoreSessionRecovery(recovery);
  // 이미 한 번 reload했거나 sessionStorage를 사용할 수 없어도 fatal signature가
  // 확인된 AsyncQueue에서 재시도하면 같은 assertion만 증폭된다.
  return recovery.kind !== null;
}

function logActivityFeedTimeout(source: string, context?: Record<string, unknown>): void {
  logClientError(source, new ActivityFeedTimeoutError(), {
    ...context,
    timeoutMs: FEED_LOAD_TIMEOUT_MS,
  });
}

export type ActivityFeedScope = "all" | "friends" | "self" | "following";

function invalidDiscoveryCursor(error: unknown) {
  const e = error as { code?: string; message?: string };
  return ['permission-denied', 'unauthenticated', 'failed-precondition'].includes(e.code?.replace('functions/', '') ?? '') || e.message === 'account_changed';
}
type FeedCursor = string;

type ActivityPage = {
  expiresAt?: number;
  serverMetadata?: { fromCache: boolean; hasPendingWrites: boolean };
  items: Activity[];
  cursor: FeedCursor | null;
  hasMore: boolean;
};

const activityPageRequests = new Map<string, Promise<ActivityPage>>();

function appendActivities(items: Activity[], next: Activity[]) {
  const seen = new Set(items.map(item => item.id));
  return [...items, ...next.filter(item => !seen.has(item.id))];
}

/** 홈 피드 필터. 서버(getActivityDiscovery)가 쿼리로 거른다 — 한 페이지가 다른 종목으로 차서 비는 일을 막는다. */
export interface ActivityFeedFilters {
  sport?: "all" | "bike" | "run" | "swim";
  datePreset?: DatePreset;
}

function isInvalidArgumentError(error: unknown): boolean {
  return (error as { code?: string })?.code?.replace("functions/", "") === "invalid-argument";
}

export interface UseActivitiesOptions {
  navigationKey?: string;
  friendRevision?: string;
  feedFilters?: ActivityFeedFilters;
  subscriptionIds?: readonly string[];
  subscriptionKey?: string;
  enabled?: boolean;
}

export function useActivities(
  scope: ActivityFeedScope = "all",
  friendIds: readonly string[] = [],
  options: UseActivitiesOptions = {},
) {
  const enabled = options.enabled ?? true;
  const services = useFirebaseServices();
  const { user, loading: authLoading } = useAuth();
  const safety = useActivitySafety(user && !user.isAnonymous ? user.uid : null, enabled);
  const friendIdsKey = useMemo(
    () => Array.from(new Set(friendIds.filter(Boolean))).sort().join("\u0000"),
    [friendIds],
  );
  // 전체와 친구 피드는 친구 목록 갱신 시 조회 범위와 커서를 함께 갱신한다.
  const activeFriendIdsKey = (scope === "all" || scope === "friends") && user ? options.friendRevision ?? friendIdsKey : "";
  const subscriptionIdsKey = scope === "following" && ACTIVITY_SUBSCRIPTIONS_ENABLED && user && !user.isAnonymous
    ? [...new Set(options.subscriptionIds ?? [])].filter(id => id && id !== user.uid).sort().join("\u0000") : "";
  const subscriptionKey = scope === "following" ? options.subscriptionKey ?? "" : "";
  const singlePage = Boolean(options.navigationKey);
  const { memory, revision } = useActivityListMemory(singlePage);
  const visible = useRetainedPageVisible();
  const sessionKey = feedSessionKey(memory ?? user);
  const filterDiscipline = options.feedFilters?.sport && options.feedFilters.sport !== "all" ? options.feedFilters.sport : undefined;
  const filterDatePreset = options.feedFilters?.datePreset ?? "all";
  // 기간 시작은 프리셋이 바뀔 때 한 번만 정한다 — 렌더마다 Date.now() 를 읽으면 요청 키가 흔들려 커서가 초기화된다.
  const filterFromInclusive = useMemo(() => activityDateFrom(filterDatePreset) ?? undefined, [filterDatePreset]);
  const feedFilterKey = JSON.stringify([filterDiscipline ?? null, filterFromInclusive ?? null]);
  const cacheKey = JSON.stringify(["feed", scope, activeFriendIdsKey, subscriptionIdsKey, subscriptionKey,
    filterDiscipline, filterDatePreset, options.navigationKey]);
  const snapshotRef = useRef<ActivityListSnapshot | null>(null);
  const feedRequestKey = JSON.stringify([
    sessionKey, feedSessionKey(services),
    user == null ? "anonymous" : "authenticated",
    user?.uid ?? null,
    scope,
    activeFriendIdsKey,
    subscriptionIdsKey,
    subscriptionKey,
    feedFilterKey,
    options.navigationKey ?? null,
    revision,
  ]);
  const feedRequestKeyRef = useRef(feedRequestKey);
  const feedRequestGenerationRef = useRef(0);
  const mountedRef = useRef(true);
  if (feedRequestKeyRef.current !== feedRequestKey) {
    feedRequestKeyRef.current = feedRequestKey;
    feedRequestGenerationRef.current += 1;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      feedRequestGenerationRef.current += 1;
    };
  }, []);

  const [activities, setActivities] = useState<Activity[]>([]);
  const [loadedRequestKey, setLoadedRequestKey] = useState<string | null>(null);
  const totalCount = 0; // Safe discovery does not claim a whole-history count.
  const [loading, setLoading] = useState(enabled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [feedCursor, setFeedCursor] = useState<FeedCursor | null>(null);
  const [error, setError] = useState(false);
  const [verificationBlocked, setVerificationBlocked] = useState(false);
  // 필터 결과가 비었을 때만 쓴다: 필터 없이도 활동이 하나도 없는지(true=있음, false=전혀 없음, null=모름).
  const [hasUnfilteredActivity, setHasUnfilteredActivity] = useState<boolean | null>(null);
  const [retryGeneration, setRetryGeneration] = useState(0);
  const retry = useCallback(() => {
    memory?.forget(cacheKey);
    feedRequestGenerationRef.current += 1;
    setRetryGeneration((generation) => generation + 1);
  }, [memory, cacheKey]);

  const fetchPageRequest = useCallback(async (
    uid: string | null, cursor: FeedCursor | null, pageSize: number, fromInclusive: number | undefined,
  ): Promise<ActivityPage> => {
    if ((scope === 'self' || scope === 'friends' || scope === 'following') && (!uid || user?.isAnonymous)) return { items: [], cursor: null, hasMore: false };
    const base = { scope, limit: pageSize, ...(cursor ? { cursor } : {}) };
    const filtered = { ...base, ...(filterDiscipline ? { discipline: filterDiscipline } : {}),
      ...(fromInclusive !== undefined ? { fromInclusive } : {}) };
    let page;
    try {
      page = await loadActivityDiscovery(services, filtered);
    } catch (error) {
      // 필터를 모르는 이전 서버(배포 순서가 어긋난 경우)는 invalid-argument 로 거절한다. 그때는 필터 없이 받고
      // 화면의 종목·기간 판정(MobileFeedPage)에 맡긴다 — 오늘까지의 동작과 같다.
      if ((!filterDiscipline && fromInclusive === undefined) || !isInvalidArgumentError(error)) throw error;
      logClientError("useActivities.feedFilter.rejected", error, { scope, discipline: filterDiscipline ?? null, hasDateFilter: fromInclusive !== undefined });
      page = await loadActivityDiscovery(services, base);
    }
    debugLog("useActivities.page", { scope, discipline: filterDiscipline ?? null, hasDateFilter: fromInclusive !== undefined,
      items: page.items.length, scanned: page.scannedCount, exhausted: page.exhausted });
    return { items: page.items, cursor: page.nextCursor, hasMore: !page.exhausted, expiresAt: page.expiresAt };
  }, [services, scope, user?.isAnonymous, filterDiscipline]);

  const fetchPage = useCallback((
    uid: string | null,
    cursor: FeedCursor | null,
    pageSize = FEED_PAGE_SIZE,
    fromInclusive = filterFromInclusive,
  ): Promise<ActivityPage> => {
    const key = JSON.stringify([
      sessionKey, feedSessionKey(services),
      uid == null ? "anonymous" : "authenticated",
      uid,
      scope,
      activeFriendIdsKey,
      subscriptionIdsKey,
      subscriptionKey,
      filterDiscipline,
      fromInclusive,
      revision,
      cursor,
      pageSize,
    ]);
    const existing = activityPageRequests.get(key);
    if (existing) return existing;

    // Firestore의 poisoned AsyncQueue는 getDocs Promise를 resolve/reject하지 않은 채
    // 남길 수 있다. 공유 Map에는 deadline이 적용된 Promise를 저장해 timeout 뒤 반드시
    // 제거하고, 이후 auth generation이 같은 멈춘 요청에 다시 합류하지 않게 한다.
    const request = withActivityFeedTimeout(fetchPageRequest(uid, cursor, pageSize, fromInclusive));
    activityPageRequests.set(key, request);
    void request.finally(() => {
      if (activityPageRequests.get(key) === request) activityPageRequests.delete(key);
    }).catch(() => {
      // 원래 request의 rejection은 호출자가 처리한다. finally 파생 Promise만 흡수한다.
    });
    return request;
  }, [activeFriendIdsKey, subscriptionIdsKey, subscriptionKey, filterDiscipline, filterFromInclusive, revision, fetchPageRequest, scope, sessionKey, services]);

  // 초기 로드 + 유저 변경 시 리셋
  useEffect(() => {
    setVerificationBlocked(false);
    if (!enabled) {
      setActivities([]);
      setFeedCursor(null);
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setError(false);
      return;
    }
    if (authLoading) return;
    const saved = memory?.read(cacheKey);
    snapshotRef.current = saved ?? null;
    if (saved) {
      setActivities(saved.items);
      setLoadedRequestKey(feedRequestKey);
      setFeedCursor(saved.cursor);
      setHasMore(saved.hasMore);
      setHasUnfilteredActivity(null);
      setLoading(false);
      setLoadingMore(false);
      setError(false);
      return;
    }

    let cancelled = false;

    const stopOnRefusal = (err: unknown, phase: "first" | "rest" | "retry") => {
      if (!isAppCheckRefusal(err)) return false;
      logClientError("useActivities.verificationRefused", new Error("app-check-refused"), { phase });
      setVerificationBlocked(true);
      setHasMore(false);
      return true;
    };

    const retryFetchPage = async (
      cursor: FeedCursor | null,
      pageSize: number,
      context: "first" | "rest",
    ): Promise<ActivityPage | null> => {
      for (const delayMs of FEED_LOAD_RETRY_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (cancelled) return null;

        try {
          return await fetchPage(user?.uid ?? null, cursor, pageSize);
        } catch (retryErr) {
          if (cancelled || stopOnRefusal(retryErr, "retry")) return null;
          if (isActivityFeedTimeoutError(retryErr)) {
            logActivityFeedTimeout("useActivities.initialLoad.timeout", {
              context,
              scope,
            });
            return null;
          }
          const recoveryAborted = handleActivityFeedError("useActivities.initialLoad.retry", retryErr, {
            context,
            delayMs,
          });
          debugLog("useActivities.initialLoad.retry", {
            context,
            delayMs,
            message: retryErr instanceof Error ? retryErr.message : String(retryErr),
          });
          if (recoveryAborted) return null;
        }
      }

      logClientError("useActivities.initialLoad.retryExhausted", new Error("activity feed retry exhausted"), { context });
      return null;
    };

    // 필터 결과가 끝까지 비었으면 필터 없이 한 건만 확인해 "아직 활동 없음" 과 "조건에 맞는 활동 없음" 을 가른다.
    const probeUnfilteredIfEmpty = async (count: number, more: boolean) => {
      if (count > 0 || more || (!filterDiscipline && filterFromInclusive === undefined) || cancelled) return;
      try {
        const probe = await loadActivityDiscovery(services, { scope, limit: 1 });
        if (!cancelled) setHasUnfilteredActivity(probe.items.length > 0 ? true : probe.exhausted ? false : null);
      } catch (probeError) {
        logClientError("useActivities.unfilteredProbe", probeError, { scope });
      }
    };

    const initialSize = singlePage ? FEED_PAGE_SIZE : FIRST_FEED_CHUNK_SIZE;
    const load = async () => {
      setLoading(true);
      setHasUnfilteredActivity(null);
      setActivities([]);
      setFeedCursor(null);
      setHasMore(true);
      setLoadingMore(false);
      setError(false);

      let first: ActivityPage | null = null;
      try {
        first = await fetchPage(user?.uid ?? null, null, initialSize);
      } catch (err) {
        if (cancelled) return;
        if (isActivityFeedTimeoutError(err)) {
          logActivityFeedTimeout("useActivities.initialLoad.timeout", {
            context: "first",
            scope,
          });
          first = await retryFetchPage(null, initialSize, "first");
        } else {
          if (stopOnRefusal(err, "first") || handleActivityFeedError("useActivities.initialLoad.first", err, { scope })) {
            if (!cancelled) {
              setHasMore(false);
              setError(true);
              setLoading(false);
            }
            return;
          }
          first = await retryFetchPage(null, initialSize, "first");
        }
      }

      try {
        if (!first) {
          if (!cancelled) {
            setHasMore(false);
            setError(true);
          }
          return;
        }
        if (cancelled) return;
        noteFirestoreServerSuccess(first.serverMetadata);
        setActivities(first.items);
        setLoadedRequestKey(feedRequestKey);
        setFeedCursor(first.cursor);
        setHasMore(first.hasMore);
        setLoading(false);

        if (singlePage) {
          if (first.expiresAt !== undefined) {
            const snapshot = { ...first, expiresAt: first.expiresAt, from: filterFromInclusive ?? null };
            snapshotRef.current = snapshot;
            memory?.save(cacheKey, snapshot, revision);
          }
          return;
        }

        if (!first.cursor || !first.hasMore) {
          await probeUnfilteredIfEmpty(first.items.length, first.hasMore);
          return;
        }

        setLoadingMore(true);
        let rest: ActivityPage | null = null;
        try {
          rest = await fetchPage(user?.uid ?? null, first.cursor, FEED_PAGE_SIZE - FIRST_FEED_CHUNK_SIZE);
        } catch (err) {
          if (cancelled) return;
          if (isActivityFeedTimeoutError(err)) {
            logActivityFeedTimeout("useActivities.initialLoad.timeout", {
              context: "rest",
              scope,
            });
            setHasMore(false);
            setError(true);
            return;
          }
          if (stopOnRefusal(err, "rest") || handleActivityFeedError("useActivities.initialLoad.rest", err, { scope })) {
            setError(true);
            return;
          }
          rest = await retryFetchPage(first.cursor, FEED_PAGE_SIZE - FIRST_FEED_CHUNK_SIZE, "rest");
        }
        if (!rest) {
          if (!cancelled) setError(true);
          return;
        }
        if (cancelled) return;
        noteFirestoreServerSuccess(rest.serverMetadata);
        setActivities((prev) => {
          const seen = new Set(prev.map((activity) => activity.id));
          return [...prev, ...rest.items.filter((activity) => !seen.has(activity.id))];
        });
        setFeedCursor(rest.cursor);
        setHasMore(rest.hasMore);
        await probeUnfilteredIfEmpty(first.items.length + rest.items.length, rest.hasMore);

      } finally {
        if (!cancelled) setLoading(false);
        if (!cancelled) setLoadingMore(false);
      }
    };

    const loaded = memory?.beginLoad();
    void load().finally(() => loaded?.());
    return () => { cancelled = true; loaded?.(); };
  }, [enabled, authLoading, user, fetchPage, retryGeneration, feedRequestKey, memory, cacheKey, revision, singlePage, services, scope, filterDiscipline, filterFromInclusive]);

  useEffect(() => {
    if (visible && snapshotRef.current && snapshotRef.current.expiresAt <= Date.now()) retry();
  }, [visible, retry]);

  const loadMore = useCallback(async () => {
    if (!enabled || authLoading || loadedRequestKey !== feedRequestKey || !feedCursor || loadingMore) return;
    const snapshot = snapshotRef.current;
    if (snapshot && snapshot.expiresAt <= Date.now()) {
      retry();
      return;
    }
    const requestKey = feedRequestKey;
    const requestGeneration = feedRequestGenerationRef.current;
    const isCurrentRequest = () => (
      mountedRef.current
      && feedRequestKeyRef.current === requestKey
      && feedRequestGenerationRef.current === requestGeneration
      && (!memory || memory.revision() === revision)
    );
    setLoadingMore(true);
    const loaded = memory?.beginLoad();
    try {
      const result = await fetchPage(user?.uid ?? null, feedCursor, FEED_PAGE_SIZE, snapshot?.from ?? undefined);
      // 필터/사용자/친구 목록이 바뀐 동안 끝난 이전 요청은 새 피드에 섞지 않는다.
      // A→B→A처럼 키가 되돌아와도 단조 증가 generation으로 옛 A 요청을 구분한다.
      if (!isCurrentRequest()) return;
      noteFirestoreServerSuccess(result.serverMetadata);
      const items = appendActivities(activities, result.items);
      if (snapshot && result.expiresAt !== undefined) {
        const next = { ...snapshot, ...result, items, expiresAt: Math.min(snapshot.expiresAt, result.expiresAt) };
        snapshotRef.current = next;
        memory?.save(cacheKey, next, revision);
      }
      setActivities(items);
      setFeedCursor(result.cursor);
      setHasMore(result.hasMore);
    } catch (err) {
      if (!isCurrentRequest()) return;
      if (isAppCheckRefusal(err)) {
        logClientError("useActivities.verificationRefused", new Error("app-check-refused"), { phase: "more" });
        setVerificationBlocked(true);
        setHasMore(false);
      } else if (isActivityFeedTimeoutError(err)) {
        logActivityFeedTimeout("useActivities.loadMore.timeout", { scope });
        setHasMore(false);
      } else {
        handleActivityFeedError("useActivities.loadMore", err, { scope });
      }
      if (invalidDiscoveryCursor(err)) {
        snapshotRef.current = null;
        memory?.forget(cacheKey);
        setActivities([]);
        setFeedCursor(null);
        setHasMore(false);
      }
      setError(true);
    } finally {
      loaded?.();
      if (isCurrentRequest()) {
        setLoadingMore(false);
      }
    }
  }, [enabled, authLoading, loadedRequestKey, feedCursor, loadingMore, user, fetchPage, feedRequestKey, memory, cacheKey, revision, activities, scope, retry]);

  return {
    activities: !authLoading && enabled && loadedRequestKey === feedRequestKey ? activities.filter(safety.allows) : [],
    totalCount,
    hasUnfilteredActivity: loadedRequestKey === feedRequestKey ? hasUnfilteredActivity : null,
    loading: loading || safety.loading,
    loadMore,
    hasMore,
    loadingMore,
    error: error || safety.error,
    verificationBlocked: error && verificationBlocked,
    retry: () => { safety.retry(); retry(); },
  };
}

type WeeklyStatsOptions = {
  enabled?: boolean;
  includeMonthlyDistance?: boolean;
  now?: Date;
  discipline?: Discipline;
  recent7DayDiscipline?: Discipline;
};

export function useWeeklyStats(nowOrOptions: Date | WeeklyStatsOptions = new Date()) {
  const { firestore } = useFirebaseServices();
  const { user } = useAuth();
  const options = nowOrOptions instanceof Date ? null : nowOrOptions;
  const now = nowOrOptions instanceof Date ? nowOrOptions : (nowOrOptions.now ?? new Date());
  const enabled = options?.enabled ?? true;
  const includeMonthlyDistance = options?.includeMonthlyDistance ?? false;
  const discipline = options?.discipline;
  const recent7DayDiscipline = options?.recent7DayDiscipline ?? discipline;

  const [activities, setActivities] = useState<Activity[]>([]);
  const [readRetry, setReadRetry] = useState(0);
  const seoulNow = new Date(now.getTime() + 9 * 3600000);
  const year = discipline === "run" ? seoulNow.getUTCFullYear() : now.getFullYear();
  const month = discipline === "run" ? seoulNow.getUTCMonth() : now.getMonth();
  const statsKey = user ? `${user.uid}:${year}-${month}:${discipline ?? "all"}` : null;
  const [monthlyDistanceState, setMonthlyDistanceState] = useState<{ key: string; distance: number } | null>(null);
  const [coverage, setCoverage] = useState<{ key: string; status: "ready" | "partial" | "error"; recent7DayStatus: "ready" | "partial" | "error" } | null>(null);

  const retryNeeded = useRef(false);
  retryNeeded.current = coverage?.key !== statsKey || coverage.recent7DayStatus !== "ready";
  useEffect(() => {
    if (!enabled || !user) return;
    const reconnect = () => { if (retryNeeded.current) setReadRetry(value => value + 1); };
    const resume = () => { if (document.visibilityState === "visible") reconnect(); };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", resume);
    return () => { window.removeEventListener("online", reconnect); document.removeEventListener("visibilitychange", resume); };
  }, [enabled, user]);

  useEffect(() => {
    if (!user || !enabled) {
      setActivities([]);
      setMonthlyDistanceState(null);
      setCoverage(null);
      return;
    }
    let cancelled = false;
    const uid = user.uid;
    const requestStatsKey = `${uid}:${year}-${month}:${discipline ?? "all"}`;

    const load = async () => {
      try {
        // 차트는 최근 12주 운동 시각을 기준으로 읽는다. 업로드 시각으로 정렬하면
        // 과거 활동을 대량 가져온 경우 최근 운동이 200개 상한 밖으로 밀릴 수 있다.
        const TWELVE_WEEKS_MS = 12 * 7 * 86400000;
        const cutoff = now.getTime() - TWELVE_WEEKS_MS;
        const q = query(
          collection(firestore, "activities"),
          where("userId", "==", uid),
          where("deletedAt", "==", null),
          where("startTime", ">=", cutoff),
          orderBy("startTime", "desc"),
          limit(200),
        );
        const snap = await getDocs(q);
        if (cancelled) return;
        noteFirestoreServerSuccess(snap.metadata);
        const loadedActivities = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Activity);
        // 7일 내 활동만 200건을 넘어도 홈 합계는 정확해야 한다.
        const cappedWithinSevenDays = snap.docs.length === 200 &&
          (loadedActivities[loadedActivities.length - 1]?.startTime ?? 0) >= now.getTime() - 7 * 86400000;
        let recentMetadata = snap.metadata;
        if (cappedWithinSevenDays) {
          const recentSnap = await getDocs(query(
            collection(firestore, "activities"),
            where("userId", "==", uid),
            where("deletedAt", "==", null),
            where("startTime", ">=", now.getTime() - 7 * 86400000),
            orderBy("startTime", "desc"),
          ));
          if (cancelled) return;
          noteFirestoreServerSuccess(recentSnap.metadata);
          recentMetadata = recentSnap.metadata;
          const seen = new Set(snap.docs.map((d) => d.id));
          for (const d of recentSnap.docs) {
            if (!seen.has(d.id)) loadedActivities.push({ id: d.id, ...d.data() } as Activity);
          }
        }
        const complete = snap.docs.length < 200 && snap.metadata?.fromCache === false && snap.metadata.hasPendingWrites === false;
        const recentComplete = recentMetadata?.fromCache === false && recentMetadata.hasPendingWrites === false;
        setCoverage({ key: requestStatsKey, status: complete ? "ready" : "partial", recent7DayStatus: recentComplete ? "ready" : "partial" });
        // summary 복구 대기 활동도 원본 수와 미확인 부하 집계에 포함한다.
        setActivities(
          loadedActivities
            // 쿼리 자체도 userId 로 제한하지만, 집계 경계에서도 소유자를 확인해 공개 피드나
            // 잘못 합쳐진 응답이 개인 주간 통계에 섞이지 않게 한다.
            .filter((a) => a.userId === uid),
        );

        if (!includeMonthlyDistance) return;

        const monthStart = discipline === "run" ? Date.UTC(year, month, 1) - 9 * 3600000 : new Date(year, month, 1).getTime();
        const monthEnd = discipline === "run" ? Date.UTC(year, month + 1, 1) - 9 * 3600000 : new Date(year, month + 1, 1).getTime();
        if (snap.docs.length < 200) {
          // 현재 달은 12주 창 안에 있으므로 상한에 닿지 않은 응답은 월간 거리에도 완전하다.
          // 대시보드의 별도 월간 쿼리를 없애고 같은 문서로 정확히 집계한다.
          setMonthlyDistanceState({ key: requestStatsKey, distance: countableActivities(acceptedStatsActivities(loadedActivities.filter((activity) => activity.userId === uid))).reduce((sum, activity) => (
            activity.userId === uid &&
            activity.startTime >= monthStart &&
            activity.startTime < monthEnd
              && (!discipline || discipline === "tri" || getDiscipline(activity.type) === discipline)
              ? sum + (activity.summary?.distance ?? 0)
              : sum
          ), 0) });
          return;
        }

        // 200개 상한에 닿은 고활동 계정은 12주 응답이 잘렸을 수 있다. 이 경우에만 기존
        // 월 경계 밖 하루의 후보도 읽어 서버와 같은 실주행 대표를 선택한다.
        const monthlyQuery = query(
          collection(firestore, "activities"),
          where("deletedAt", "==", null),
          where("userId", "==", uid),
          where("startTime", ">=", monthStart - 86400000),
          where("startTime", "<", monthEnd + 86400000),
          orderBy("startTime", "desc"),
        );
        const monthlySnap = await getDocs(monthlyQuery);
        if (cancelled) return;
        noteFirestoreServerSuccess(monthlySnap.metadata);
        // 월 쿼리와 주간 입력을 합쳐 경계 쌍둥이도 같은 대표를 고른 뒤 월로 배분한다.
        const monthlyInputs = new Map(loadedActivities.map((activity) => [activity.id, activity]));
        for (const doc of monthlySnap.docs) monthlyInputs.set(doc.id, { ...doc.data(), id: doc.id } as Activity);
        const representatives = countableActivities(acceptedStatsActivities([...monthlyInputs.values()].filter((activity) => activity.userId === uid)));
        setMonthlyDistanceState({ key: requestStatsKey, distance: representatives.reduce((sum, activity) => (
          activity.startTime >= monthStart && activity.startTime < monthEnd
            && (!discipline || discipline === "tri" || getDiscipline(activity.type) === discipline)
            ? sum + (activity.summary?.distance ?? 0) : sum
        ), 0) });
      } catch (err) {
        if (!cancelled) {
          setCoverage({ key: requestStatsKey, status: "error", recent7DayStatus: "error" });
          logClientError("useWeeklyStats.load", err, { userId: uid });
        }
      }
    };

    load();
    return () => { cancelled = true; };
  }, [user, year, month, includeMonthlyDistance, discipline, enabled, readRetry]);

  const emptyWeeks: WeeklyStat[] = [];
  const emptyThisWeek = { rides: 0, distance: 0, time: 0, elevation: 0 };
  const emptyRecent7DayDistances = { bike: 0, run: 0, swim: 0 };

  const allOwned = useMemo(() => acceptedStatsActivities(activities.filter(
    (activity) => activity.userId === user?.uid,
  )), [activities, user?.uid]);

  const trainingOwned = useMemo(() => acceptedTrainingActivities(activities.filter(
    activity => activity.userId === user?.uid,
  )), [activities, user?.uid]);

  if (!user || !enabled) {
    return {
      weeklyStats: emptyWeeks,
      thisWeek: emptyThisWeek,
      recent7DayDistances: emptyRecent7DayDistances,
      recent7DayCount: 0,
      recent7DayExcludedCount: 0,
      recent7DayOtherCount: 0,
      monthlyActivityDistance: 0,
      monthlyFlowPercent: null,
      coverage: "unavailable" as const,
      recent7DayCoverage: "unavailable" as const,
    };
  }

  // 계정 전환 직후 이전 effect 결과가 잠깐 남아도 새 사용자의 통계로 노출하지 않는다.
  const rawScopedActivities = activities.filter(activity => activity.userId === user.uid
    && (!discipline || discipline === "tri" || getDiscipline(activity.type) === discipline));
  const all = allOwned.filter((activity) => !discipline || discipline === "tri" || getDiscipline(activity.type) === discipline);
  const coverageStatus = coverage?.key === statsKey ? coverage.status : "loading";
  const recent7DayCoverage = coverage?.key === statsKey ? coverage.recent7DayStatus : "loading";
  const monthlyActivityDistance = includeMonthlyDistance && monthlyDistanceState?.key === statsKey
    ? monthlyDistanceState.distance
    : 0;
  const summaryNumber = (value: unknown): number => (
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0
  );
  const activityDistance = (activity: Activity): number => summaryNumber(activity.summary?.distance);
  const activityDurationMillis = (activity: Activity): number => {
    const ridingTime = summaryNumber(activity.summary?.ridingTimeMillis);
    if (ridingTime > 0) return ridingTime;
    const elapsedTime = summaryNumber(activity.summary?.elapsedTimeMillis);
    if (elapsedTime > 0) return elapsedTime;
    return summaryNumber(activity.summary?.movingTimeSec) * 1000;
  };
  const activityElevation = (activity: Activity): number => summaryNumber(activity.summary?.elevationGain);
  const weeks: WeeklyStat[] = [];
  const physicalLoadActivities = trainingOwned.filter(activity => (!discipline || discipline === "tri" || getDiscipline(activity.type) === discipline) && disciplineOfType(activity.type)
    && Number.isFinite(activity.startTime) && activity.startTime > 0
    && Number.isFinite(new Date(activity.startTime).getTime()));
  for (let w = 11; w >= 0; w--) {
    const weekStart = new Date(now);
    const daysSinceMonday = (weekStart.getDay() + 6) % 7;
    weekStart.setDate(weekStart.getDate() - w * 7 - daysSinceMonday);
    weekStart.setHours(0, 0, 0, 0);
    const weekStartMs = discipline === "run" ? seoulWeekStartMs(now.getTime()) - w * 7 * 86400000 : weekStart.getTime();
    const weekEndMs = discipline === "run" ? weekStartMs + 7 * 86400000 : new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7).getTime();
    const labelDate = discipline === "run" ? new Date(weekStartMs + 9 * 3600000) : weekStart;

    const weekActivities = all.filter(
      (a) => a.startTime >= weekStartMs && a.startTime < weekEndMs,
    );
    // rides 는 부하와 함께 보이는 원본 기록 수라 그대로 두고, 측정 합계에서만 데이터 이상 기록을 뺀다.
    const weekMeasured = countableActivities(weekActivities);

    weeks.push({
      week: discipline === "run" ? `${labelDate.getUTCMonth() + 1}/${labelDate.getUTCDate()}` : `${labelDate.getMonth() + 1}/${labelDate.getDate()}`,
      distance: Math.round(weekMeasured.reduce((s, a) => s + activityDistance(a), 0) / 1000),
      time: Math.round(weekMeasured.reduce((s, a) => s + activityDurationMillis(a), 0) / 3600000 * 10) / 10,
      elevation: Math.round(weekMeasured.reduce((s, a) => s + activityElevation(a), 0)),
      rides: weekActivities.length,
      ...(() => {
        const loadEvidence = buildWeeklyLoadEvidence(rawScopedActivities, { periodStartMs: weekStartMs, periodEndMs: weekEndMs,
          scope: discipline && discipline !== "tri" ? discipline : "allSupported", coverage: coverageStatus,
          timeZone: discipline === "run" ? "Asia/Seoul" : Intl.DateTimeFormat().resolvedOptions().timeZone,
          acceptedActivities: physicalLoadActivities });
        return { tss: loadEvidence.total, tssEstimated: loadEvidence.estimated,
          tssUnknownCount: loadEvidence.unknownCount, loadEvidence };
      })(),
    });
  }

  // 이번 주 = 오늘부터 7일 전
  const sevenDaysAgo = now.getTime() - 7 * 86400000;
  const inRecent7DayScope = (a: Activity) => !recent7DayDiscipline || recent7DayDiscipline === "tri" || getDiscipline(a.type) === recent7DayDiscipline;
  const allRecent7DayActivities = allOwned.filter(
    (a) => a.startTime >= sevenDaysAgo && a.startTime <= now.getTime(),
  );
  const countableRecent7Day = countableActivities(allRecent7DayActivities);
  const thisWeekActivities = countableRecent7Day.filter(inRecent7DayScope);
  /** 선택한 범위에서 데이터 이상으로 합계에 넣지 않은 건수. */
  const recent7DayExcludedCount = allRecent7DayActivities.filter(inRecent7DayScope).length - thisWeekActivities.length;
  /** 선택한 종목 밖의 기록 수 — 선택 종목이 0건이어도 운동을 안 한 것처럼 보이지 않게 알린다. */
  const recent7DayOtherCount = countableRecent7Day.length - thisWeekActivities.length;
  const recent7DayDistances = countableRecent7Day.reduce(
    (distances, activity) => {
      const discipline = getDiscipline(activity.type);
      if (discipline === "bike" || discipline === "run" || discipline === "swim") {
        distances[discipline] += activityDistance(activity);
      }
      return distances;
    },
    { ...emptyRecent7DayDistances },
  );

  return {
    weeklyStats: weeks,
    thisWeek: {
      rides: thisWeekActivities.length,
      distance: thisWeekActivities.reduce((s, a) => s + activityDistance(a), 0),
      time: thisWeekActivities.reduce((s, a) => s + activityDurationMillis(a), 0),
      elevation: Math.round(thisWeekActivities.reduce((s, a) => s + activityElevation(a), 0)),
    },
    recent7DayDistances,
    recent7DayCount: allRecent7DayActivities.length,
    recent7DayExcludedCount,
    recent7DayOtherCount,
    monthlyActivityDistance,
    monthlyFlowPercent: coverageStatus === "ready" && weeks.length && weeks.some(week => week.distance > 0)
      ? Math.round((monthlyActivityDistance / 1000) / (weeks.reduce((sum, week) => sum + week.distance, 0) / weeks.length * 4.3) * 100) : null,
    coverage: coverageStatus,
    recent7DayCoverage,
  };
}

/** 기간 프리셋의 시작 시각(ms). 피드 서버 요청과 화면 판정이 같은 값을 쓴다. */
export function activityDateFrom(preset: DatePreset): number | null {
  if (preset === "all") return null;
  const now = new Date();
  switch (preset) {
    case "7d":
      return now.getTime() - 7 * 86400000;
    case "30d":
      return now.getTime() - 30 * 86400000;
    case "90d":
      return now.getTime() - 90 * 86400000;
    case "year": {
      return seoulYearStartMs(now.getTime());
    }
  }
}

const SEARCH_LIMIT = SEARCH_PAGE_SIZE;
type RouteActivitySearch = { keyword: string; datePreset: DatePreset };
async function fetchActivitySearchResults(services: FirebaseServices, token: string, dateFrom: number | null, scope: ActivityFeedScope, cursor?: string | null, signal?: AbortSignal): Promise<Omit<ActivityListSnapshot, "firstPage">> {
  if (!token) return { items: [], cursor: null, hasMore: false, expiresAt: 0, from: dateFrom };
  const page = await loadActivityDiscovery(services, { scope, keyword: token, limit: SEARCH_LIMIT,
    ...(dateFrom !== null ? { fromInclusive: dateFrom } : {}), ...(cursor ? { cursor } : {}) }, signal);
  return { items: page.items, cursor: page.nextCursor, hasMore: !page.exhausted, expiresAt: page.expiresAt, from: dateFrom };
}

export function useActivitySearch(scope: ActivityFeedScope = "all", subscriptions?: { ids: readonly string[]; key: string; ready: boolean }, navigationKey?: string, routeSearch?: RouteActivitySearch, friendRevision?: string) {
  const { user, loading: authLoading } = useAuth();
  const { memory, revision } = useActivityListMemory(Boolean(navigationKey));
  const visible = useRetainedPageVisible();
  const services = useFirebaseServices();

  const subscriptionIdsKey = subscriptions ? [...new Set(subscriptions.ids)].sort().join("\u0000") : null;
  const subscriptionReady = subscriptions?.ready ?? true;
  const searchOwnerKey = JSON.stringify([feedSessionKey(memory ?? user), feedSessionKey(services), user?.uid ?? "anonymous", subscriptions?.key ?? null, subscriptionIdsKey]);
  const [searchResultState, setSearchResultState] = useState<(ActivityListSnapshot & { requestKey: string }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreEpoch = useRef<number | null>(null);
  const [failedRequest, setFailedRequest] = useState<string | null>(null);
  const [localKeyword, setSearchedKeyword] = useState("");
  const [localDatePreset, setDatePreset] = useState<DatePreset>("all");
  const searchedKeyword = routeSearch?.keyword ?? localKeyword;
  const datePreset = routeSearch?.datePreset ?? localDatePreset;
  const keywordToken = searchedKeyword.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(Boolean)[0] ?? "";
  const active = !!searchedKeyword;
  const safety = useActivitySafety(user && !user.isAnonymous ? user.uid : null, active);

  const [displayCount, setDisplayCount] = useState(20);
  const [retryCount, setRetryCount] = useState(0);
  const cacheKey = JSON.stringify(["search", searchOwnerKey, scope, scope === "all" || scope === "friends" ? friendRevision : undefined, searchedKeyword, datePreset, navigationKey]);
  const requestKey = JSON.stringify([cacheKey, revision]);
  const error = failedRequest === requestKey;
  const searchEpoch = useRef(0);

  // Server search: keyword + datePreset triggers new fetch
  const search = useCallback((keyword: string, initialDatePreset: DatePreset = "all") => {
    const kw = keyword.trim();
    if (!kw) return;

    searchEpoch.current += 1;
    setSearchedKeyword(kw);
    setDatePreset(initialDatePreset);
    setDisplayCount(20);
    setSearchResultState(null);
    setRetryCount((count) => count + 1);
  }, []);

  const retry = useCallback(() => {
    memory?.forget(cacheKey);
    setRetryCount(count => count + 1);
  }, [memory, cacheKey]);

  // Reset displayCount when filters change
  useEffect(() => {
    setDisplayCount(20);
  }, [searchedKeyword, datePreset]);

  // Re-fetch when keyword or datePreset changes
  useEffect(() => {
    if (!active || authLoading || !subscriptionReady) return;
    let cancelled = false;
    const controller = new AbortController();
    const requestEpoch = ++searchEpoch.current;
    const cleanup = () => { cancelled = true; controller.abort(); searchEpoch.current += 1; };
    const saved = memory?.read(cacheKey);
    if (saved) {
      setSearchResultState({ ...saved, requestKey });
      setDisplayCount(Math.max(20, saved.items.length));
      setFailedRequest(null);
      setLoading(false);
      setLoadingMore(false);
      return cleanup;
    }

    setLoading(true);
    setLoadingMore(false);
    setFailedRequest(null);
    const dateFrom = activityDateFrom(datePreset);
    const loaded = memory?.beginLoad();

    fetchActivitySearchResults(services, keywordToken, dateFrom, scope, undefined, controller.signal)
      .then(page => {
        if (cancelled || searchEpoch.current !== requestEpoch) return;
        const snapshot = { ...page, firstPage: page };
        memory?.save(cacheKey, snapshot, revision);
        setSearchResultState({ ...snapshot, requestKey });
      })
      .catch((err) => {
        if (cancelled || searchEpoch.current !== requestEpoch) return;
        logClientError("useActivitySearch.search", err, { datePreset });
        setSearchResultState(null); setFailedRequest(requestKey);
      })
      .finally(() => {
        loaded?.();
        if (!cancelled && searchEpoch.current === requestEpoch) setLoading(false);
      });

    return () => { cleanup(); loaded?.(); };
  }, [active, authLoading, keywordToken, datePreset, requestKey, retryCount, scope, subscriptionReady, services, memory, cacheKey, revision]);

  const currentSearchResultState = active && !authLoading && subscriptionReady && searchResultState?.requestKey === requestKey
    ? searchResultState : null;
  const searchExpiresAt = currentSearchResultState?.expiresAt;
  const restartExpiredSearch = useCallback(() => {
    if (searchExpiresAt === undefined || searchExpiresAt === 0 || searchExpiresAt > Date.now()) return false;
    setSearchResultState(null);
    setDisplayCount(20);
    retry();
    return true;
  }, [searchExpiresAt, retry]);
  useEffect(() => {
    if (memory && visible) restartExpiredSearch();
  }, [memory, visible, restartExpiredSearch]);
  const filterSearchResults = useCallback((items: Activity[]) => items.filter(safety.allows), [safety.allows]);
  const results = useMemo(() => filterSearchResults(currentSearchResultState?.items ?? []), [currentSearchResultState, filterSearchResults]);
  const firstPage = currentSearchResultState?.firstPage;

  const loadMoreServer = useCallback(() => {
    if (!active || loading || error || !currentSearchResultState?.hasMore || loadingMoreEpoch.current === searchEpoch.current) return;
    if (restartExpiredSearch()) return;
    const requestEpoch = searchEpoch.current;
    loadingMoreEpoch.current = requestEpoch;
    setLoadingMore(true);
    const loaded = memory?.beginLoad();
    // A cursor is only valid for the same cutoff as the first page.
    fetchActivitySearchResults(services, keywordToken, currentSearchResultState.from, scope, currentSearchResultState.cursor)
      .then((page) => {
        if (searchEpoch.current !== requestEpoch || (memory && memory.revision() !== revision)) return;
        const snapshot = {
          ...currentSearchResultState,
          ...page,
          items: appendActivities(currentSearchResultState.items, page.items),
          expiresAt: Math.min(currentSearchResultState.expiresAt, page.expiresAt),
        };
        memory?.save(cacheKey, snapshot, revision);
        setSearchResultState(snapshot);
        setDisplayCount((prev) => prev + 20);
      })
      .catch((err) => {
        if (searchEpoch.current !== requestEpoch || (memory && memory.revision() !== revision)) return;
        logClientError("useActivitySearch.loadMore", err, { datePreset });
        if (invalidDiscoveryCursor(err)) {
          memory?.forget(cacheKey);
          setSearchResultState(null);
        }
        setFailedRequest(requestKey);
      })
      .finally(() => {
        loaded?.();
        if (loadingMoreEpoch.current === requestEpoch) loadingMoreEpoch.current = null;
        if (searchEpoch.current === requestEpoch) setLoadingMore(false);
      });
  }, [active, currentSearchResultState, datePreset, error, loading, keywordToken, requestKey, scope, memory, cacheKey, revision, services, restartExpiredSearch]);
  const loadMore = useCallback(() => {
    if (displayCount < results.length) {
      if (!restartExpiredSearch()) setDisplayCount((prev) => prev + 20);
    } else {
      loadMoreServer();
    }
  }, [displayCount, loadMoreServer, results.length, restartExpiredSearch]);
  const hasMore = displayCount < results.length || !!currentSearchResultState?.hasMore;

  const reset = useCallback(() => {
    searchEpoch.current += 1;
    setSearchedKeyword("");
    setDatePreset("all");
    setSearchResultState(null);
    setFailedRequest(null);
  }, []);

  return {
    search,
    datePreset,
    setDatePreset,
    results: results.slice(0, displayCount),
    allResults: results,
    firstPage: firstPage && { results: filterSearchResults(firstPage.items), hasMore: firstPage.hasMore },
    searchedKeyword,
    hasMoreServerResults: !!currentSearchResultState?.hasMore,
    loadingMore,
    totalResults: results.length,
    loading: active && (loading || safety.loading || (!currentSearchResultState && !error && !safety.error)),
    error: active && (error || safety.error),
    retry: () => { safety.retry(); retry(); },
    loadMore,
    loadMoreServer,
    hasMore,
    active,
    reset,
  };
}
