import { useCallback, useEffect, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useAuth } from "../contexts/AuthContext";
import { logClientError } from "../services/errorLogger";

export interface GroupRideActivity {
  id: string;
  userId: string;
  nickname: string;
  profileImage: string | null;
  startTime: number;
  summary: {
    distance: number;
    ridingTimeMillis: number;
    elevationGain: number;
    relativeEffort: number | null;
  };
}

export interface GroupRideSummary {
  groupRideId: string;
  activities: GroupRideActivity[];
  startTime: number;
  participantCount: number;
  totalDistance: number;
  averageRidingTimeMillis?: number;
  averageElevationGain?: number;
}

export type GroupAggregationStatus = "ready" | "partial" | "pending";
interface RideAggregationStatus {
  rides: GroupAggregationStatus;
  lifetime?: GroupAggregationStatus;
  month?: GroupAggregationStatus;
  week?: GroupAggregationStatus;
  activeMembers?: GroupAggregationStatus;
  members?: Record<string, GroupAggregationStatus>;
}
export interface GroupRideCursor {
  startTime: number;
  groupRideId: string;
  repairRevision?: string;
  position?: string;
}
export interface GroupWeekStats {
  totalDistance: number;
  totalTime: number;
  totalElevation: number;
  rideCount: number;
  activeMembers: number;
}
export interface GroupMemberWeekStat { distance: number; elevation: number; time: number; tss: number }

export interface MemberRideStat {
  distance: number;
  rideCount: number;
  lastActivityAt: number;
}

interface RideStatsResponse {
  rides?: GroupRideSummary[];
  aggregationStatus?: RideAggregationStatus;
  memberStats?: Record<string, MemberRideStat>;
  computedAt: number;
  cached: boolean;
  aggregate?: AvailableAggregate;
  nextCursor?: GroupRideCursor | null;
  weeklyStats?: Partial<GroupWeekStats>;
  memberWeekStats?: Record<string, GroupMemberWeekStat>;
}

export interface GroupRideAggregate {
  monthKey: string;
  monthlyDistance: number;
  lifetimeDistance: number;
  lifetimeRideCount: number;
  longestRideDistance: number;
}

type AvailableAggregate = Pick<GroupRideAggregate, "monthKey"> & Partial<GroupRideAggregate>;

export function normalizeGroupRideAggregate(
  value: unknown, status?: RideAggregationStatus,
): AvailableAggregate | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (typeof data.monthKey !== "string" || !/^\d{4}-\d{2}$/.test(data.monthKey)) return null;

  const aggregate: AvailableAggregate = { monthKey: data.monthKey };
  const fields = {
    monthlyDistance: status?.month,
    lifetimeDistance: status?.lifetime,
    lifetimeRideCount: status?.lifetime,
    longestRideDistance: status?.lifetime,
  } as const;
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    if (fields[key] === "pending" || fields[key] === "partial") continue;
    const number = data[key];
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0) return null;
    aggregate[key] = number;
  }
  return aggregate;
}

