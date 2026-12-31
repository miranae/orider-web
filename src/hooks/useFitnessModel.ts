import { calendarLoadDays } from "../features/trainingHub/trainingHubInsights";
import { aggregateWindowPowerCurve } from "../features/fitness/fitnessPageUtils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { describePmcHistory, hasFitnessLoadLifecycle, hasNoLoadRecord, isFitnessInputInvalidated, pmcHistoryDeadline } from "../features/fitness/pmcHistory";
import {
  FITNESS_TIMESERIES_SCHEMA_VERSION,
  type FitnessTimeseriesDoc,
  type TimeseriesDiscipline,
} from "@shared/types/fitness-timeseries";
import { collection, doc, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";

import type { Activity } from "@shared/types";
import type { Goal, FitnessProjection } from "@shared/types/goal";
import type { MilestoneId } from "@shared/types/milestone";
import { resolveBikeThresholdDecision } from "@shared/training/bikeThresholdDecision";
import { deriveEstimatedFtpProgression } from "@shared/training/ftpProgression";
import { hasDefinitiveRiderProfile } from "@shared/training/pdcRiderGate";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useToast } from "../contexts/ToastContext";
import type { FitnessZoneEvidence } from "../features/fitness/components/FitnessZoneDistributions";
import { aggregateRecentZoneSeconds } from "../features/fitness/mobileFitnessMetrics";
import {
  authoritativeCombinedLoad,
  buildRunEvidence,
  computeCyclingAbility,
} from "../features/fitness/multisportPerformance";
import {
  buildCanonicalRiderFitnessView,
  cyclingAbilityFromCanonicalRider,
} from "../features/fitness/riderInsightParity";
import { buildWindowSwimEvidence, computeWindowLoadFocus, filterFitnessActivityWindowEntries, fitnessWindowMetrics } from "../features/fitness/fitnessActivityWindow";
import {
  makeDurationLabel,
  secToMmss,
  type RangeOption,
} from "../features/fitness/fitnessPageUtils";
import type { MobileFitnessData } from "../components/mobile/MobileFitnessPage";
import { useCoachRiderInsight } from "./useCoachRiderInsight";
import { useConsistencyStreak } from "./useConsistencyStreak";
import { useFitnessClock } from "./useFitnessClock";
import { useFitnessTimeseries } from "./useFitnessTimeseries";
import { useFreshTraining } from "./useFreshTraining";
import { useFtpHistory } from "./useFtpHistory";
import { useMilestones } from "./useMilestones";
import { useMobile } from "./useMobile";
import { usePdc } from "./usePdc";
import { useFitnessCurves } from "../features/fitness/useFitnessCurves";
import { useRunRecords } from "./useRunRecords";
import { useUserFitness } from "./useUserFitness";
import { filterByDiscipline, type Discipline } from "../utils/disciplineFilter";
import { toLocalDate } from "../utils/dateUtils";
import { addFitnessDateKeyDays, fitnessDateKeyFor, fitnessDateKeyTimezoneAt, fitnessTodayKey, type FitnessDateKeyBasis } from "@shared/training/dateKey";
import {
  aggregateDailyLoad,
  ATL_DAYS,
  calculateFitness,
  CTL_DAYS,
  type ActivityLoadEntry,
  type DailyLoad,
  type FitnessPoint,
} from "../utils/fitnessMetrics";
import { acceptedActivityLoad } from "@shared/training/acceptedActivityLoad";
import { acceptedTrainingActivities } from "../utils/estimateTSS";
import { logClientError } from "../services/errorLogger";
import { readSufficiencyField } from "../services/sufficiencyContract";
import { useBikeFtpDecision } from "./useBikeFtpDecision";
import { useCanonicalFitnessSummary } from "./useCanonicalFitnessSummary";
import { getRuntimeConfig } from "../services/runtimeConfig";
import { acceptBikeThresholdDecision } from "../services/bikeFtpDecisionClient";
import {
  clearTrainingSurfaceCache,
  getTrainingSurfaceCache,
  prepareTrainingSurfaceCacheOwner,
  setTrainingSurfaceCache,
} from "../embedded/trainingSurfaceCache";

export function resolveFitnessDiscipline(value: string | null | undefined): Discipline {
  return value === "bike" || value === "run" || value === "swim" || value === "tri"
    ? value
    : "bike";
}

export interface TriDisciplineFitness {
  fitness: FitnessPoint[];
  weeklyTSS: number | null;
  canonical: boolean;
  /** canonical 일 때 그 종목 정본의 loadSnapshot.dateKeyBasis (없으면 UTC). */
  dateKeyBasis?: FitnessDateKeyBasis;
  dailyData?: DailyLoad[];
  unknownCount?: number;
  weeklyUnknownCount?: number;
  hasKnownWeeklyLoad?: boolean;
}

export type TriFitnessBreakdown = Record<TimeseriesDiscipline, TriDisciplineFitness>;

export function normalizeFitnessRange(
  discipline: Discipline,
  range: RangeOption | 42,
): RangeOption | 42 {
  if (discipline === "tri" && range === 30) return 90;
  return discipline !== "tri" && range === 42 ? 90 : range;
}

export interface TriFitnessTimelinePoint {
  date: string;
  bike: FitnessPoint | null;
  run: FitnessPoint | null;
  swim: FitnessPoint | null;
  integrated: FitnessPoint;
}

