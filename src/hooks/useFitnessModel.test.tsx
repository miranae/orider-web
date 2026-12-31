import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "@shared/types";
import type { FitnessTimeseriesDoc } from "@shared/types/fitness-timeseries";
import type { FitnessActivityWindowEntry } from "../features/fitness/fitnessActivityWindow";
import type { ActivityMetricStatus } from "../features/fitness/useActivityDerivedDocuments";
import { activityDerivedDocumentRevision } from "../features/fitness/derivedDocumentReadAttempts";
import * as cache from "../embedded/trainingSurfaceCache";
import { useFitnessModel } from "./useFitnessModel";
import type { CanonicalFitnessSummaryState } from "./useCanonicalFitnessSummary";

const mocks = vi.hoisted(() => ({
  user: { uid: "rider-a", isAnonymous: false },
  firestore: {},
  profile: null as null | { ftp: number; thresholdPace?: number; css?: number },
  t: (key: string) => key,
  status: new Map<string, ActivityMetricStatus>(),
  windowEntries: [] as FitnessActivityWindowEntry[],
  derived: vi.fn(),
  windowLoaded: true, windowError: false, truncated: false,
  subscriptionCallbacks: [] as Array<{ path: string; callback: (...args: unknown[]) => void }>,
  subscriptions: vi.fn(),
  unsubscribe: vi.fn(),
  snapshot: null as null | ((value: { docs: { id: string; data: () => Activity }[] }) => void),
  timeseriesError: null as Error | null,
  timeseriesLoaded: true,
  fresh: true,
  pendingRun: false,
  timeseries: null as FitnessTimeseriesDoc | null,
  canonical: null as CanonicalFitnessSummaryState | null,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: mocks.t, i18n: { language: "ko" } }) }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user, profile: mocks.profile }) }));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => ({ firestore: mocks.firestore }) }));
vi.mock("../contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, path: string) => path,
  query: (path: string) => path,
  doc: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), where: vi.fn(),
  onSnapshot: (path: string, callback: typeof mocks.snapshot) => {
    mocks.subscriptions(path);
    if (callback) mocks.subscriptionCallbacks.push({ path, callback: callback as (...args: unknown[]) => void });
    if (path === "activities") mocks.snapshot = callback;
    return mocks.unsubscribe;
  },
}));
vi.mock("../features/fitness/useActivityDerivedDocuments", () => ({
  useActivityDerivedDocuments: (...args: unknown[]) => {
    mocks.derived(...args);
    return { metricsMap: new Map(), metricStatusMap: mocks.status };
  },
}));
vi.mock("./useFtpHistory", () => ({ useFtpHistory: () => ({ entries: [] }) }));
vi.mock("./useMobile", () => ({ useMobile: () => false }));
vi.mock("./usePdc", () => ({ usePdc: () => ({ pdc: null }) }));
vi.mock("../features/fitness/useFitnessCurves", () => ({ useFitnessCurves: () => ({
  run: { recent28: [], prev28: [] }, swim: { recent28: [], prev28: [] },
  activityWindowLoaded: mocks.windowLoaded, activityWindowError: mocks.windowError,
  activityWindow: { version: 1, windowDays: 90, maxEntries: 768, generation: 1, updatedAt: Date.now(), truncated: mocks.truncated,
    entries: mocks.windowEntries },
}) }));
vi.mock("./useBikeFtpDecision", () => ({ useBikeFtpDecision: () => ({ decision: null }) }));
vi.mock("./useCoachRiderInsight", () => ({ useCoachRiderInsight: () => ({ insight: null }) }));
vi.mock("./useUserFitness", () => ({ useUserFitness: () => ({ fitness: null }) }));
vi.mock("./useFitnessClock", () => ({ useFitnessClock: () => Date.now() }));
vi.mock("./useConsistencyStreak", () => ({ useConsistencyStreak: () => ({ summary: null }) }));
vi.mock("./useRunRecords", () => ({ useRunRecords: () => ({ run: null }) }));
vi.mock("./useMilestones", () => ({ useMilestones: () => ({ achieved: new Map(), markCelebrated: vi.fn() }) }));
vi.mock("./useFreshTraining", () => ({ useFreshTraining: () => ({ revalidating: false, justRecomputed: false }) }));
vi.mock("./useFitnessTimeseries", () => ({ useFitnessTimeseries: (_uid: unknown, sport: string) => ({
  timeseries: mocks.pendingRun && sport !== "bike" ? null : mocks.timeseries,
  loaded: mocks.timeseriesLoaded && !(mocks.pendingRun && sport === "run"),
  error: mocks.timeseriesError, cacheHit: true, freshLoaded: mocks.fresh,
}) }));

