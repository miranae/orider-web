/**
 * 본인 활동 목록의 지표를 정본 `activity_metrics/{id}` 에서 읽는다 (#2458).
 * 화면에 보이는 활동만 묶어 한 번 읽고 폴링·구독하지 않는다. 지표가 없으면 모든 값을 비운다 —
 * 활동 문서의 원본 요약값과 섞지 않는다.
 */
import { useEffect, useState } from "react";
import { doc, getDoc, type Firestore } from "firebase/firestore";
import type { Activity, ActivitySummary } from "@shared/types";
import { resolveDuration } from "@shared/analysis/activityDuration";
import type { ActivityMetrics } from "@shared/types/activity-metrics";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import {
  ACTIVITY_DERIVED_DOCUMENT_CACHE_TTL_MS,
  getCachedActivityDerivedDocument,
  prepareActivityDerivedDocumentCacheOwner,
  setCachedActivityDerivedDocument,
} from "../features/fitness/activityDerivedDocumentCache";
import { activityDerivedDocumentRevision } from "../features/fitness/derivedDocumentReadAttempts";
import { logClientError } from "../services/errorLogger";
import { savedActivityMetricsState, savedActivitySummary } from "../services/savedActivityMetrics";
import type { ActivityMetricsDoc } from "./useActivityMetrics";

const EMPTY_SUMMARY = savedActivitySummary({} as ActivityMetricsDoc);
/** 읽는 중이거나 지표가 없던 활동을 다시 읽지 않기 위한 기록. 값이 있는 문서는 파생 문서 캐시에도 남는다. */
const reads = new Map<string, { at: number; summary: Promise<ActivitySummary> }>();

export function clearStoredActivitySummaryReads(): void {
  reads.clear();
}

const summaryOf = (raw: Record<string, unknown> | null): ActivitySummary | null => {
  const { metrics } = savedActivityMetricsState(raw);
  return metrics ? savedActivitySummary(metrics) : null;
};

function readSummary(firestore: Firestore, uid: string, activity: Activity, key: string): Promise<ActivitySummary> {
  const revision = activityDerivedDocumentRevision(activity);
  const cached = getCachedActivityDerivedDocument(uid, "metrics", activity.id, revision);
  if (cached) return Promise.resolve(summaryOf(cached as unknown as Record<string, unknown>) ?? EMPTY_SUMMARY);
  const previous = reads.get(key);
  if (previous && Date.now() - previous.at < ACTIVITY_DERIVED_DOCUMENT_CACHE_TTL_MS) return previous.summary;
  const summary = (async () => {
    try {
      const snapshot = await getDoc(doc(firestore, "activity_metrics", activity.id));
      const raw = snapshot.exists() ? snapshot.data() : null;
      const value = summaryOf(raw);
      if (value) setCachedActivityDerivedDocument(uid, "metrics", activity.id, revision, raw as unknown as ActivityMetrics);
      return value ?? EMPTY_SUMMARY;
    } catch (error) {
      // 실패는 기억하지 않는다 — 다음에 화면에 다시 보일 때 읽는다.
      reads.delete(key);
      logClientError("useStoredActivitySummaries", error, { activityId: activity.id });
      return EMPTY_SUMMARY;
    }
  })();
  reads.set(key, { at: Date.now(), summary });
  return summary;
}

/**
 * @param visible 화면에 지금 그리는 활동. 본인 활동만 읽는다(정본 지표는 소유자 전용).
 * @returns 활동의 저장 지표 요약. 아직 없거나 읽는 중이면 값이 모두 비어 있다.
 */
export function useStoredActivitySummaries(visible: readonly Activity[]): (activity: Activity) => ActivitySummary {
  const { firestore } = useFirebaseServices();
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const [loaded, setLoaded] = useState<ReadonlyMap<string, ActivitySummary>>(() => new Map());
  const keyOf = (activity: Activity) => JSON.stringify([uid, activity.id, activityDerivedDocumentRevision(activity)]);
  const owned = uid ? visible.filter(activity => activity.userId === uid) : [];
  const signature = JSON.stringify(owned.map(keyOf));

  useEffect(() => {
    if (!uid || owned.length === 0) return;
    let active = true;
    prepareActivityDerivedDocumentCacheOwner(uid);
    void Promise.all(owned.map(async activity => {
      const key = keyOf(activity);
      return [key, await readSummary(firestore, uid, activity, key)] as const;
    })).then(entries => {
      if (active) setLoaded(previous => new Map([...previous, ...entries]));
    });
    return () => { active = false; };
    // signature 가 계정·활동·revision 을 모두 담는다.
  }, [signature, firestore]);

  return activity => loaded.get(keyOf(activity)) ?? EMPTY_SUMMARY;
}

/** 저장 지표의 표시 시간(초). 카드와 같은 선택 규칙을 쓰고, 값이 없으면 null. */
export function storedDurationSeconds(summary: ActivitySummary): number | null {
  const ms = resolveDuration(summary).displayMs;
  return ms != null && Number.isFinite(ms) ? ms / 1000 : null;
}