export function buildTriFitnessTimeline(breakdown: TriFitnessBreakdown): TriFitnessTimelinePoint[] {
  const disciplines = ["bike", "run", "swim"] as const;
  const dayMs = 24 * 60 * 60 * 1000;
  const ctlDecay = 1 - 1 / CTL_DAYS;
  const atlDecay = 1 - 1 / ATL_DAYS;
  const round1 = (value: number) => Math.round(value * 10) / 10;
  const dates = Array.from(new Set(
    disciplines.flatMap((discipline) => breakdown[discipline].fitness.map((point) => point.date)),
  )).sort();
  const pointsByDiscipline = {
    bike: new Map(breakdown.bike.fitness.map((point) => [point.date, point])),
    run: new Map(breakdown.run.fitness.map((point) => [point.date, point])),
    swim: new Map(breakdown.swim.fitness.map((point) => [point.date, point])),
  };
  const previous: Record<TimeseriesDiscipline, { date: string; ctl: number; atl: number } | null> = {
    bike: null,
    run: null,
    swim: null,
  };
  return dates.map((date) => {
    const resolved = Object.fromEntries(disciplines.map((discipline) => {
      const exact = pointsByDiscipline[discipline].get(date);
      let point: FitnessPoint | null = exact ?? null;
      if (!exact && previous[discipline]) {
        const elapsedDays = Math.max(0, Math.round(
          (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${previous[discipline]!.date}T00:00:00Z`)) / dayMs,
        ));
        const ctl = previous[discipline]!.ctl * Math.pow(ctlDecay, elapsedDays);
        const atl = previous[discipline]!.atl * Math.pow(atlDecay, elapsedDays);
        point = {
          date,
          ctl: round1(ctl),
          atl: round1(atl),
          tsb: round1(ctl - atl),
          dailyLoad: 0,
        };
        previous[discipline] = { date, ctl, atl };
      } else if (exact) {
        previous[discipline] = { date, ctl: exact.ctl, atl: exact.atl };
      }
      return [discipline, point];
    })) as Record<TimeseriesDiscipline, FitnessPoint | null>;
    const ctl = disciplines.reduce((sum, discipline) => sum + (resolved[discipline]?.ctl ?? 0), 0);
    const atl = disciplines.reduce((sum, discipline) => sum + (resolved[discipline]?.atl ?? 0), 0);
    const dailyLoad = disciplines.reduce((sum, discipline) => sum + (resolved[discipline]?.dailyLoad ?? 0), 0);
    return {
      date,
      ...resolved,
      integrated: {
        date,
        ctl: round1(ctl),
        atl: round1(atl),
        tsb: round1(ctl - atl),
        dailyLoad,
      },
    };
  });
}

function hasModernFitnessContract(timeseries: FitnessTimeseriesDoc | null): boolean {
  return timeseries !== null && ("loadSnapshot" in timeseries || "pmc" in timeseries || "inputInvalidatedAt" in timeseries);
}

function isCanonicalTimeseries(
  timeseries: FitnessTimeseriesDoc | null,
  discipline: TimeseriesDiscipline,
): boolean {
  if (!timeseries
    || !Array.isArray(timeseries.points)
    || timeseries.schemaVersion !== FITNESS_TIMESERIES_SCHEMA_VERSION
    || timeseries.discipline !== discipline
    || timeseries.pointCount !== timeseries.points.length) return false;
  if (hasModernFitnessContract(timeseries) && !hasFitnessLoadLifecycle(timeseries)) return false;
  if (timeseries.points.length === 0) {
    return timeseries.startDate === null && timeseries.endDate === null;
  }
  const orderedFinitePoints = (timeseries.points as unknown[]).every((candidate, index, points) => {
    if (typeof candidate !== "object" || candidate === null) return false;
    const point = candidate as Partial<FitnessPoint>;
    const previousPoint = points[index - 1] as Partial<FitnessPoint> | undefined;
    return typeof point.date === "string"
      && /^\d{4}-\d{2}-\d{2}$/.test(point.date)
      && (index === 0 || (typeof previousPoint?.date === "string" && previousPoint.date < point.date))
      && [point.ctl, point.atl, point.tsb, point.dailyLoad].every(Number.isFinite);
  });
  return orderedFinitePoints
    && timeseries.startDate === timeseries.points[0]?.date
    && timeseries.endDate === timeseries.points[timeseries.points.length - 1]?.date;
}

function calculateClientFitness(
  activities: Activity[],
  discipline: TimeseriesDiscipline,
  ftp?: number,
): { fitnessData: FitnessPoint[]; dailyData: DailyLoad[] } {
  const disciplineActivities = filterByDiscipline(acceptedTrainingActivities(activities, ftp), discipline);
  if (disciplineActivities.length === 0) return { fitnessData: [], dailyData: [] };
  const entries: ActivityLoadEntry[] = [];
  const unknownByDate = new Map<string, number>();
  for (const activity of disciplineActivities) {
    const load = acceptedActivityLoad(activity as unknown as Record<string, unknown>, discipline, ftp);
    if (!load.known) {
      const date = toLocalDate(activity.startTime);
      unknownByDate.set(date, (unknownByDate.get(date) ?? 0) + 1);
      continue;
    }
    entries.push({ date: toLocalDate(activity.startTime), load: load.value,
      source: load.source === "trimp" ? "trimp" : load.source === "time" ? "time" : "tss" });
  }
  entries.sort((left, right) => left.date.localeCompare(right.date));
  const today = toLocalDate(Date.now());
  const startDate = disciplineActivities.reduce((first, activity) => {
    const date = toLocalDate(activity.startTime);
    return date < first ? date : first;
  }, today);
  const dailyData = aggregateDailyLoad(entries, startDate, today).map(day => ({
    ...day, unknownCount: unknownByDate.get(day.date) ?? 0,
  }));
  // 확인된 부분합계는 보존하지만 불완전한 입력으로 PMC를 확정하지 않는다.
  return { fitnessData: unknownByDate.size ? [] : calculateFitness(dailyData), dailyData };
}

export function useFitnessModel(
  sportParam: string | null | undefined,
  options: { enableCoachRiderInsight?: boolean; decisionId?: string | null; active?: boolean } = {},
) {
  const subscriptionActive = options.active ?? true;
  const { t, i18n } = useTranslation("fitness");
  const durationLabel = makeDurationLabel(t);
  const { user, profile } = useAuth();
  const canonicalFitness = useCanonicalFitnessSummary("fitnessSummary", subscriptionActive);
  const canonicalPending = canonicalFitness.rolloutState === "pending";
  const canonicalActive = canonicalFitness.rolloutState === "on";
  const services = useFirebaseServices();
  const { firestore } = services;
  const discipline = resolveFitnessDiscipline(sportParam);
  const ftpHistoryControls = useFtpHistory(user?.uid, subscriptionActive && discipline === "bike");
  const { showToast } = useToast();
  const { entries: ftpHistory } = ftpHistoryControls;
  const [range, setRange] = useState<RangeOption | 42>(90);
  const normalizedRange = normalizeFitnessRange(discipline, range);
  const activityQueryRange = discipline === "tri" ? 365 : normalizedRange;
  const cacheLocale = options.enableCoachRiderInsight === false
    ? (i18n.resolvedLanguage ?? i18n.language)
    : null;
  const cacheKey = user && cacheLocale
    ? {
      uid: user.uid,
      surface: "fitness" as const,
      sport: discipline,
      locale: cacheLocale,
      range: activityQueryRange,
    }
    : null;
  const [initialCache] = useState(() => cacheKey
    && prepareTrainingSurfaceCacheOwner(user!.uid, user!.isAnonymous === true)
    ? getTrainingSurfaceCache<{ activities: Activity[] }>(cacheKey)
    : null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  // 코치의 활동 구독은 종목을 걸러내지 않는다. 같은 기간은 유지하고 종목별 캐시만 구분한다.
  const activityCacheSport = cacheLocale ? discipline : null;
  const activityDataKey = user
    ? `${user.uid}\u0000${activityCacheSport}\u0000${cacheLocale ?? "uncached"}\u0000${activityQueryRange}`
    : null;
  const [activityState, setActivityState] = useState<{ key: string | null; items: Activity[] }>({
    key: activityDataKey,
    items: initialCache?.activities ?? [],
  });
  const loadedActivityKey = useRef<string | null>(null);
  const activityOwnerKey = useRef(activityDataKey);
  const activities = canonicalPending
    ? []
    : activityState.key === activityDataKey ? activityState.items : [];
  const disciplineActivities = useMemo(
    () => discipline === "tri" ? activities : filterByDiscipline(activities, discipline),
    [activities, discipline],
  );
  const { fitness: userFitness } = useUserFitness(!!user, subscriptionActive);
  const latestActivityStart = activities.reduce((latest, activity) => Math.max(latest, activity.startTime), 0);
  const activityRefreshKey = `${activities.length}:${latestActivityStart}`;
  const fitnessClock = useFitnessClock(userFitness?.updatedAt, activityRefreshKey, subscriptionActive);
  const [loading, setLoading] = useState(initialCache === null);
  const [cacheHit, setCacheHit] = useState(initialCache !== null);
  const [freshLoaded, setFreshLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeGoalState, setActiveGoal] = useState<Goal | null>(null);
  const [projectionState, setProjection] = useState<FitnessProjection | null>(null);
  const [, setGoalQueryDone] = useState(false);
  const currentGoalOwnerKey = user && discipline !== "tri" ? `${user.uid}:${discipline}` : null;
  const goalOwnerKey = useRef(currentGoalOwnerKey);
  const activeGoal = goalOwnerKey.current === currentGoalOwnerKey ? activeGoalState : null;
  const projection = goalOwnerKey.current === currentGoalOwnerKey ? projectionState : null;
  const isMobile = useMobile();
  // 충분도 블록은 PDC 와 같은 문서에 서버가 함께 쓴다(값 없는 PDC 포함). 없으면 null — 기존 표시 유지.
  const { pdc: persistedPdc, sufficiency: persistedPdcSufficiency } = usePdc(user?.uid, subscriptionActive);
  const sourcePdcSufficiency = canonicalActive ? canonicalFitness.sufficiency?.pdcBike ?? persistedPdcSufficiency : persistedPdcSufficiency;
  const { run: runPaceCurve, swim: swimCssCurve, activityWindow, activityWindowLoaded, activityWindowError } = useFitnessCurves(user?.uid, subscriptionActive, true);
  // owner가 완전하다고 선언한 사용 종목 문맥을 정적으로 선택한다. 상태·요건을 다시 판정하지 않는다.
  const showBikeEvidence = !(activityWindow?.sportContext?.complete && activityWindow.sportContext.usedSports.length > 0
    && !activityWindow.sportContext.usedSports.includes("bike"));
  const pdc = showBikeEvidence ? persistedPdc : null;
  const pdcSufficiency = showBikeEvidence ? sourcePdcSufficiency : null;
  // 잘린 윈도의 부분합계를 전체 합계처럼 표시하지 않는다.
  const completeActivityWindow = activityWindow !== null && activityWindow !== undefined && !activityWindow.truncated;
  const windowEntries = useMemo(() => completeActivityWindow
    ? filterFitnessActivityWindowEntries(activityWindow!.entries, "tri", fitnessClock) : [],
  [activityWindow, completeActivityWindow, fitnessClock]);
  const selectedWindowEntries = useMemo(() => filterFitnessActivityWindowEntries(windowEntries, discipline, fitnessClock),
    [discipline, fitnessClock, windowEntries]);
  const zoneActivities = useMemo(() => selectedWindowEntries.map(entry => ({ id: entry.activityId, startTime: entry.startTime })), [selectedWindowEntries]);
  const metricsMap = useMemo(() => fitnessWindowMetrics(windowEntries), [windowEntries]);
  const derivedMetricsSettled = activityWindowLoaded ?? false;
  const derivedMetricsError = (activityWindowLoaded === true && activityWindow == null)
    || activityWindowError === true || activityWindow?.truncated === true;
  // 다음 라이드 FTP 브리핑(#837) — 결정 문서를 구독하고 수락만 수행한다.
  // 임베드 표면은 decisionId 를 넘기지 않아 딥링크로 특정 결정을 열지 않는다.
  const {
    decision: bikeFtpDecision,
    receipt: bikeFtpReceipt,
    deviceReceipts: bikeFtpDeviceReceipts,
  } = useBikeFtpDecision({
    uid: user?.uid,
    decisionId: options.decisionId ?? null,
    enabled: discipline === "bike",
    active: subscriptionActive,
  });
  const riderInsightEnabled = options.enableCoachRiderInsight !== false
    && getRuntimeConfig().coachRiderInsightEnabled === true
    && discipline === "bike";
  const { insight: coachRiderInsight } = useCoachRiderInsight(user?.uid, riderInsightEnabled);
  // 연속 기록은 이미 읽은 체력 기간 활동으로 계산한다 — 기간이 연속 기록 기간(97일)을 덮을 때만.
  // 예전에는 화면을 열 때마다 최근 등록 200건을 따로 읽었다 (#1028).
  const streakPreload = useMemo(() => ({
    activities,
    coversSinceMs: Date.now() - (activityQueryRange + 42) * 24 * 60 * 60 * 1000,
    ready: !canonicalPending && !loading && activityState.key === activityDataKey,
  }), [activities, activityQueryRange, canonicalPending, loading, activityState.key, activityDataKey]);
  const { summary: consistencyStreak } = useConsistencyStreak(user?.uid, streakPreload, subscriptionActive);
  useEffect(() => {
    if (normalizedRange !== range) setRange(normalizedRange);
  }, [normalizedRange, range]);

  const canonicalFtpW = profile?.ftp ?? null;
  const thresholdDecision = useMemo(
    () => resolveBikeThresholdDecision(canonicalFtpW, pdc),
    [canonicalFtpW, pdc],
  );

  async function acceptFtpDecision() {
    if (!user || !bikeFtpDecision || decisionBusy) return;
    setDecisionBusy(true);
    try {
      await acceptBikeThresholdDecision(user.uid, bikeFtpDecision, services);
      showToast(t("ftpDecision.accepted"));
    } catch (acceptError) {
      logClientError("useFitnessModel.acceptBikeThresholdDecision", acceptError, {
        decisionId: bikeFtpDecision.decisionId,
      });
      showToast(t("ftpDecision.acceptFailed"), "error");
    } finally {
      setDecisionBusy(false);
    }
  }

  const { run: runRecords } = useRunRecords(discipline === "run", subscriptionActive);
  const { achieved: milestones, markCelebrated } = useMilestones(discipline === "run", subscriptionActive);
  const [dismissedMilestones, setDismissedMilestones] = useState<ReadonlySet<MilestoneId>>(new Set());
  const pendingMilestone = useMemo(() => {
    for (const milestone of milestones.values()) {
      if (!milestone.celebrated && !dismissedMilestones.has(milestone.id)) return milestone.id;
    }
    return null;
  }, [dismissedMilestones, milestones]);

  const { revalidating, justRecomputed } = useFreshTraining(
    discipline,
    false,
    subscriptionActive,
  );
  const projUnsubRef = useRef<(() => void) | null>(null);
  const projectionGoalIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (activityOwnerKey.current !== activityDataKey) {
      activityOwnerKey.current = activityDataKey;
      loadedActivityKey.current = null;
      setActivityState({ key: activityDataKey, items: [] });
    }
    if (!user) {
      clearTrainingSurfaceCache();
      setActivityState({ key: null, items: [] });
      setLoading(false);
      setCacheHit(false);
      setFreshLoaded(true);
      return undefined;
    }
    if (canonicalPending) {
      // 판정 전에는 legacy 계산 입력도 canonical API도 시작하지 않는다.
      setActivityState({ key: activityDataKey, items: [] });
      setLoading(true);
      setCacheHit(false);
      setFreshLoaded(false);
      setError(null);
      return undefined;
    }
    prepareTrainingSurfaceCacheOwner(user.uid, user.isAnonymous === true);
    if (!subscriptionActive) {
      setActivityState((previous) => previous.key === activityDataKey ? previous : { key: activityDataKey, items: [] });
      return;
    }
    const uid = user.uid;
    let active = true;
    const nextCacheKey = cacheLocale && activityCacheSport
      ? {
        uid,
        surface: "fitness" as const,
        sport: activityCacheSport,
        locale: cacheLocale,
        range: activityQueryRange,
      }
      : null;
    const cacheEnabled = nextCacheKey !== null
      && prepareTrainingSurfaceCacheOwner(uid, user.isAnonymous === true);
    const cached = cacheEnabled
      ? getTrainingSurfaceCache<{ activities: Activity[] }>(nextCacheKey)
      : null;
    const retaining = loadedActivityKey.current === activityDataKey;
    if (cached !== null) loadedActivityKey.current = activityDataKey;
    setActivityState((previous) => previous.key === activityDataKey && retaining ? previous : { key: activityDataKey, items: cached?.activities ?? [] });
    setError(null);
    setLoading(!retaining && cached === null);
    setCacheHit(cached !== null);
    setFreshLoaded(false);
    const cutoff = Date.now() - (activityQueryRange + 42) * 24 * 60 * 60 * 1000;
    const activitiesQuery = query(
      collection(firestore, "activities"),
      where("userId", "==", uid),
      where("deletedAt", "==", null),
      where("startTime", ">=", cutoff),
      orderBy("startTime", "asc"),
    );
    const unsubscribe = onSnapshot(
      activitiesQuery,
      (snapshot) => {
        if (!active) return;
        try {
          const items = snapshot.docs
            .map((entry) => {
              // Web SDK는 필드 projection을 지원하지 않는다. 범위 조회는 유지하고
              // 큰 경로/thumbnail은 상태와 계정별 메모리 캐시에 보관하지 않는다.
              const data = entry.data();
              const fields = ["userId", "type", "startTime", "endTime", "summary", "name", "source", "deletedAt",
                "serverDerivedLoad", "tss", "ftp", "intensityFactor", "weightedAvgPower", "localSessionId", "stravaActivityId", "stravaTwinActivityId"];
              return { id: entry.id, ...Object.fromEntries(fields.filter(key => key in data).map(key => [key, data[key]])) } as Activity;
            })
            .filter((activity) => activity.userId === uid);
          loadedActivityKey.current = activityDataKey;
          setActivityState({ key: activityDataKey, items });
          setLoading(false);
          setFreshLoaded(true);
          if (cacheEnabled) setTrainingSurfaceCache(nextCacheKey, { activities: items });
        } catch (snapshotError) {
          logClientError("FitnessPage.activitiesSnapshot", snapshotError, { range: activityQueryRange });
          if (cached === null && !retaining) {
            setError(snapshotError instanceof Error ? snapshotError.message : t("error.loadFailed"));
          }
          setLoading(false);
          setFreshLoaded(cached === null && !retaining);
        }
      },
      (subscriptionError) => {
        if (!active) return;
        logClientError("FitnessPage.activitiesSubscription", subscriptionError, { range: activityQueryRange });
        if (cached === null && !retaining) setError(t("error.loadFailed"));
        setLoading(false);
        setFreshLoaded(cached === null && !retaining);
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [activityDataKey, activityQueryRange, cacheLocale, canonicalPending, activityCacheSport, firestore, reloadKey, subscriptionActive, t, user]);

  const retryLoad = useCallback(() => {
    setError(null);
    setLoading(true);
    setReloadKey((current) => current + 1);
  }, []);

  useEffect(() => {
    if (goalOwnerKey.current !== currentGoalOwnerKey) {
      goalOwnerKey.current = currentGoalOwnerKey;
      setActiveGoal(null);
      setProjection(null);
    }
    if (!subscriptionActive || !user || discipline === "tri") return undefined;
    let current = true;
    setGoalQueryDone(false);
    if (projUnsubRef.current) {
      projUnsubRef.current();
      projUnsubRef.current = null;
    }
    const goalQuery = query(
      collection(firestore, "goals"),
      where("userId", "==", user.uid),
      where("status", "==", "active"),
      where("discipline", "==", discipline),
      limit(1),
    );
    const goalUnsubscribe = onSnapshot(
      goalQuery,
      (goalSnapshot) => {
        if (!current) return;
        if (goalSnapshot.empty) {
          setActiveGoal(null);
          setProjection(null);
          setGoalQueryDone(true);
          if (projUnsubRef.current) {
            projUnsubRef.current();
            projUnsubRef.current = null;
          }
          projectionGoalIdRef.current = null;
          return;
        }
        const goalDocument = goalSnapshot.docs[0]!;
        const nextGoal = { id: goalDocument.id, ...goalDocument.data() } as Goal;
        setActiveGoal(nextGoal);
        setGoalQueryDone(true);
        if (projectionGoalIdRef.current !== nextGoal.id) {
          setProjection((previous) => previous?.goalId === nextGoal.id ? previous : null);
          if (projUnsubRef.current) projUnsubRef.current();
          projectionGoalIdRef.current = nextGoal.id;
          projUnsubRef.current = onSnapshot(
            doc(firestore, "users", user.uid, "fitness", `projection_${discipline}`),
            (snapshot) => {
              if (!current || projectionGoalIdRef.current !== nextGoal.id) return;
              if (!snapshot.exists()) return;
              const nextProjection = snapshot.data() as FitnessProjection;
              if (nextProjection.goalId === nextGoal.id) setProjection(nextProjection);
            },
            (projectionError) => logClientError("FitnessPage.projectionSubscription", projectionError, {
              discipline,
              goalId: nextGoal.id,
            }),
          );
        }
      },
      (goalError) => {
        if (!current) return;
        logClientError("FitnessPage.goalSubscription", goalError, { discipline });
        setGoalQueryDone(true);
      },
    );
    return () => {
      current = false;
      goalUnsubscribe();
      if (projUnsubRef.current) {
        projUnsubRef.current();
        projUnsubRef.current = null;
      }
      projectionGoalIdRef.current = null;
    };
  }, [currentGoalOwnerKey, discipline, firestore, subscriptionActive, user]);

  const selectedTimeseriesDiscipline = discipline === "tri" ? "bike" : discipline;
  const {
    timeseries,
    loaded: selectedTimeseriesLoaded,
    error: selectedTimeseriesError,
    cacheHit: selectedTimeseriesCacheHit,
    freshLoaded: selectedTimeseriesFreshLoaded,
  } = useFitnessTimeseries(
    canonicalActive || canonicalPending ? undefined : user?.uid,
    selectedTimeseriesDiscipline,
    reloadKey,
    cacheLocale ?? undefined,
    user?.isAnonymous === true,
    subscriptionActive,
  );
  const triUid = discipline === "tri" && !canonicalActive && !canonicalPending ? user?.uid : undefined;
  const {
    timeseries: triRunTimeseries,
    loaded: triRunTimeseriesLoaded,
    error: triRunTimeseriesError,
    cacheHit: triRunTimeseriesCacheHit,
    freshLoaded: triRunTimeseriesFreshLoaded,
  } = useFitnessTimeseries(triUid, "run", reloadKey, cacheLocale ?? undefined, user?.isAnonymous === true, subscriptionActive);
  const {
    timeseries: triSwimTimeseries,
    loaded: triSwimTimeseriesLoaded,
    error: triSwimTimeseriesError,
    cacheHit: triSwimTimeseriesCacheHit,
    freshLoaded: triSwimTimeseriesFreshLoaded,
  } = useFitnessTimeseries(triUid, "swim", reloadKey, cacheLocale ?? undefined, user?.isAnonymous === true, subscriptionActive);
  const canonicalProcessing = canonicalActive
    && canonicalFitness.values === null
    && (canonicalFitness.display === null || canonicalFitness.display === "loading");
  const timeseriesLoaded = canonicalPending
    ? false
    : canonicalActive
    ? !canonicalProcessing
    : selectedTimeseriesLoaded && (discipline !== "tri" || (triRunTimeseriesLoaded && triSwimTimeseriesLoaded));
  const timeseriesError = canonicalActive && canonicalFitness.status === "failed"
    ? t("canonical.errorBody")
    : selectedTimeseriesError ?? (discipline === "tri" ? triRunTimeseriesError ?? triSwimTimeseriesError : null);
  const timeseriesCacheHit = selectedTimeseriesCacheHit
    && (discipline !== "tri" || (triRunTimeseriesCacheHit && triSwimTimeseriesCacheHit));
  const timeseriesFreshLoaded = selectedTimeseriesFreshLoaded
    && (discipline !== "tri" || (triRunTimeseriesFreshLoaded && triSwimTimeseriesFreshLoaded));
  // 종목을 바꿔도 전체 활동은 남는다. 시계열 대기·실패를 기록 부재로 해석하지 않는다.
  const canEstimate = !canonicalActive && !canonicalPending && timeseriesLoaded && timeseriesFreshLoaded && !timeseriesError;
  const clientFitness = useMemo(
    () => !canEstimate || discipline === "tri"
      ? { fitnessData: [], dailyData: [] }
      : calculateClientFitness(activities, discipline, canonicalFtpW ?? undefined),
    [activities, canEstimate, canonicalFtpW, discipline],
  );
  const apiTimeseries = canonicalFitness.values?.timeseries ?? null;
  const selectedApiTimeseries = discipline === "tri" ? apiTimeseries?.bike ?? null : apiTimeseries?.[discipline] ?? null;
  // 실제 수치가 선택한 소유 산출물과 같은 통로에서 블록도 전달한다.
  const activityWindowSufficiency = useMemo(() => canonicalActive && canonicalFitness.sufficiency?.activityWindow
    ? canonicalFitness.sufficiency.activityWindow : user?.uid
      ? readSufficiencyField(activityWindow, user.uid, "useFitnessModel.activityWindow") : null,
  [activityWindow, canonicalActive, canonicalFitness.sufficiency?.activityWindow, user?.uid]);
  const loadSufficiency = useMemo(() => {
    if (canonicalActive && discipline !== "tri" && canonicalFitness.sufficiency?.timeseries[discipline]) return canonicalFitness.sufficiency.timeseries[discipline];
    const source = canonicalActive ? selectedApiTimeseries : timeseries;
    return discipline === "tri" || !user?.uid || source?.discipline !== discipline ? null
      : readSufficiencyField(source, user.uid, "useFitnessModel.loadHistory");
  }, [canonicalActive, canonicalFitness.sufficiency, discipline, selectedApiTimeseries, timeseries, user?.uid]);
  const hasCanonicalTimeseries = Boolean(discipline !== "tri" && (
    canonicalActive
      ? isCanonicalTimeseries(selectedApiTimeseries, discipline)
      : isCanonicalTimeseries(timeseries, discipline)
  ));
  // 정본 날짜 키 구간(loadSnapshot.dateKeyBasis). 서버는 세 종목에 같은 구간을 쓰므로 선택 종목 문서가
  // 없으면 다른 종목 문서의 구간을 쓴다. 모두 없으면 undefined = UTC(기존 동작).
  const fitnessDateKeyBasis = (canonicalActive
    ? [selectedApiTimeseries, apiTimeseries?.bike, apiTimeseries?.run, apiTimeseries?.swim]
    : [timeseries, triRunTimeseries, triSwimTimeseries]
  ).find(doc => doc?.loadSnapshot?.dateKeyBasis != null)?.loadSnapshot?.dateKeyBasis;
  const canonicalWeeklySummaries = useMemo(() => Object.fromEntries((["bike", "run", "swim"] as const).map(sport => {
    const summary = canonicalFitness.values?.weeklySummaries?.[sport];
    const basis = canonicalFitness.values?.timeseries?.[sport]?.loadSnapshot?.dateKeyBasis ?? fitnessDateKeyBasis;
    const current = summary
      && fitnessDateKeyFor(summary.computedAt, basis) === fitnessTodayKey(fitnessClock, basis);
    return [sport, current ? summary.totalTss : null];
  })) as Record<TimeseriesDiscipline, number | null>, [canonicalFitness.values, fitnessClock, fitnessDateKeyBasis]);
  const resolvedTriFitness = useMemo<TriFitnessBreakdown>(() => {
    const resolve = (
      triDiscipline: TimeseriesDiscipline,
      canonical: FitnessTimeseriesDoc | null,
    ): TriDisciplineFitness => {
      const apiCanonical = canonicalActive ? apiTimeseries?.[triDiscipline] ?? null : canonical;
      const hasCanonical = isCanonicalTimeseries(apiCanonical, triDiscipline);
      const fallback = !hasCanonical && canEstimate && !hasModernFitnessContract(apiCanonical)
        ? calculateClientFitness(activities, triDiscipline, canonicalFtpW ?? undefined) : null;
      const fitness = hasCanonical
        ? apiCanonical!.points
        : fallback?.fitnessData ?? [];
      const dailyData: DailyLoad[] = fallback?.dailyData ?? fitness.map(point => ({date:point.date,totalLoad:point.dailyLoad,activities:[]}));
      const basis = apiCanonical?.loadSnapshot?.dateKeyBasis ?? fitnessDateKeyBasis;
      const today = hasCanonical ? fitnessTodayKey(fitnessClock, basis) : toLocalDate(fitnessClock);
      const weekStartDate = new Date(fitnessClock);
      if (!hasCanonical) weekStartDate.setDate(weekStartDate.getDate() - 6);
      const weekStart = hasCanonical ? addFitnessDateKeyDays(today, -6) : toLocalDate(weekStartDate.getTime());
      const recentDays = dailyData.filter(day => day.date >= weekStart && day.date <= today);
      return {
        fitness,
        dailyData,
        weeklyUnknownCount: recentDays.reduce((sum, day) => sum + (day.unknownCount ?? 0), 0),
        hasKnownWeeklyLoad: canonicalActive && !hasCanonical ? canonicalWeeklySummaries[triDiscipline] !== null : recentDays.some(day =>
          day.activities.length > 0 || day.totalLoad > 0 || (!day.unknownCount && (hasCanonical || fitness.length > 0))),
        unknownCount: dailyData.reduce((sum, day) => sum + (day.unknownCount ?? 0), 0),
        weeklyTSS: canonicalActive && !hasCanonical
          ? canonicalWeeklySummaries[triDiscipline]
          : recentDays.reduce((sum, day) => sum + day.totalLoad, 0),
        canonical: hasCanonical,
        dateKeyBasis: hasCanonical ? basis : undefined,
      };
    };
    return {
      bike: resolve("bike", timeseries),
      run: resolve("run", triRunTimeseries),
      swim: resolve("swim", triSwimTimeseries),
    };
  }, [activities, apiTimeseries, canonicalActive, canonicalFitness.values, canEstimate, canonicalFtpW, canonicalWeeklySummaries, fitnessClock, fitnessDateKeyBasis, timeseries, triRunTimeseries, triSwimTimeseries]);
  const triFitnessTimeline = useMemo(
    // API는 현재 통합값만 제공하고 통합 과거 시계열은 제공하지 않는다. canonical ON에서
    // 브라우저가 종목별 CTL을 합산해 새 정본을 만들지 않는다.
    // 한 종목이라도 확인 전이면 나머지 종목의 부분합을 통합값으로 표시하지 않는다.
    () => canonicalActive || Object.values(resolvedTriFitness).some(entry => entry.unknownCount || (!entry.canonical && !canEstimate))
      ? [] : buildTriFitnessTimeline(resolvedTriFitness),
    [canonicalActive, canEstimate, resolvedTriFitness],
  );
  // 주간 부하는 각 종목의 원본 날짜 기준(정본 dateKeyBasis — 없으면 UTC, 클라이언트 local)으로 확정한다.
  const triFitnessBreakdown = resolvedTriFitness;
  const { fitnessData, dailyData } = useMemo<{ fitnessData: FitnessPoint[]; dailyData: DailyLoad[] }>(() => {
    if (discipline === "tri" && Object.values(resolvedTriFitness).some(entry => entry.unknownCount)) {
      const days = new Map<string, DailyLoad>();
      for (const entry of Object.values(resolvedTriFitness)) for (const day of entry.dailyData ?? []) {
        const current = days.get(day.date) ?? { date: day.date, totalLoad: 0, activities: [], unknownCount: 0 };
        days.set(day.date, { ...current, totalLoad: current.totalLoad + day.totalLoad,
          activities: [...current.activities, ...day.activities], unknownCount: (current.unknownCount ?? 0) + (day.unknownCount ?? 0) });
      }
      return { fitnessData: [], dailyData: [...days.values()].sort((a,b) => a.date.localeCompare(b.date)) };
    }
    const points = discipline === "tri"
      ? triFitnessTimeline.map((point) => point.integrated)
      : hasCanonicalTimeseries
        ? (canonicalActive ? selectedApiTimeseries?.points : timeseries?.points)
        : undefined;
    if (points) {
      return {
        fitnessData: points,
        dailyData: points.map((point) => ({
          date: point.date,
          totalLoad: point.dailyLoad,
          activities: [] as DailyLoad["activities"],
        })),
      };
    }
    // 현대 서버 계약이 손상된 경우 브라우저 재계산으로 오류를 감추지 않는다.
    if (hasModernFitnessContract(timeseries)) return { fitnessData: [], dailyData: [] };
    return clientFitness;
  }, [canonicalActive, clientFitness, discipline, hasCanonicalTimeseries, resolvedTriFitness, selectedApiTimeseries, timeseries, triFitnessTimeline]);
  // 장기 PMC는 기존 일별 값만 요약한다. 페이지 range / 활동 상세 조회 범위와 독립이다.
  const hasCanonicalHistory = discipline === "tri"
    ? Object.values(resolvedTriFitness).every((entry) => entry.canonical)
    : hasCanonicalTimeseries;
  const [pmcHistoryTick, setPmcHistoryTick] = useState(0);
  useEffect(() => {
    if (subscriptionActive) setPmcHistoryTick(Date.now());
  }, [subscriptionActive]);
  useEffect(() => {
    if (!subscriptionActive) return;
    const now = Date.now();
    const deadlines = [timeseries, triRunTimeseries, triSwimTimeseries]
      .map(pmcHistoryDeadline).filter((deadline): deadline is number => deadline !== null && deadline >= now);
    if (!deadlines.length) return;
    const timer = setTimeout(() => setPmcHistoryTick(Date.now()), Math.min(...deadlines) - now + 1);
    return () => clearTimeout(timer);
  }, [subscriptionActive, timeseries, triRunTimeseries, triSwimTimeseries, pmcHistoryTick]);
  const pmcHistoryPoints = useMemo(() => {
    if (canonicalActive && discipline === "tri") return [];
    const source = (doc: FitnessTimeseriesDoc | null, sport: TimeseriesDiscipline) => doc?.discipline === sport
      && (isCanonicalTimeseries(doc, sport) || hasModernFitnessContract(doc)) ? doc : null;
    const historyValues = !canonicalActive && discipline !== "tri" && hasModernFitnessContract(timeseries)
      ? (Array.isArray(timeseries?.points) ? timeseries.points.filter((point) => point && typeof point.date === "string"
        && [point.ctl, point.atl, point.tsb, point.dailyLoad].every(Number.isFinite)) : []) : fitnessData;
    return describePmcHistory(historyValues,
    discipline === "tri" ? [
      source(timeseries, "bike"), source(triRunTimeseries, "run"), source(triSwimTimeseries, "swim"),
    ] : [source(timeseries, discipline)], Math.max(pmcHistoryTick, Date.now()));
  }, [canonicalActive, fitnessData, discipline, timeseries, triRunTimeseries, triSwimTimeseries, pmcHistoryTick]);
  const noLoadRecord = useMemo(() => {
    if (!canonicalActive || discipline !== "tri") return hasNoLoadRecord(pmcHistoryPoints, hasCanonicalHistory);
    // canonical ON 의 통합은 합산 이력이 없다. 세 종목의 정본 이력이 모두 "기록 없음"일 때만 확정한다.
    return (["bike", "run", "swim"] as const).every((sport) => {
      const doc = apiTimeseries?.[sport] ?? null;
      return doc !== null && isCanonicalTimeseries(doc, sport)
        && hasNoLoadRecord(describePmcHistory(doc.points, [doc], Math.max(pmcHistoryTick, Date.now())), true);
    });
  }, [apiTimeseries, canonicalActive, discipline, hasCanonicalHistory, pmcHistoryPoints, pmcHistoryTick]);
  const rangeData = useMemo(() => {
    return { fitness: fitnessData.slice(-range), daily: dailyData.slice(-range) };
  }, [dailyData, fitnessData, range]);
  const canonicalCurrent = canonicalActive && canonicalFitness.values
    ? discipline === "tri"
      ? canonicalFitness.values
      : canonicalFitness.values.breakdown[discipline]
    : null;
  const canonicalCurrentPoint = canonicalCurrent
    ? {
      date: toLocalDate(canonicalFitness.values?.asOf ?? Date.now()),
      ctl: canonicalCurrent.ctl,
      atl: canonicalCurrent.atl,
      tsb: canonicalCurrent.tsb,
      dailyLoad: 0,
    }
    : null;
  const currentPoint = canonicalCurrentPoint ?? rangeData.fitness[rangeData.fitness.length - 1] ?? null;
  const rangeStartPoint = rangeData.fitness[0] ?? null;

  const powerCurveProgressions = useMemo(() => {
    const period = 28 * 24 * 60 * 60 * 1000;
    return [
      { label: t("period.recent"), color: "var(--lime)", points: aggregateWindowPowerCurve(selectedWindowEntries, fitnessClock - period, fitnessClock) },
      { label: t("period.previous"), color: "var(--ink-3)", points: aggregateWindowPowerCurve(selectedWindowEntries, fitnessClock - period * 2, fitnessClock - period) },
    ];
  }, [fitnessClock, selectedWindowEntries, t]);

  const weeklyStats = useMemo(() => {
    // 기록점 개수가 아닌 현재 날짜까지의 실제 달력 창을 사용한다. 서버 날짜는 dateKeyBasis(없으면 UTC),
    // 클라이언트 계산 날짜는 로컬이며 통합 화면도 각 종목의 날짜 근거를 유지한다.
    const readClock = Date.now();
    const basisOf = (doc: FitnessTimeseriesDoc | null | undefined) => doc?.loadSnapshot?.dateKeyBasis ?? fitnessDateKeyBasis;
    const validClock = (value: number) => Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime());
    const sourceConfirmed = (source: FitnessTimeseriesDoc | null | undefined) => !source || validClock(source.computedAt) && (!hasModernFitnessContract(source)
      || hasFitnessLoadLifecycle(source) && !isFitnessInputInvalidated(source)
        && source.pmc?.status === "processed" && source.pmc.processedInputRevision === source.loadSnapshot?.inputRevision
        && source.pmc.asOf !== null && source.pmc.asOf >= source.loadSnapshot!.asOf
        && source.computedAt === source.loadSnapshot!.asOf
        && source.loadSnapshot!.points.every(point => point.status === "final"));
    const sources = discipline === "tri"
      ? Object.entries(resolvedTriFitness).map(([sport, entry]) => ({ doc: canonicalActive ? apiTimeseries?.[sport as TimeseriesDiscipline] : sport === "bike" ? timeseries : sport === "run" ? triRunTimeseries : triSwimTimeseries, days: entry.dailyData ?? [], canonical: entry.canonical, weekly: canonicalActive && !entry.canonical ? canonicalWeeklySummaries[sport as TimeseriesDiscipline] : undefined }))
      : [{ doc: canonicalActive ? selectedApiTimeseries : timeseries, days: dailyData, canonical: hasCanonicalTimeseries, weekly: canonicalActive && !hasCanonicalTimeseries ? canonicalWeeklySummaries[discipline] : undefined }];
    const recent = new Map<number, { load: number; unknown: number; known: boolean }>();
    for (const source of sources) {
      const sourceReady = sourceConfirmed(source.doc);
      const today = source.canonical ? fitnessTodayKey(readClock, basisOf(source.doc)) : toLocalDate(readClock);
      const snapshots = new Map((Array.isArray(source.doc?.loadSnapshot?.points) ? source.doc.loadSnapshot.points : []).map(point => [point.date, point]));
      const rows = calendarLoadDays(source.days.map(day => ({ ...day, known: sourceReady
        && (source.canonical || day.activities.length > 0 || day.totalLoad > 0 || fitnessData.length > 0)
        && (!source.doc || !hasModernFitnessContract(source.doc) || snapshots.get(day.date)?.status === "final" && snapshots.get(day.date)?.dailyLoad === day.totalLoad) })), today, 42);
      rows.forEach((row, offset) => {
        const previous = recent.get(offset);
        const load = (previous?.load ?? 0) + row.load;
        recent.set(offset, {
          load: Number.isFinite(load) ? load : 0,
          unknown: (previous?.unknown ?? 0) + row.unknown,
          known: Number.isFinite(load) && row.known && (previous?.known ?? true),
        });
      });
    }
    const thisWeek = [...recent].filter(([offset]) => offset < 7).map(([, day]) => day);
    const allDays = [...recent.values()];
    const completeHistory = [...recent.values()].every(day => day.known);
    const summarySources = sources.filter(source => source.weekly !== undefined);
    const knownSummaries = summarySources.flatMap(source => source.weekly === null ? [] : [source.weekly!]);
    const summaryLoad = knownSummaries.reduce((sum, load) => sum + load, 0);
    const hasKnownThisWeek = thisWeek.some(day => day.known || day.load > 0) || knownSummaries.length > 0;
    const hasKnownRecent = allDays.some(day => day.known || day.load > 0) || knownSummaries.length > 0;
    const unknownSummaryOnly = summarySources.length > 0 && !hasKnownThisWeek;
    let restDays = 0;
    // 날짜가 빠졌거나 부하가 미확인이면 확인된 연속 휴식일로 연장하지 않는다.
    while (restDays < 42 && summarySources.length === 0) {
      const day = recent.get(restDays);
      if (!day || day.load !== 0 || day.unknown || !day.known) break;
      restDays += 1;
    }
    const observedLoad = thisWeek.reduce((sum, day) => sum + day.load, 0) + summaryLoad;
    const recentLoad = allDays.reduce((sum, day) => sum + day.load, 0);
    const sourceCurrent = sources.every(source => !source.doc || validClock(source.doc.computedAt)
      && source.doc.computedAt <= readClock
      && fitnessDateKeyFor(source.doc.computedAt, basisOf(source.doc)) === fitnessTodayKey(readClock, basisOf(source.doc)));
    const lifecycleReady = sources.every(source => sourceConfirmed(source.doc));
    const datedPoint = sources.length === 1 && Array.isArray(sources[0]?.doc?.points) ? sources[0].doc.points[sources[0].doc.points.length - 1] : null;
    const pointCurrent = !!currentPoint && !!datedPoint
      && datedPoint.date === fitnessTodayKey(readClock, basisOf(sources[0]?.doc))
      && (canonicalCurrentPoint
        ? canonicalFitness.values?.asOf === sources[0]?.doc?.computedAt
        : currentPoint.date === datedPoint.date)
      && ["ctl", "atl", "tsb"].every(key => currentPoint[key as "ctl" | "atl" | "tsb"] === datedPoint[key as "ctl" | "atl" | "tsb"]);
    const dailyProof = sources.every(source => {
      if (!source.doc || !hasModernFitnessContract(source.doc)) return true;
      if (!sourceConfirmed(source.doc)) return false;
      const snapshot = new Map(source.doc.loadSnapshot!.points.map(point => [point.date, point]));
      const end = fitnessTodayKey(readClock, basisOf(source.doc));
      const start = addFitnessDateKeyDays(end, -13);
      return source.days.filter(day => day.date >= start && day.date <= end).every(day => snapshot.get(day.date)?.dailyLoad === day.totalLoad && snapshot.get(day.date)?.status === "final");
    });
    // 정본 날짜는 서버 구간의 현재 시간대로 표기한다. UTC 가 아니면 "zone"(사용자 시간대) 라벨.
    const canonicalTimeZones = new Set(sources.map(source => fitnessDateKeyTimezoneAt(readClock, basisOf(source.doc))));
    const canonicalBasis = canonicalTimeZones.size > 1 ? "mixed" as const : canonicalTimeZones.has("UTC") ? "utc" as const : "zone" as const;
    return {
      dateBasis: sources.every(source => source.canonical || source.weekly !== undefined) ? canonicalBasis : sources.every(source => !source.canonical) ? "local" as const : "mixed" as const,
      asOf: sources.every(source => source.canonical || source.weekly !== undefined) ? fitnessTodayKey(readClock, basisOf(sources[0]?.doc)) : toLocalDate(readClock),
      storedSummary: summarySources.length > 0,
      insightReady: sourceCurrent && lifecycleReady && pointCurrent && dailyProof && !canonicalPending && (canonicalActive ? canonicalFitness.status === "canonical" : timeseriesFreshLoaded && !timeseriesError),
      thisWeekTSS: unknownSummaryOnly || !hasKnownThisWeek || !Number.isFinite(observedLoad) ? null : observedLoad,
      avgWeekTSS: summarySources.length > 0 || !completeHistory || !Number.isFinite(recentLoad) ? null : Math.round(recentLoad / 6),
      restDays: summarySources.length > 0 ? null : restDays,
      partial: summarySources.length > 0 || !completeHistory,
      thisWeekUnknownCount: thisWeek.reduce((sum, day) => sum + day.unknown, 0),
      unknownCount: allDays.reduce((sum, day) => sum + day.unknown, 0),
      hasKnownLoad: hasKnownRecent,
      hasKnownThisWeekLoad: hasKnownThisWeek,
      weeklyTSS: summarySources.length > 0
        ? (hasKnownThisWeek && Number.isFinite(observedLoad) ? [observedLoad] : [])
        : [3, 2, 1, 0].map(week => {
          const rows = [...recent].filter(([offset]) => offset >= week * 7 && offset < (week + 1) * 7).map(([, day]) => day);
          const load = rows.reduce((sum, day) => sum + day.load, 0);
          return rows.every(day => day.known) && Number.isFinite(load) ? Math.round(load) : null;
        }),
    };
  }, [canonicalActive, canonicalPending, canonicalFitness.status, canonicalWeeklySummaries, dailyData, discipline, fitnessClock, fitnessData.length, fitnessDateKeyBasis, hasCanonicalTimeseries, resolvedTriFitness, timeseriesFreshLoaded, timeseriesError, timeseries, triRunTimeseries, triSwimTimeseries, selectedApiTimeseries, apiTimeseries, currentPoint, canonicalCurrentPoint, canonicalFitness.values]);
  const zoneEvidence = useMemo<FitnessZoneEvidence>(() => {
    const windowDays = 30;
    const startTime = fitnessClock - windowDays * 24 * 60 * 60 * 1000;
    const records = zoneActivities.filter(activity => activity.startTime >= startTime && activity.startTime <= fitnessClock);
    const series = (key: "hrZoneSec" | "powerZoneSec", length: number) => {
      const complete = records.filter(activity => {
        const values = metricsMap.get(activity.id)?.[key];
        return Array.isArray(values) && values.length === length && values.every(value => Number.isFinite(value) && value >= 0);
      });
      const aggregate = aggregateRecentZoneSeconds(zoneActivities, metricsMap, key, fitnessClock, windowDays);
      return { counts: complete.length > 0 ? aggregate.counts : null, total: aggregate.total,
        recordCount: complete.length, missingCount: records.length - complete.length, complete };
    };
    const hr = series("hrZoneSec", 5);
    const power = series("powerZoneSec", 7);
    const firstBoundaries = hr.complete.length ? metricsMap.get(hr.complete[0]!.id)?.hrZoneBoundaries ?? null : null;
    const boundaries = firstBoundaries && hr.complete.every(activity => JSON.stringify(metricsMap.get(activity.id)?.hrZoneBoundaries ?? null) === JSON.stringify(firstBoundaries)) ? firstBoundaries : null;
    return { windowDays, startTime, endTime: fitnessClock,
      hr: { counts: hr.counts, total: hr.total, recordCount: hr.recordCount, missingCount: hr.missingCount, boundaries },
      power: { counts: power.counts, total: power.total, recordCount: power.recordCount, missingCount: power.missingCount } };
  }, [zoneActivities, metricsMap, fitnessClock]);
  const zoneDistribution = useMemo(() => {
    const { counts, total } = aggregateRecentZoneSeconds(
      zoneActivities,
      metricsMap,
      "hrZoneSec",
      fitnessClock,
      30,
    );
    return total === 0 ? null : counts.map((count) => Math.round((count / total) * 100));
  }, [zoneActivities, fitnessClock, metricsMap]);
  const mobileZoneDistribution = useMemo(() => {
    const { counts, total } = aggregateRecentZoneSeconds(
      zoneActivities,
      metricsMap,
      "hrZoneSec",
      fitnessClock,
    );
    return total === 0 ? null : counts.map((count) => Math.round((count / total) * 100));
  }, [zoneActivities, fitnessClock, metricsMap]);
  const combinedLoad = useMemo(() => {
    // 통합 부하 기록이 하나도 없으면 0 은 측정값이 아니다 — 통합 카드를 만들지 않는다.
    if (discipline === "tri" && noLoadRecord) return null;
    if (canonicalActive) {
      const current = canonicalFitness.values;
      if (!current) return null;
      return {
        ctl: current.ctl,
        atl: current.atl,
        tsb: current.tsb,
        contributions: (["bike", "run", "swim"] as const).map((contributionDiscipline) => ({
          discipline: contributionDiscipline,
          ctl: current.breakdown[contributionDiscipline].ctl,
        })),
      };
    }
    if (discipline === "tri") {
      const latest = triFitnessTimeline[triFitnessTimeline.length - 1];
      if (!latest) return null;
      const ctl = latest.integrated.ctl;
      const atl = latest.integrated.atl;
      return {
        ctl,
        atl,
        tsb: latest.integrated.tsb,
        contributions: (["bike", "run", "swim"] as const).map((contributionDiscipline) => ({
          discipline: contributionDiscipline,
          ctl: latest?.[contributionDiscipline]?.ctl ?? 0,
        })),
      };
    }
    return authoritativeCombinedLoad(userFitness, fitnessClock);
  }, [canonicalActive, canonicalFitness.values, discipline, fitnessClock, noLoadRecord, triFitnessTimeline, userFitness]);
  const integratedLoadFocus = useMemo(
    () => canonicalActive || !completeActivityWindow ? null : computeWindowLoadFocus(windowEntries, fitnessClock),
    [canonicalActive, completeActivityWindow, fitnessClock, windowEntries],
  );
  const ownerRiderBlock = pdcSufficiency?.blocks.find(block => block.featureId === "rider_profile");
  const canonicalRiderView = useMemo(
    () => ownerRiderBlock ? null : buildCanonicalRiderFitnessView(pdc, coachRiderInsight),
    [coachRiderInsight, ownerRiderBlock, pdc],
  );
  const mayUsePersistedPdcFallback = ownerRiderBlock != null || !riderInsightEnabled || coachRiderInsight === null;
  const cyclingAbility = useMemo(
    () => cyclingAbilityFromCanonicalRider(canonicalRiderView)
      ?? (mayUsePersistedPdcFallback ? computeCyclingAbility(pdc, ownerRiderBlock) : null),
    [canonicalRiderView, mayUsePersistedPdcFallback, ownerRiderBlock, pdc],
  );
  const runEvidence = useMemo(
    () => buildRunEvidence(userFitness?.thresholds?.run?.thresholdPace ?? profile?.thresholdPace, runRecords),
    [profile?.thresholdPace, runRecords, userFitness],
  );
  const swimEvidence = useMemo(
    () => buildWindowSwimEvidence(
      userFitness?.thresholds?.swim?.css ?? profile?.css,
      windowEntries,
      fitnessClock,
    ),
    [windowEntries, fitnessClock, profile?.css, userFitness],
  );

  const mobilePageData = useMemo<MobileFitnessData>(() => {
    const ftp = canonicalFtpW ?? 0;
    const pmcHistory = (noLoadRecord ? [] : rangeData.fitness).map((point) => ({
      ctl: point.ctl,
      atl: point.atl,
      tsb: point.tsb,
      date: point.date,
    }));
    const weeklyTSS = weeklyStats.weeklyTSS;
    const { counts: powerZoneCounts, total: powerSamples } = discipline === "bike"
      ? aggregateRecentZoneSeconds(zoneActivities, metricsMap, "powerZoneSec", fitnessClock)
      : { counts: [0, 0, 0, 0, 0, 0, 0], total: 0 };
    const hrFractions = mobileZoneDistribution ?? [0, 0, 0, 0, 0];
    const maxHr = profile?.maxHr ?? 200;
    let zoneSource: MobileFitnessData["zoneSource"] = "none";
    let zones: MobileFitnessData["zones"] = [];
    if (discipline === "bike" && (powerSamples > 0 || (ftp > 0 && mobileZoneDistribution))) {
      let percentages = [0, 0, 0, 0, 0, 0, 0];
      if (powerSamples > 0) {
        zoneSource = "power";
        percentages = powerZoneCounts.map((count) => Math.round((count / powerSamples) * 100));
      } else if (mobileZoneDistribution) {
        zoneSource = "hr";
        percentages = [...hrFractions, 0, 0];
      }
      if (zoneSource !== "none") {
        zones = [
          { name: t("zone.recovery"), pct: percentages[0]!, color: "var(--ink-3)", rangeLabel: "", percentLabel: "" },
          { name: t("zone.endurance"), pct: percentages[1]!, color: "var(--aqua)", rangeLabel: "", percentLabel: "" },
          { name: t("zone.tempo"), pct: percentages[2]!, color: "var(--lime)", rangeLabel: "", percentLabel: "" },
          { name: t("zone.threshold"), pct: percentages[3]!, color: "var(--amber)", rangeLabel: "", percentLabel: "" },
          { name: "VO₂max", pct: percentages[4]!, color: "var(--rose)", rangeLabel: "", percentLabel: "" },
          { name: t("zone.anaerobic"), pct: percentages[5]!, color: "var(--zone-5)", rangeLabel: "", percentLabel: "" },
          { name: t("zone.neuromuscular"), pct: percentages[6]!, color: "var(--zone-5)", rangeLabel: "", percentLabel: "" },
        ];
      }
    } else if (mobileZoneDistribution) {
      zoneSource = "hr";
      const bounds = [{ lo: 0, hi: 60 }, { lo: 60, hi: 70 }, { lo: 70, hi: 80 }, { lo: 80, hi: 90 }, { lo: 90, hi: 100 }];
      const colors = ["var(--ink-3)", "var(--aqua)", "var(--lime)", "var(--amber)", "var(--rose)"];
      const names = [t("hrZone.recovery"), t("hrZone.endurance"), t("hrZone.tempo"), t("hrZone.threshold"), t("hrZone.vo2max")];
      zones = bounds.map((bound, index) => ({
        name: names[index]!,
        pct: hrFractions[index] ?? 0,
        color: colors[index]!,
        rangeLabel: `${Math.round(maxHr * bound.lo / 100)}–${Math.round(maxHr * bound.hi / 100)} bpm`,
        percentLabel: `${bound.lo}–${bound.hi}% maxHR`,
      }));
    }
    const recentPowerCurve = powerCurveProgressions.find((item) => item.label === t("period.recent"));
    const powerCurve = recentPowerCurve?.points
      .filter((point) => point.maxPower > 0)
      .map((point) => ({ durationSeconds: point.durationSeconds, maxPower: Math.round(point.maxPower) }));
    let threshold: MobileFitnessData["threshold"] = null;
    if (discipline === "run" && runEvidence.thresholdPaceSec != null) {
      threshold = { label: t("mobile.threshold.runLabel"), value: secToMmss(runEvidence.thresholdPaceSec), unit: "/km", sub: t(userFitness?.thresholds?.run?.thresholdPace != null ? "mobile.threshold.runCanonicalSub" : "mobile.threshold.runProfileSub") };
    } else if (discipline === "swim" && profile?.css) {
      threshold = { label: "CSS", value: secToMmss(profile.css), unit: "/100m", sub: t("mobile.threshold.swimSub") };
    } else if (discipline === "bike" && ftp > 0) {
      threshold = { label: "FTP", value: String(ftp), unit: "W", sub: t("mobile.threshold.bikeSub") };
    }
    return {
      ctl: currentPoint?.ctl ?? 0,
      atl: currentPoint?.atl ?? 0,
      tsb: currentPoint?.tsb ?? 0,
      pmcHistory,
      pmcProjection: discipline === "tri" ? null : projection?.series ?? null,
      today: hasCanonicalTimeseries ? fitnessTodayKey(fitnessClock, fitnessDateKeyBasis) : toLocalDate(fitnessClock),
      weeklyTSS,
      thisWeekTSS: weeklyStats.thisWeekTSS,
      avgWeekTSS: weeklyStats.avgWeekTSS,
      restDays: weeklyStats.restDays,
      weeklyLoadPartial: weeklyStats.partial,
      weeklyLoadStoredSummary: weeklyStats.storedSummary,
      weeklyLoadDateBasis: weeklyStats.dateBasis,
      weeklyLoadAsOf: weeklyStats.asOf,
      loadUnknownCount: weeklyStats.unknownCount,
      thisWeekUnknownCount: weeklyStats.thisWeekUnknownCount,
      hasKnownWeeklyLoad: weeklyStats.hasKnownLoad,
      hasKnownThisWeekLoad: weeklyStats.hasKnownThisWeekLoad,
      threshold,
      ftp,
      weightKg: profile?.weightKg,
      hasLoadData: currentPoint != null && !noLoadRecord,
      combinedLoad: discipline === "tri" ? combinedLoad : null,
      loadFocus: integratedLoadFocus,
      cyclingAbility,
      runEvidence,
      swimEvidence,
      pdcSummary: discipline === "bike" ? canonicalRiderView ? {
        riderType: canonicalRiderView.profile,
        abilityScore: canonicalRiderView.ability?.overallPercentile ?? null,
        vo2maxEst: canonicalRiderView.vo2maxEst,
        activityCount: canonicalRiderView.activityCount,
        weightKgSnapshot: canonicalRiderView.weightKgSnapshot,
        version: 5,
        provenanceVersion: 2,
        measuredPower: true,
        sourceRevision: canonicalRiderView.sourceRevision,
        asOf: canonicalRiderView.asOf,
      } : mayUsePersistedPdcFallback ? {
        riderType: ownerRiderBlock ? cyclingAbility ? pdc?.riderType ?? null : null : hasDefinitiveRiderProfile(pdc) ? pdc.riderType : null,
        abilityScore: ownerRiderBlock ? cyclingAbility ? pdc?.ability?.overallPercentile ?? null : null : hasDefinitiveRiderProfile(pdc) ? pdc.ability?.overallPercentile ?? null : null,
        vo2maxEst: pdc?.vo2maxEst ?? null,
        activityCount: pdc?.activityCount ?? null,
        weightKgSnapshot: pdc?.weightKgSnapshot ?? null,
        version: pdc?.version ?? null,
        provenanceVersion: pdc?.provenance?.version ?? null,
        measuredPower: pdc?.provenance?.power === "measured" && pdc?.provenance?.excludesVirtualPower === true,
      } : null : null,
      zones,
      zoneEvidence,
      zoneSource,
      powerCurve,
      ftpProgression: deriveEstimatedFtpProgression(pdc?.history),
      ftpHistory,
      ftpHistoryControls,
      thresholdDecision,
      discipline,
    };
  }, [noLoadRecord, 
    canonicalFtpW, canonicalRiderView, combinedLoad, currentPoint, cyclingAbility, hasCanonicalTimeseries,
    discipline, zoneActivities, fitnessClock, fitnessDateKeyBasis, ftpHistory, ftpHistoryControls, integratedLoadFocus, mayUsePersistedPdcFallback,
    metricsMap, mobileZoneDistribution, zoneEvidence, ownerRiderBlock, pdc, powerCurveProgressions, profile, projection,
    runEvidence, swimEvidence, t, thresholdDecision, userFitness, weeklyStats,
  ]);

  return {
    t,
    i18n,
    durationLabel,
    user,
    profile,
    userFitness,
    ftpHistory,
    ftpHistoryControls,
    canonicalFtpW,
    canonicalFitness,
    activities,
    disciplineActivities,
    metricsMap,
    derivedMetricsSettled,
    derivedMetricsError,
    activityWindowIncomplete: activityWindow?.truncated === true,
    loading: canonicalPending || canonicalProcessing || (!canonicalActive && (loading || activityState.key !== activityDataKey)),
    cacheHit: canonicalActive ? canonicalFitness.cacheHit : cacheHit && timeseriesCacheHit,
    freshLoaded: canonicalActive
      ? canonicalFitness.freshLoaded
      : freshLoaded && timeseriesFreshLoaded,
    // canonical 핵심 데이터가 준비된 뒤 독립 보조 데이터의 실패가 전체 화면을 막지 않는다.
    error: canonicalActive ? null : error,
    range,
    setRange,
    activeGoal,
    projection,
    isMobile,
    discipline,
    pdc,
    pdcSufficiency: pdcSufficiency ?? null,
    loadSufficiency,
    activityWindowSufficiency,
    runRecords,
    milestones,
    consistencyStreak,
    thresholdDecision,
    bikeFtpDecision,
    bikeFtpReceipt,
    bikeFtpDeviceReceipts,
    decisionBusy,
    acceptFtpDecision,
    pendingMilestone,
    setDismissedMilestones,
    markCelebrated,
    revalidating,
    justRecomputed,
    timeseriesLoaded,
    timeseriesError,
    retryLoad,
    hasCanonicalTimeseries,
    hasCanonicalHistory,
    fitnessDateKeyBasis,
    periodTimeseries: discipline === "tri" ? null : canonicalActive ? selectedApiTimeseries : timeseries,
    pmcHistoryPoints,
    noLoadRecord,
    fitnessData,
    dailyData,
    rangeData,
    currentPoint,
    rangeStartPoint,
    powerCurveProgressions,
    weeklyStats,
    zoneDistribution,
    zoneEvidence,
    combinedLoad,
    triFitnessBreakdown,
    triFitnessTimeline,
    integratedLoadFocus,
    canonicalRiderView,
    mayUsePersistedPdcFallback,
    cyclingAbility,
    runEvidence,
    swimEvidence,
    runPaceCurve,
    swimCssCurve,
    mobilePageProps: {
      data: mobilePageData,
      pmcHistoryPoints,
      pmcHistoryCanonical: hasCanonicalHistory,
      noLoadRecord,
      fitnessDateKeyBasis,
      consistencyStreak,
      ftpDecision: bikeFtpDecision,
      ftpReceipt: bikeFtpReceipt,
      ftpDeviceReceipts: bikeFtpDeviceReceipts,
      decisionBusy,
      onAcceptDecision: acceptFtpDecision,
    },
  };
}

export type FitnessModel = ReturnType<typeof useFitnessModel>;