vi.mock("./useCanonicalFitnessSummary", () => ({ useCanonicalFitnessSummary: () => mocks.canonical ?? ({
  rolloutState: "off", enabled: false, values: null, display: null, computedAt: null,
  status: null, metadata: null, showingLastGood: false, cacheHit: false, freshLoaded: false, retry: () => undefined,
}) }));

const bike = { id: "bike", userId: "rider-a", type: "Ride", startTime: Date.now(), summary: { ridingTimeMillis: 3600000, distanceMeters: 20000 } } as Activity;
const run = { ...bike, id: "run", type: "Run" } as Activity;
const options = { enableCoachRiderInsight: false };
function windowEntry(fields: Partial<FitnessActivityWindowEntry>): FitnessActivityWindowEntry {
  return {
    activityId: bike.id, startTime: bike.startTime, activityType: "Ride", discipline: "bike",
    hrZoneSec: null, powerZoneSec: null, mmp: {}, swolf: null, distancePerStroke: null,
    loadFocus: { load: 0, source: "unclassified", allocations: [], hasAnaerobicBikeDetail: false },
    ...fields,
  };
}
function setStatus(activity: Activity, state: ActivityMetricStatus["state"]) {
  mocks.status.set(activity.id, { revision: activityDerivedDocumentRevision(activity), state });
}
function seed(sport: string, activities = [bike, run]) {
  cache.prepareTrainingSurfaceCacheOwner(mocks.user.uid);
  cache.setTrainingSurfaceCache({ uid: mocks.user.uid, surface: "fitness", sport, locale: "ko", range: sport === "tri" ? 365 : 90 }, { activities });
}
beforeEach(() => {
  mocks.user = { uid: "rider-a", isAnonymous: false };
  mocks.profile = null;
  mocks.timeseriesError = null;
  mocks.timeseriesLoaded = true;
  mocks.pendingRun = false;
  mocks.fresh = true;
  mocks.timeseries = null;
  mocks.canonical = null;
  mocks.status.clear();
  mocks.windowEntries = [];
  mocks.windowLoaded = true; mocks.windowError = false; mocks.truncated = false;
  mocks.derived.mockClear();
  mocks.subscriptions.mockClear();
  mocks.subscriptionCallbacks.length = 0;
  mocks.unsubscribe.mockClear();
  cache.clearTrainingSurfaceCache();
  setStatus(bike, "loaded");
  setStatus(run, "loaded");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("useFitnessModel", () => {
  it("renders canonical cached values immediately without reporting a server refresh", () => {
    const bikeLoad = { ctl: 40, atl: 45, tsb: -5, weeklyTSS: 100 };
    const empty = { ctl: 0, atl: 0, tsb: 0, weeklyTSS: 0 };
    mocks.canonical = {
      rolloutState: "on", enabled: true,
      values: { ctl: 40, atl: 45, tsb: -5, breakdown: { bike: bikeLoad, run: empty, swim: empty },
        totalsBasis: ["bike"], timeseries: { bike: null, run: null, swim: null },
        generation: null, period: null, asOf: Date.now(), timezone: "UTC" },
      display: null, computedAt: Date.now(), status: null, metadata: null,
      showingLastGood: true, cacheHit: true, freshLoaded: false, retry: () => undefined,
    };
    const { result, rerender } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.loading).toBe(false);
    expect(result.current.currentPoint?.ctl).toBe(40);
    expect(result.current.cacheHit).toBe(true);
    expect(result.current.freshLoaded).toBe(false);
    mocks.canonical = { ...mocks.canonical, cacheHit: false, freshLoaded: true, status: "canonical" };
    rerender();
    expect(result.current.cacheHit).toBe(false);
    expect(result.current.freshLoaded).toBe(true);
  });
  it.each(["run", "swim", "tri"])("does not use cycling FTP as the %s threshold when its threshold is missing", sport => {
    mocks.profile = { ftp: 182 };
    seed(sport);
    const { result } = renderHook(() => useFitnessModel(sport, options));
    expect(result.current.mobilePageProps.data.threshold).toBeNull();
  });
  it.each([
    { sport: "bike", profile: { ftp: 182 }, label: "FTP", value: "182", unit: "W" },
    { sport: "run", profile: { ftp: 182, thresholdPace: 300 }, label: "mobile.threshold.runLabel", value: "5:00", unit: "/km" },
    { sport: "swim", profile: { ftp: 182, css: 110 }, label: "CSS", value: "1:50", unit: "/100m" },
  ])("preserves configured $sport threshold and units", ({ sport, profile, label, value, unit }) => {
    mocks.profile = profile;
    seed(sport);
    const { result } = renderHook(() => useFitnessModel(sport, options));
    expect(result.current.mobilePageProps.data.threshold).toMatchObject({ label, value, unit });
  });
  it.each([{ loadSnapshot: null, pmc: null }, { loadSnapshot: null }, { pmc: null }, { inputInvalidatedAt: null }, {}])("현대 계약 필드 %j의 무효 근거와 legacy 차트를 보존한다", fields => {
    seed("bike");
    const now = Date.parse("2026-09-06T12:00:00Z");
    const point = { date: "2026-09-06", ctl: 40, atl: 45, tsb: -5, dailyLoad: 70 };
    mocks.timeseries = { discipline: "bike", schemaVersion: 1, computedAt: now, startDate: point.date,
      endDate: point.date, pointCount: 1, points: [point], ...fields } as FitnessTimeseriesDoc;
    const { result } = renderHook(() => useFitnessModel("bike", options));
    const modern = Object.keys(fields).length > 0;
    if (modern) expect(result.current.currentPoint).toBeNull();
    expect(result.current.pmcHistoryPoints[0]).toMatchObject({ ctl: 40, dailyLoad: 70,
      loadStatus: modern ? "unconfirmed" : "snapshot", calculationStatus: modern ? "estimated" : "server" });
  });
  it("새 입력이 기존 실패 시도보다 늦으면 무효화 시각부터 기다리고 snapshot 없이 지연으로 전환한다", () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-09-06T12:00:00Z");
    vi.setSystemTime(now);
    seed("bike");
    const point = { date: "2026-09-06", ctl: 40, atl: 45, tsb: -5, dailyLoad: 40 };
    mocks.timeseries = { discipline: "bike", schemaVersion: 1, computedAt: now - 120000, points: [point],
      startDate: point.date, endDate: point.date, pointCount: 1,
      inputInvalidatedAt: { seconds: now / 1000, nanoseconds: 0 },
      pmc: { status: "failed", attemptId: "old", inputRevision: 1, processedInputRevision: 1, asOf: now - 120000, deadlineAt: now - 60000, errorCode: "old" },
    };
    const { result, unmount } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.pmcHistoryPoints[0].calculationStatus).toBe("pending");
    act(() => vi.advanceTimersByTime(60001));
    expect(result.current.pmcHistoryPoints[0]).toMatchObject({ ctl: 40, loadStatus: "unconfirmed", calculationStatus: "stale" });
    unmount();
    vi.useRealTimers();
  });
  it("손상된 현대 snapshot은 headline 정본이나 숨은 클라이언트 폴백이 되지 않는다", () => {
    seed("bike");
    const now = Date.parse("2026-09-06T12:00:00Z");
    const point = {date: "2026-09-06", ctl: 40, atl: 45, tsb: -5, dailyLoad: 70};
    mocks.timeseries = {discipline: "bike", schemaVersion: 1, computedAt: now, startDate: point.date, endDate: point.date, pointCount: 1, points: [point],
      loadSnapshot: {inputRevision: 2, inputDigest: "", asOf: now, inputReadTime: {seconds: now / 1000, nanoseconds: 0}, coverageStartDate: point.date, coverageEndDate: point.date, points: [{date: point.date, dailyLoad: 70, status: "final", quality: "precomputed"}]},
      pmc: {status: "processed", attemptId: "invalid", inputRevision: 2, processedInputRevision: 2, asOf: now, deadlineAt: now + 1000, errorCode: null}};
    const {result} = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.currentPoint).toBeNull();
    expect(result.current.pmcHistoryPoints[0]).toMatchObject({ctl: 40, loadStatus: "unconfirmed", calculationStatus: "estimated"});
  });

  it("새 snapshot 없이 deadline에 도달해도 PMC 대기를 처리 지연으로 바꾼다", () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-09-06T12:00:00Z");
    vi.setSystemTime(now);
    seed("bike");
    const point = { date: "2026-09-06", ctl: 40, atl: 45, tsb: -5, dailyLoad: 40 };
    mocks.timeseries = { discipline: "bike", schemaVersion: 1, computedAt: now, points: [point],
      startDate: point.date, endDate: point.date, pointCount: 1,
      loadSnapshot: { inputRevision: 2, inputDigest: "a".repeat(64), asOf: now, inputReadTime: { seconds: now / 1000, nanoseconds: 0 },
        coverageStartDate: point.date, coverageEndDate: point.date,
        points: [{ date: point.date, dailyLoad: 70, status: "final", quality: "estimated" }] },
      pmc: { status: "pending", attemptId: "next", inputRevision: 2, processedInputRevision: 1, asOf: now - 1, deadlineAt: now + 1000, errorCode: null },
    };
    const { result, unmount } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.pmcHistoryPoints[0].calculationStatus).toBe("pending");
    act(() => vi.advanceTimersByTime(1001));
    expect(result.current.pmcHistoryPoints[0]).toMatchObject({ dailyLoad: 70, ctl: 40, loadStatus: "final", calculationStatus: "stale" });
    unmount();
    vi.useRealTimers();
  });

  it("이력 표시 상태를 별도 전달하고 기존 KPI 입력은 보존한다", () => {
    seed("bike");
    const point = { date: "2026-09-06", ctl: 40, atl: 45, tsb: -5, dailyLoad: 70 };
    mocks.timeseries = { discipline: "bike", schemaVersion: 1, computedAt: Date.parse("2026-09-06T12:00:00Z"),
      startDate: point.date, endDate: point.date, pointCount: 1, points: [point] };
    const { result } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.fitnessData).toEqual([point]);
    expect(result.current.currentPoint).toEqual(point);
    expect(result.current.pmcHistoryPoints).toEqual([{ ...point, loadStatus: "snapshot", calculationStatus: "server" }]);
    expect(result.current.mobilePageProps.pmcHistoryPoints).toBe(result.current.pmcHistoryPoints);
  });

  it("유효한 빈 정본을 활동 기반 fallback으로 바꾸지 않는다", () => {
    seed("bike");
    mocks.timeseries = { discipline: "bike", schemaVersion: 1, computedAt: Date.now(), startDate: null, endDate: null, pointCount: 0, points: [] };
    const { result } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.hasCanonicalHistory).toBe(true);
    expect(result.current.fitnessData).toEqual([]);
    expect(result.current.mobilePageProps.pmcHistoryPoints).toEqual([]);
  });

  it("스키마 검증에 실패한 시계열을 정본 이력으로 소비하지 않는다", () => {
    seed("bike");
    mocks.timeseries = {
      discipline: "bike", schemaVersion: 999, computedAt: Date.now(),
      startDate: "2023-01-01", endDate: "2023-01-01", pointCount: 1,
      points: [{ date: "2023-01-01", ctl: 99999, atl: 99999, tsb: 0, dailyLoad: 99999 }],
    };
    const { result } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.hasCanonicalHistory).toBe(false);
    expect(result.current.fitnessData.some((point) => point.ctl === 99999)).toBe(false);
    expect(result.current.mobilePageProps.pmcHistoryCanonical).toBe(false);
  });
  it("활동별 지표 hook을 사용하지 않는다", () => {
    seed("bike");
    const { result } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.derivedMetricsSettled).toBe(true);
    expect(result.current.derivedMetricsError).toBe(false);
    expect(mocks.derived).not.toHaveBeenCalled();
  });
  it.each(["loading", "error"] as const)("서버 윈도의 %s 상태를 전달한다", state => {
    seed("bike");
    mocks.windowLoaded = state !== "loading";
    mocks.windowError = state === "error";
    const { result } = renderHook(() => useFitnessModel("bike", options));
    expect(result.current.derivedMetricsSettled).toBe(state !== "loading");
    expect(result.current.derivedMetricsError).toBe(state === "error");
  });
  it("같은 키의 데이터 갱신과 재렌더는 캐시를 다시 복제하지 않는다", () => {
    seed("bike");
    const getter = vi.spyOn(cache, "getTrainingSurfaceCache");
    const { rerender, result } = renderHook(() => useFitnessModel("bike", options));
    getter.mockClear();
    act(() => mocks.snapshot!({ docs: [{ id: bike.id, data: () => bike }] }));
    rerender();
    expect(result.current.activities).toEqual([bike]);
    expect(getter).not.toHaveBeenCalled();
  });
  it("종목과 계정 키가 바뀌면 해당 캐시를 다시 읽는다", () => {
    seed("bike");
    seed("run", [run]);
    const getter = vi.spyOn(cache, "getTrainingSurfaceCache");
    const { rerender, result } = renderHook(({ sport }) => useFitnessModel(sport, options), { initialProps: { sport: "bike" } });
    getter.mockClear();
    rerender({ sport: "run" });
    expect(getter).toHaveBeenCalledWith(expect.objectContaining({ uid: "rider-a", sport: "run" }));
    expect(result.current.activities).toEqual([run]);
    getter.mockClear();
    mocks.user = { uid: "rider-b", isAnonymous: false };
    rerender({ sport: "run" });
    expect(getter).toHaveBeenCalledWith(expect.objectContaining({ uid: "rider-b", sport: "run" }));
    expect(result.current.activities).toEqual([]);
    expect(result.current.loading).toBe(true);
  });
});

