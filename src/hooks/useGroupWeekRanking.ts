import { useCallback, useEffect, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useAuth } from "../contexts/AuthContext";
import { logClientError } from "../services/errorLogger";

import type { GroupAggregationStatus } from "./useGroupRides";

export type GroupWeekMetric = "distance" | "time" | "elevation";
interface Cursor { phase: "scores" | "members"; userId: string; value: number; metric: GroupWeekMetric; weekStartAt: number; revision: number; membershipVersion: number; repairRevision?: string; position?: string }
export interface GroupWeekRankingEntry { userId: string; nickname: string; distance: number; time: number; elevation: number; tss: number }
interface Page {
  entries?: GroupWeekRankingEntry[];
  nextCursor: Cursor | null;
  aggregationStatus?: { ranking: GroupAggregationStatus };
}
interface RankingRequest {
  groupId: string;
  metric: GroupWeekMetric;
  pageSize: number;
  aggregationStatusVersion: 1;
  cursor?: Cursor;
}

export function useGroupWeekRanking(groupId: string | undefined, metric: GroupWeekMetric, accessKey?: string) {
  const { auth, functions, ensureAppCheckReady } = useFirebaseServices();
  const { user } = useAuth(); const uid = user?.uid;
  const [entries, setEntries] = useState<GroupWeekRankingEntry[]>([]);
  const [aggregationStatus, setAggregationStatus] = useState<GroupAggregationStatus>();
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const busy = useRef(false);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    const run = ++generation.current;
    busy.current = false; setAggregationStatus(undefined); setEntries([]); setCursor(null); setError(false); setMoreError(false); setLoadingMore(false);
    if (!groupId || !uid) { setLoading(false); return; }
    setLoading(true);
    const current = () => generation.current === run && auth.currentUser?.uid === uid;
    void (async () => {
      try {
        await ensureAppCheckReady(); if (!current()) return;
        const response = await httpsCallable<RankingRequest, Page>(functions, "getGroupWeekRanking")({ groupId, metric, pageSize: 20, aggregationStatusVersion: 1 });
        if (current()) {
          const status = response.data.aggregationStatus?.ranking;
          setAggregationStatus(status);
          setEntries(status === "pending" ? [] : response.data.entries ?? []);
          setCursor(status === "pending" ? null : response.data.nextCursor);
        }
      } catch (reason) { if (current()) { setError(true); logClientError("useGroupWeekRanking", reason, { groupId }); } }
      finally { if (current()) setLoading(false); }
    })();
    return () => { generation.current++; };
  }, [auth, functions, ensureAppCheckReady, groupId, uid, metric, accessKey, attempt]);
  const loadMore = useCallback(async () => {
    if (!groupId || !uid || !cursor || busy.current) return;
    const run = generation.current; busy.current = true; setLoadingMore(true); setMoreError(false);
    const current = () => generation.current === run && auth.currentUser?.uid === uid;
    try {
      await ensureAppCheckReady(); if (!current()) return;
      const response = await httpsCallable<RankingRequest, Page>(functions, "getGroupWeekRanking")({ groupId, metric, pageSize: 20, aggregationStatusVersion: 1, cursor });
      if (current()) {
        const status = response.data.aggregationStatus?.ranking;
        setAggregationStatus(status);
        const entries = response.data.entries ?? [];
        setEntries(previous => status === "pending" ? [] : [...previous, ...entries.filter(entry => !previous.some(item => item.userId === entry.userId))]);
        setCursor(status === "pending" ? null : response.data.nextCursor);
      }
    } catch (reason) { if (current()) {
      const failure = reason as { code?: string; message?: string } | null;
      const code = failure?.code;
      if ((code === "functions/failed-precondition" || code === "failed-precondition") && failure?.message === "group_ranking_changed") {
        setEntries([]);
        setCursor(null);
        retry();
        return;
      }
      if (["failed-precondition", "functions/failed-precondition", "invalid-argument", "functions/invalid-argument"].includes(code ?? "")) {
        setEntries([]); setCursor(null); setError(true); setMoreError(false);
      } else setMoreError(true);
      logClientError("useGroupWeekRanking.loadMore", reason, { groupId });
    } }
    finally { if (current()) { busy.current = false; setLoadingMore(false); } }
  }, [auth, functions, ensureAppCheckReady, groupId, uid, metric, cursor, retry]);
  return { entries, aggregationStatus, loading, error, moreError, loadingMore, hasMore: cursor !== null, loadMore, retry };
}