export function useGroupRideStats(groupId: string | undefined, accessKey?: string, requestedMemberIds: string[] = []) {
  const { auth, ensureAppCheckReady, functions } = useFirebaseServices();
  const { user } = useAuth();
  const uid = user?.uid;
  const memberIdsKey = JSON.stringify(requestedMemberIds);
  const [rides, setRides] = useState<GroupRideSummary[]>([]);
  const [memberStats, setMemberStats] = useState<Record<string, MemberRideStat>>({});
  const [loading, setLoading] = useState(true);
  const [aggregate, setAggregate] = useState<AvailableAggregate | null>(null);
  const [weeklyStats, setWeeklyStats] = useState<Partial<GroupWeekStats> | null>(null);
  const [memberWeekStats, setMemberWeekStats] = useState<Record<string, GroupMemberWeekStat> | null>(null);
  const [aggregationStatus, setAggregationStatus] = useState<RideAggregationStatus>();
  const [nextCursor, setNextCursor] = useState<GroupRideCursor | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<"unavailable" | "failed" | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<"unavailable" | "failed" | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const generation = useRef(0);
  const pageInFlight = useRef(false);
  const retry = useCallback(() => setRetryKey((key) => key + 1), []);

  const loadMore = useCallback(async () => {
    if (!uid || !groupId || !nextCursor || pageInFlight.current) return;
    pageInFlight.current = true;
    const requestedGeneration = generation.current;
    const isCurrent = () => generation.current === requestedGeneration && auth.currentUser?.uid === uid;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      await ensureAppCheckReady();
      if (!isCurrent()) return;
      const fn = httpsCallable<{ groupId: string; pageSize: number; cursor: GroupRideCursor; pageOnly: true; aggregationStatusVersion: 1 }, RideStatsResponse>(functions, "getGroupRideStats");
      const { data } = await fn({ groupId, pageSize: 20, cursor: nextCursor, pageOnly: true, aggregationStatusVersion: 1 });
      if (!isCurrent()) return;
      const status = data.aggregationStatus?.rides;
      if (status) setAggregationStatus(previous => ({ ...previous, rides: status }));
      if (status === "pending") {
        setRides([]);
        setNextCursor(null);
        return;
      }
      setRides((previous) => {
        const existing = new Set(previous.map((ride) => ride.groupRideId));
        return [...previous, ...(data.rides ?? []).filter((ride) => !existing.has(ride.groupRideId))];
      });
      setNextCursor(data.nextCursor ?? null);
    } catch (error) {
      if (isCurrent()) {
        const failure = error as { code?: string; message?: string } | null;
        const code = failure?.code;
        if ((code === "functions/failed-precondition" || code === "failed-precondition") && failure?.message === "group_rides_changed") {
          setRides([]);
          setNextCursor(null);
          retry();
          return;
        }
        setLoadMoreError(code === "functions/unavailable" || code === "unavailable" ? "unavailable" : "failed");
        logClientError("useGroupRideStats.loadMore", error, { groupId });
      }
    } finally {
      if (isCurrent()) { pageInFlight.current = false; setLoadingMore(false); }
    }
  }, [auth, ensureAppCheckReady, functions, groupId, nextCursor, retry, uid]);

  useEffect(() => {
    generation.current += 1;
    pageInFlight.current = false;
    setAggregationStatus(undefined);
    setError(null);
    setLoadMoreError(null);
    if (!groupId || !uid) {
      setRides([]);
      setMemberStats({});
      setLoading(false);
      setLoadingMore(false);
      setAggregate(null);
      setWeeklyStats(null);
      setMemberWeekStats(null);
      setNextCursor(null);
      return;
    }

    let cancelled = false;
    const isCurrent = () => !cancelled && auth.currentUser?.uid === uid;
    setLoading(true);
    setLoadingMore(false);
    setRides([]);
    setMemberStats({});
    setAggregate(null);
    setWeeklyStats(null);
    setMemberWeekStats(null);
    setNextCursor(null);

    (async () => {
      try {
        await ensureAppCheckReady();
        if (!isCurrent()) return;
        const fn = httpsCallable<{ groupId: string; pageSize: number; targetedReadsVersion: 1; aggregationStatusVersion: 1; memberIds?: string[] }, RideStatsResponse>(functions, "getGroupRideStats");
        const { data } = await fn({ groupId, pageSize: 20, targetedReadsVersion: 1, aggregationStatusVersion: 1, ...(memberIdsKey !== "[]" ? { memberIds: JSON.parse(memberIdsKey) as string[] } : {}) });
        if (!isCurrent()) return;
        setAggregationStatus(data.aggregationStatus);
        setRides(data.aggregationStatus?.rides === "pending" ? [] : data.rides ?? []);
        setMemberStats(data.memberStats ?? {});
        setAggregate(normalizeGroupRideAggregate(data.aggregate, data.aggregationStatus));
        setWeeklyStats(data.weeklyStats ?? null);
        setMemberWeekStats(data.memberWeekStats ?? null);
        setNextCursor(data.aggregationStatus?.rides === "pending" ? null : data.nextCursor ?? null);
      } catch (err) {
        if (!isCurrent()) return;
        setRides([]);
        setMemberStats({});
        setAggregate(null);
        setWeeklyStats(null);
        setMemberWeekStats(null);
        setNextCursor(null);
        const code = (err as { code?: string } | null)?.code;
        setError(code === "functions/unavailable" || code === "unavailable" ? "unavailable" : "failed");
        if (code !== "functions/permission-denied" && code !== "permission-denied") {
          logClientError("useGroupRideStats", err, { groupId });
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      generation.current += 1;
    };
  }, [auth, ensureAppCheckReady, functions, groupId, retryKey, uid, accessKey, memberIdsKey]);

  return { rides, memberStats, aggregate, weeklyStats, memberWeekStats, aggregationStatus, loading, loadingMore, error, loadMoreError, retry, hasMore: nextCursor !== null, loadMore };
}