it("shows all seven historical power zones even without a current profile FTP", () => {
 seed("bike", [bike]);
 mocks.windowEntries.push(windowEntry({ powerZoneSec: [100, 0, 0, 0, 0, 0, 100] }));
 const { result } = renderHook(() => useFitnessModel("bike", options));
 expect(result.current.mobilePageProps.data.zoneSource).toBe("power");
 expect(result.current.mobilePageProps.data.zones).toHaveLength(7);
 expect(result.current.mobilePageProps.data.zones[0]?.pct).toBe(50);
 expect(result.current.mobilePageProps.data.zones[6]?.pct).toBe(50);
 expect(result.current.mobilePageProps.data.zones.every((zone) => zone.rangeLabel === "")).toBe(true);
});

it("uses valid HR evidence when legacy power zones leave Z7 unknown", () => {
  seed("bike", [bike]);
  // 서버는 Z7이 없는 레거시 파워 배열을 null로 게시하고 유효한 HR 근거를 보존한다.
  mocks.windowEntries.push(windowEntry({ powerZoneSec: null, hrZoneSec: [100, 100, 0, 0, 0] }));
  const { result } = renderHook(() => useFitnessModel("bike", options));
  expect(result.current.mobilePageProps.data.zoneSource).toBe("hr");
  expect(result.current.mobilePageProps.data.zones).toHaveLength(5);
  expect(result.current.mobilePageProps.data.zones[0]?.pct).toBe(50);
  expect(result.current.mobilePageProps.data.zones[1]?.pct).toBe(50);
});


it("숨으면 활동 구독만 멈추고 복귀하는 동안 기존 활동 UI를 유지한다", () => {
  const hook = renderHook(({ active }) => useFitnessModel("bike", { ...options, active }),
    { initialProps: { active: true } });
  act(() => mocks.snapshot?.({ docs: [{ id: bike.id, data: () => bike }] }));
  expect(hook.result.current.loading).toBe(false);
  const subscriptionCount = mocks.subscriptions.mock.calls.length;
  hook.rerender({ active: false });
  expect(mocks.subscriptions).toHaveBeenCalledTimes(subscriptionCount);
  expect(mocks.unsubscribe).toHaveBeenCalled();
  expect(hook.result.current.activities).toEqual([bike]);
  hook.rerender({ active: true });
  expect(mocks.subscriptions.mock.calls.length).toBeGreaterThan(subscriptionCount);
  expect(hook.result.current.loading).toBe(false);
  expect(hook.result.current.activities).toEqual([bike]);
  act(() => mocks.snapshot?.({ docs: [] }));
  expect(hook.result.current.activities).toEqual([]);
});


it("숨은 계정 전환은 목표를 무효화하고 이전 목표 콜백을 차단한다", () => {
  const hook = renderHook(({ active }) => useFitnessModel("bike", { ...options, active }),
    { initialProps: { active: true } });
  const callback = mocks.subscriptionCallbacks.find(entry => entry.path === "goals")!.callback;
  act(() => callback({ empty: false, docs: [{ id: "goal-a", data: () => ({ userId: "rider-a", discipline: "bike" }) }] }));
  expect(hook.result.current.activeGoal?.id).toBe("goal-a");
  hook.rerender({ active: false });
  expect(hook.result.current.activeGoal?.id).toBe("goal-a");
  mocks.user = { uid: "rider-b", isAnonymous: false };
  hook.rerender({ active: false });
  act(() => callback({ empty: false, docs: [{ id: "stale-goal", data: () => ({ userId: "rider-a", discipline: "bike" }) }] }));
  expect(hook.result.current.activeGoal).toBeNull();
  expect(hook.result.current.projection).toBeNull();
});


it("목표 교체와 빈 목표는 이전 projection을 지우고 늦은 목표 projection을 차단한다", () => {
  const hook = renderHook(() => useFitnessModel("bike", options));
  const goal = mocks.subscriptionCallbacks.find(entry => entry.path === "goals")!.callback;
  act(() => goal({ empty: false, docs: [{ id: "goal-a", data: () => ({ userId: "rider-a", discipline: "bike" }) }] }));
  const oldProjection = mocks.subscriptionCallbacks.at(-1)!.callback;
  act(() => oldProjection({ exists: () => true, data: () => ({ goalId: "goal-a" }) }));
  expect(hook.result.current.projection?.goalId).toBe("goal-a");
  act(() => goal({ empty: false, docs: [{ id: "goal-b", data: () => ({ userId: "rider-a", discipline: "bike" }) }] }));
  expect(hook.result.current.projection).toBeNull();
  act(() => oldProjection({ exists: () => true, data: () => ({ goalId: "goal-a" }) }));
  expect(hook.result.current.projection).toBeNull();
  const newProjection = mocks.subscriptionCallbacks.at(-1)!.callback;
  act(() => newProjection({ exists: () => true, data: () => ({ goalId: "goal-b" }) }));
  expect(hook.result.current.projection?.goalId).toBe("goal-b");
  act(() => goal({ empty: true, docs: [] }));
  expect(hook.result.current.projection).toBeNull();
  act(() => newProjection({ exists: () => true, data: () => ({ goalId: "goal-b" }) }));
  expect(hook.result.current.projection).toBeNull();
});


it("fresh snapshot 전 채택한 캐시도 TTL 후 복귀하면 기존 UI를 보존한다", () => {
  seed("bike", [bike]);
  const hook = renderHook(({ active }) => useFitnessModel("bike", { ...options, active }),
    { initialProps: { active: true } });
  expect(hook.result.current.loading).toBe(false);
  expect(hook.result.current.activities).toEqual([bike]);
  hook.rerender({ active: false });
  const future = Date.now() + 11 * 60 * 1000;
  vi.spyOn(Date, "now").mockReturnValue(future);
  hook.rerender({ active: true });
  expect(hook.result.current.loading).toBe(false);
  expect(hook.result.current.activities).toEqual([bike]);
});


it("복귀 후 같은 목표 구독을 다시 연결할 때 기존 projection을 보존한다", () => {
  const hook = renderHook(({ active }) => useFitnessModel("bike", { ...options, active }),
    { initialProps: { active: true } });
  const goalSnapshot = { empty: false, docs: [{ id: "goal-a", data: () => ({ userId: "rider-a", discipline: "bike" }) }] };
  act(() => mocks.subscriptionCallbacks.find(entry => entry.path === "goals")!.callback(goalSnapshot));
  act(() => mocks.subscriptionCallbacks.at(-1)!.callback({ exists: () => true, data: () => ({ goalId: "goal-a" }) }));
  hook.rerender({ active: false });
  hook.rerender({ active: true });
  act(() => mocks.subscriptionCallbacks.filter(entry => entry.path === "goals").at(-1)!.callback(goalSnapshot));
  expect(hook.result.current.projection?.goalId).toBe("goal-a");
});

it("잘린 윈도는 부분 존·MMP·부하·수영 근거를 전체 합계로 표시하지 않는다", () => {
  seed("bike", [bike]);
  mocks.truncated = true;
  mocks.windowEntries.push(windowEntry({ powerZoneSec: [100, 0, 0, 0, 0, 0, 100], mmp: { "5s": 900 } }));
  const { result } = renderHook(() => useFitnessModel("bike", options));
  expect(result.current.activityWindowIncomplete).toBe(true);
  expect(result.current.derivedMetricsError).toBe(true);
  expect(result.current.integratedLoadFocus).toBeNull();
  expect(result.current.metricsMap.size).toBe(0);
  expect(result.current.zoneDistribution).toBeNull();
  expect(result.current.powerCurveProgressions.every(period => period.points.length === 0)).toBe(true);
  expect(result.current.mobilePageProps.data.zoneSource).toBe("none");
});

it("활동 경로와 thumbnail은 상태 및 계정별 캐시에 넣지 않는다", () => {
  const hook = renderHook(() => useFitnessModel("bike", options));
  act(() => mocks.snapshot!({ docs: [{ id: bike.id, data: () => ({ ...bike, thumbnailTrack: [[1, 2]], track: [[3, 4]] }) as Activity }] }));
  expect(hook.result.current.activities).toEqual([bike]);
  expect(cache.getTrainingSurfaceCache<{activities: Activity[]}>({uid: "rider-a", surface: "fitness", sport: "bike", locale: "ko", range: 90})?.activities).toEqual([bike]);
});

it("코치 종목을 바꿔도 같은 기간의 전체 활동은 한 번만 구독하고 범위와 계정은 분리한다", () => {
  const hook = renderHook((sport: string) => useFitnessModel(sport), { initialProps: "bike" });
  const activityCount = () => mocks.subscriptions.mock.calls.filter(([path]) => path === "activities").length;
  const initial = mocks.snapshot!;
  act(() => initial({ docs: [bike, run].map(item => ({ id: item.id, data: () => item })) }));
  hook.rerender("run");
  expect(hook.result.current.disciplineActivities).toEqual([run]);
  hook.rerender("swim");
  expect(hook.result.current.disciplineActivities).toEqual([]);
  hook.rerender("bike");
  expect(activityCount()).toBe(1);
  act(() => initial({ docs: [{ id: run.id, data: () => run }] }));
  expect(hook.result.current.activities).toEqual([run]);
  hook.rerender("tri");
  expect(activityCount()).toBe(2);
  expect(hook.result.current.activities).toEqual([]);
  const previous = mocks.snapshot!;
  mocks.user = { uid: "rider-b", isAnonymous: false };
  hook.rerender("tri");
  expect(activityCount()).toBe(3);
  act(() => previous({ docs: [{ id: bike.id, data: () => bike }] }));
  expect(hook.result.current.activities).toEqual([]);
});

it("구독을 유지한 채 종목을 바꾸면 새 시계열 확인 전까지 활동으로 부하를 추정하지 않는다", () => {
  const hook = renderHook((sport: string) => useFitnessModel(sport), { initialProps: "bike" });
  act(() => mocks.snapshot!({ docs: [{ id: run.id, data: () => ({ ...run, tss: 70 }) }] }));
  mocks.timeseriesLoaded = false;
  hook.rerender("run");
  expect(hook.result.current.activities).toHaveLength(1);
  expect(hook.result.current.timeseriesLoaded).toBe(false);
  expect(hook.result.current.currentPoint).toBeNull();
  expect(hook.result.current.fitnessData).toEqual([]);
  mocks.timeseriesLoaded = true;
  mocks.timeseriesError = new Error("unavailable");
  hook.rerender("run");
  expect(hook.result.current.currentPoint).toBeNull();
  mocks.timeseriesError = null;
  hook.rerender("run");
  expect(hook.result.current.currentPoint?.dailyLoad).toBe(70);
});

it("통합에서도 시계열이 확인될 때까지 활동 기반 대체값을 노출하지 않는다", () => {
  mocks.timeseriesLoaded = false;
  const hook = renderHook(() => useFitnessModel("tri"));
  act(() => mocks.snapshot!({ docs: [{ id: run.id, data: () => ({ ...run, tss: 70 }) }] }));
  expect(hook.result.current.triFitnessBreakdown.run.fitness).toEqual([]);
  expect(hook.result.current.currentPoint).toBeNull();
  mocks.timeseriesLoaded = true;
  hook.rerender();
  expect(hook.result.current.triFitnessBreakdown.run.fitness.at(-1)?.dailyLoad).toBe(70);
});

it("통합에서 러닝을 기다리는 동안 자전거만으로 총합을 만들지 않는다", () => {
  const point = { date: "2026-09-06", ctl: 40, atl: 45, tsb: -5, dailyLoad: 70 };
  mocks.timeseries = { discipline: "bike", schemaVersion: 1, computedAt: Date.now(), startDate: point.date,
    endDate: point.date, pointCount: 1, points: [point] };
  mocks.pendingRun = true;
  const hook = renderHook(() => useFitnessModel("tri"));
  expect(hook.result.current.triFitnessBreakdown.bike.fitness).toEqual([point]);
  expect(hook.result.current.currentPoint).toBeNull();
  expect(hook.result.current.combinedLoad).toBeNull();
});

it("이전 조회의 시계열 부재만 남아 있으면 최신 조회까지 대체값을 계산하지 않는다", () => {
  mocks.fresh = false;
  const hook = renderHook(() => useFitnessModel("run"));
  act(() => mocks.snapshot!({ docs: [{ id: run.id, data: () => ({ ...run, tss: 70 }) }] }));
  expect(hook.result.current.currentPoint).toBeNull();
  mocks.fresh = true;
  hook.rerender();
  expect(hook.result.current.currentPoint?.dailyLoad).toBe(70);
});
