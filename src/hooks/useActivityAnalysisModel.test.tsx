import { Activity as ReactActivity } from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { collection, getDoc, onSnapshot } from "firebase/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActivityAnalysisSummary } from "@shared/analysis/activityAnalysisSummary";
import { ACTIVITY_METRICS_VERSION } from "@shared/types/activity-metrics";
import type { Activity, ActivityStreams } from "@shared/types";
import { setDocData } from "../__tests__/mocks/firebase";
import ActivityDetailedCharts from "../features/activity/detail/ActivityDetailedCharts";
import AnalysisTab from "../components/AnalysisTab";
import { useActivityAnalysisModel } from "./useActivityAnalysisModel";

vi.mock("../components/ElevationChart", () => ({ default: () => <div data-testid="performance-chart" /> }));

const mocks = vi.hoisted(() => ({
  user: { uid: "owner" } as { uid: string } | null,
  getStreams: vi.fn(),
}));

vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user }),
}));

vi.mock("./useStrava", () => ({
  useStrava: () => ({ getStreams: mocks.getStreams }),
}));

vi.mock("./useFitnessTimeseries", () => ({
  useFitnessTimeseries: () => ({ timeseries: null }),
}));

vi.mock("../contexts/LocaleContext", () => ({
  useLocale: () => ({ units: "metric", locale: "ko-KR" }),
}));

vi.mock("../components/ZoneDistributionChart", () => ({
  default: ({ title, zones }: { title: string; zones: Array<{ seconds: number }> }) => (
    <div data-testid={`zone-chart-${title}`}>{zones.map(({ seconds }) => seconds).join(",")}</div>
  ),
}));
vi.mock("../components/PowerCurveChart", () => ({
  default: ({ points }: { points: Array<{ maxPower: number }> }) => (
    <div data-testid="power-curve-chart">{points.map(({ maxPower }) => maxPower).join(",")}</div>
  ),
}));

vi.mock("./useActiveBikeProfile", () => ({
  useActiveBikeProfile: () => ({ active: null }),
}));

function makeActivity(id: string, userId = "owner"): Activity {
  return {
    id,
    userId,
    nickname: "Rider",
    profileImage: null,
    type: "Ride",
    createdAt: 1_700_000_000_000,
    startTime: 1_700_000_000_000,
    endTime: 1_700_000_004_000,
    summary: {
      distance: 30,
      ridingTimeMillis: 4_000,
      elapsedTimeMillis: 4_000,
      averageSpeed: 27,
      maxSpeed: 35,
      averageCadence: 80,
      maxCadence: 100,
      averageHeartRate: 140,
      maxHeartRate: 160,
      averagePower: 175,
      maxPower: 300,
      normalizedPower: 190,
      elevationGain: 10,
      calories: 100,
      relativeEffort: 20,
      tss: 30,
      swolf: null,
    },
    thumbnailTrack: "",
    groupId: null,
    groupRideId: null,
    photoCount: 0,
    kudosCount: 0,
    commentCount: 0,
    segmentEffortCount: 0,
    description: "Morning Ride",
    visibility: "everyone",
    gpxPath: null,
    source: "orider",
  };
}

const streams: ActivityStreams = {
  userId: "owner",
  time: [0, 1, 2, 3],
  distance: [0, 10, 20, 30],
  altitude: [10, 11, 12, 13],
  velocity_smooth: [5, 6, 7, 8],
  watts: [100, 200, 300, 400],
  heartrate: [130, 140, 150, 160],
  cadence: [70, 80, 90, 100],
};

function seedActivity(activity: Activity, activityStreams: ActivityStreams = streams) {
  setDocData(`activities/${activity.id}`, activity as unknown as Record<string, unknown>);
  setDocData(`activity_streams/${activity.id}`, {
    userId: activity.userId,
    json: JSON.stringify(activityStreams),
  });
}

describe("useActivityAnalysisModel", () => {
  it("retains loaded analysis and child selections when Activity effects reconnect", async () => {
    const activity = makeActivity("orider_resume");
    seedActivity(activity);
    function Surface() {
      const model = useActivityAnalysisModel(activity.id);
      return model.loadingActivity || !model.activity ? <span>loading</span> : <input aria-label="analysis selection" defaultValue="initial" />;
    }
    const view = render(<ReactActivity mode="visible"><Surface /></ReactActivity>);
    const selection = await screen.findByRole("textbox", { name: "analysis selection" });
    fireEvent.change(selection, { target: { value: "selected" } });
    view.rerender(<ReactActivity mode="hidden"><Surface /></ReactActivity>);
    view.rerender(<ReactActivity mode="visible"><Surface /></ReactActivity>);
    expect(await screen.findByRole("textbox", { name: "analysis selection" })).toHaveValue("selected");
    expect(screen.queryByText("loading")).not.toBeInTheDocument();
  });
  beforeEach(() => {
    mocks.user = { uid: "owner" };
    mocks.getStreams.mockReset();
    vi.mocked(getDoc).mockClear();
    vi.mocked(onSnapshot).mockClear();
    vi.mocked(collection).mockClear();
  });


  it.each([ACTIVITY_METRICS_VERSION, ACTIVITY_METRICS_VERSION - 1])("retains saved cadence without inventing stream availability at version %s", async version => {
    const activity = {...makeActivity("orider_saved_cadence"), summary: {distance:30,ridingTimeMillis:4000}} as Activity;
    setDocData(`activities/${activity.id}`, activity as unknown as Record<string,unknown>);
    setDocData(`activity_metrics/${activity.id}`, {version,discipline:"bike",cyclingMetrics:{cadenceStdDev:0}});
    const {result}=renderHook(()=>useActivityAnalysisModel(activity.id));
    await waitFor(()=>expect(result.current.analysisTabProps).not.toBeNull());
    expect(result.current.hasAnalysisStreams).toBe(false);
    expect(result.current.analysisTabProps?.serverMetrics.metrics?.cyclingMetrics?.cadenceStdDev).toBe(0);
  });

  it("opens analysis for a saved maximum speed without raw streams", async () => {
    const activity = { ...makeActivity("orider_saved_speed"), summary: { distance: 30, ridingTimeMillis: 4000 } } as Activity;
    setDocData(`activities/${activity.id}`, activity as unknown as Record<string, unknown>);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, discipline: "bike", maxSpeedKph: 56 });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.analysisTabProps?.serverMetrics.metrics?.maxSpeedKph).toBe(56));
    expect(result.current.hasAnalysisStreams).toBe(false);
  });

  it.each([{ inputPending: true, maxSpeedKph: 56 }, { inputCoverage: "pending", maxSpeedKph: 56 }, { maxSpeedKph: 300 }, {}])("does not promote pending or empty saved evidence %j", async extra => {
    const activity = {...makeActivity("orider_unready_saved"), summary: {distance:30,ridingTimeMillis:4000}} as Activity;
    setDocData(`activities/${activity.id}`, activity as unknown as Record<string,unknown>);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, ...extra,
      ...("inputPending" in extra || "inputCoverage" in extra ? { cyclingMetrics: { cadenceStdDev: 7.2 } } : {}) });
    const {result}=renderHook(()=>useActivityAnalysisModel(activity.id));
    await waitFor(()=>expect(result.current.serverMetrics.status).toBe("ready"));
    expect(result.current.analysisTabProps).toBeNull();
    expect(result.current.hasAnalysisStreams).toBe(false);
  });

  const analysisSummary: ActivityAnalysisSummary = {
    schemaVersion: 1,
    // native LapData 평균 속도는 km/h: 1km / 100초 = 36km/h (스트림 m/s와 구분).
    laps: [{ number: 4, distanceKm: 1, durationMs: 100_000, avgSpeed: 36, avgHeartRate: 150 }, {}],
    caloriesFallbackKcal: 42.4,
    hasAnalysisStreams: true,
    sensors: {
      hasHeartRateStream: true, hasRejectedHeartRateStream: false,
      hasCadenceStream: false, hasRejectedCadenceStream: false,
      hasPowerStream: false, hasRejectedPowerStream: true, hasReliablePower: false,
      averageHeartRate: 150, maxHeartRate: 170, averageCadence: null, maxCadence: null,
      averagePower: null, maxPower: null, heartRateSource: "sensorStreamsV1", powerSource: null,
      rejections: [{ channel: "power", source: "sensorStreamsV1", reason: "duration_mismatch" }],
    },
    correctedAverages: {
      averageHeartRate: 150, maxHeartRate: 170, averageCadence: null, maxCadence: null,
      averagePower: null, maxPower: null, normalizedPower: null, tss: null,
    },
  };
  const streamReads = () => vi.mocked(getDoc).mock.calls.filter(([ref]) => (
    ref as unknown as { path: string }
  ).path.startsWith("activity_streams/"));

  it("retains the producer-confirmed saved summary while the next source revision is pending", async () => {
    const activity = makeActivity("preserved-pending-summary"); seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: 1, analysisSummary, inputPending: true, inputCoverage: "pending", savedInputCoverage: "complete", avgHr: 150 });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary));
    expect(result.current.serverMetrics.status).toBe("stale");
    expect(result.current.serverMetrics.metrics?.inputCoverage).toBe("complete");
    expect(streamReads()).toHaveLength(0);
  });

  it("selects historical metrics and saved summary without reading today's raw streams", async () => {
    const activity = makeActivity("saved-analysis-selection");
    activity.summary.averageHeartRate = 199; activity.summary.ridingTimeMillis = 999_000;
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, avgHr: 180, analysisSummary });
    const oldSummary = structuredClone(analysisSummary); oldSummary.correctedAverages.averageHeartRate = 123; oldSummary.caloriesFallbackKcal = 17.4;
    const selected = { revisionId: "a".repeat(64), metrics: { version: 1, avgHr: 123, durationSec: 120, movingTimeSec: 100, analysisSummary: oldSummary } as never };
    const { result, rerender } = renderHook(({ saved }) => useActivityAnalysisModel(activity.id, undefined, saved), { initialProps: { saved: selected as typeof selected | undefined } });
    await waitFor(() => expect(result.current.serverMetrics.metrics?.avgHr).toBe(123));
    expect(result.current.analysisTabProps?.analysisSummary?.correctedAverages.averageHeartRate).toBe(123);
    expect(result.current.analysisTabProps?.summary).toMatchObject({ averageHeartRate: 123, ridingTimeMillis: 120_000, movingTimeSec: 100, distance: null });
    render(<AnalysisTab {...result.current.analysisTabProps!} />);
    expect(screen.getByText("17")).toBeInTheDocument();
    expect(screen.queryByText("42")).not.toBeInTheDocument();

    expect(result.current.overview.enabled).toBe(false);
    await act(async () => { result.current.requestStreams(); });
    expect(streamReads()).toHaveLength(0); expect(result.current.streams).toBeNull();
    rerender({ saved: undefined });
    await waitFor(() => expect(result.current.serverMetrics.metrics?.avgHr).toBe(180));
  });

  it.each([null,{uid:"visitor"}])("uses selected public history without current stream/overview mixing for %j",async viewer=>{
    mocks.user=viewer;const activity=makeActivity("public-saved-selection");
    const selected={revisionId:"a".repeat(64),metrics:{version:1,avgHr:123,durationSec:120,movingTimeSec:100,analysisSummary:{...analysisSummary,correctedAverages:{...analysisSummary.correctedAverages,averageHeartRate:123}}} as never};
    const input={activity,metrics:{status:"ready" as const,metrics:{version:ACTIVITY_METRICS_VERSION,avgHr:180} as never},accessRevision:"current",onAccessRevoked:vi.fn()};
    const {result,rerender}=renderHook(({saved})=>useActivityAnalysisModel(activity.id,input,saved),{initialProps:{saved:selected as typeof selected|undefined}});
    await waitFor(()=>expect(result.current.serverMetrics.metrics?.avgHr).toBe(123));
    expect(result.current.isActivityOwner).toBe(false);expect(result.current.overview.enabled).toBe(false);
    expect(result.current.streams).toBeNull();expect(result.current.analysisTabProps?.summary.averageHeartRate).toBe(123);
    act(()=>result.current.requestStreams());expect(mocks.getStreams).not.toHaveBeenCalled();
    rerender({saved:undefined});expect(result.current.serverMetrics.metrics?.avgHr).toBe(180);
  });

  it("loads embedded detail streams once after the chart CTA and keeps summary entry at zero", async () => {
    const activity = makeActivity("orider_chart_cta");
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, analysisSummary });
    function DetailHarness() {
      const model = useActivityAnalysisModel(activity.id);
      return <ActivityDetailedCharts model={model} />;
    }
    render(<DetailHarness />);
    await waitFor(() => expect(screen.getByRole("button", { name: "상세 차트 보기" })).toBeInTheDocument());
    expect(streamReads()).toHaveLength(0);
    expect(mocks.getStreams).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "상세 차트 보기" }));
    await waitFor(() => expect(screen.getByTestId("performance-chart")).toBeInTheDocument());
    expect(streamReads()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "상세 차트 접기" }));
    fireEvent.click(screen.getByRole("button", { name: "상세 차트 보기" }));
    expect(streamReads()).toHaveLength(1);
    expect(mocks.getStreams).not.toHaveBeenCalled();
  });

  it("uses final owner summary with zero stream reads and loads only on explicit demand", async () => {
    const activity = makeActivity("orider_summary");
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, analysisSummary, avgHr: 150 });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary));
    expect(streamReads()).toHaveLength(0);
    expect(mocks.getStreams).not.toHaveBeenCalled();
    expect(result.current.streams).toBeNull();
    expect(result.current.hasAnalysisStreams).toBe(true);
    expect(result.current.displayedSummary).toMatchObject(analysisSummary.correctedAverages);
    expect(result.current.analysisTabProps?.suppressServerPowerMetrics).toBe(true);
    render(<AnalysisTab {...result.current.analysisTabProps!} />);
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("36.0 km/h")).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    await act(async () => { result.current.requestStreams(); });
    await waitFor(() => expect(result.current.streams).not.toBeNull());
    await act(async () => { result.current.requestStreams(); });
    expect(streamReads()).toHaveLength(1);
    // 기온/차트용 스트림을 읽어도 확정 센서 판정·랩은 서버 요약을 유지한다.
    expect(result.current.displayedSummary?.averagePower).toBeNull();
    expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary);
  });

  it("reads v3 nested final summaries without loading provider streams", async () => {
    const activity = { ...makeActivity("strava_12345"), source: "strava", stravaActivityId: 12345 } as Activity;
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { schemaVersion: 3, status: "final", metrics: { version: ACTIVITY_METRICS_VERSION, analysisSummary } });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary));
    expect(mocks.getStreams).not.toHaveBeenCalled();
    expect(streamReads()).toHaveLength(0);
  });

  it("preserves final v3 stale metadata and payload version", async () => {
    const activity = makeActivity("orider_v3_stale_summary");
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { schemaVersion: 3, status: "final", stale: true,
      version: 999, metrics: { version: ACTIVITY_METRICS_VERSION, analysisSummary } });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary));
    expect(result.current.serverMetrics.status).toBe("stale");
    expect(result.current.serverMetrics.metrics?.version).toBe(ACTIVITY_METRICS_VERSION);
    expect(streamReads()).toHaveLength(0);
  });

  it("does not fall back before the first metrics snapshot resolves", async () => {
    const activity = makeActivity("orider_delayed_summary");
    seedActivity(activity);
    const original = vi.mocked(onSnapshot).getMockImplementation()!;
    let deliver!: () => void;
    const snapshotSpy = vi.mocked(onSnapshot).mockImplementation((...args: Parameters<typeof onSnapshot>) => {
      if ((args[0] as unknown as { path: string }).path === `activity_metrics/${activity.id}`) {
        deliver = () => { original(...args); };
        return () => {};
      }
      return original(...args);
    });
    try {
      const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
      await waitFor(() => expect(result.current.activity?.id).toBe(activity.id));
      expect(result.current.serverMetrics.status).toBe("loading");
      expect(streamReads()).toHaveLength(0);
      await act(async () => {
        setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, analysisSummary });
        deliver();
      });
      expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary);
      expect(streamReads()).toHaveLength(0);
    } finally {
      snapshotSpy.mockImplementation(original);
    }
  });

  it.each(["pending", "invalid", "unknown"])("never serves a v3 %s payload containing a summary", async (status) => {
    const activity = makeActivity(`orider_v3_${status}`);
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { schemaVersion: 3, status, version: ACTIVITY_METRICS_VERSION, metrics: { analysisSummary } });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.activity?.id).toBe(activity.id));
    expect(result.current.serverMetrics.metrics).toBeNull();
    expect(result.current.analysisTabProps?.analysisSummary).toBeUndefined();
    if (status === "pending") expect(streamReads()).toHaveLength(0);
  });

  it("owner probe never subscribes to visitor metrics or requests streams before public access", async () => {
    const activity = makeActivity("orider_probe", "another-owner");
    seedActivity(activity);
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id, undefined, undefined, { ownerProbeOnly: true }));
    await waitFor(() => expect(result.current.activity?.id).toBe(activity.id));
    expect(result.current.isActivityOwner).toBe(false);
    expect(vi.mocked(onSnapshot).mock.calls.some(([ref]) => String((ref as { path?: string }).path).includes("activity_metrics"))).toBe(false);
    expect(streamReads()).toHaveLength(0);
  });

  it("uses corrected nulls with no server sensor candidates", async () => {
    const activity = makeActivity("orider_no_sensor_summary");
    seedActivity(activity);
    const summary = { ...analysisSummary, sensors: null };
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, analysisSummary: summary });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.analysisTabProps?.analysisSummary).toEqual(summary));
    expect(result.current.avgPowerValue).toBeNull();
    expect(result.current.normalizedPowerValue).toBeNull();
    expect(streamReads()).toHaveLength(0);
  });

  it("waits for metrics and rejects provisional summaries before final arrival", async () => {
    const activity = makeActivity("orider_pending_summary");
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, inputPending: true, analysisSummary });
    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.serverMetrics.metrics?.inputPending).toBe(true));
    expect(result.current.analysisTabProps).toBeNull();
    expect(streamReads()).toHaveLength(0);
    await act(async () => { setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, inputPending: false, analysisSummary }); });
    expect(result.current.analysisTabProps?.analysisSummary).toEqual(analysisSummary);
    expect(streamReads()).toHaveLength(0);
  });

  it("falls back for historical metrics and never reuses an explicit request across accounts", async () => {
    const activity = makeActivity("orider_historical_summary");
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION });
    const { result, rerender } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.streams).not.toBeNull());
    expect(streamReads()).toHaveLength(1);
    await act(async () => { setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, analysisSummary }); });
    await act(async () => { result.current.requestStreams(); });
    await waitFor(() => expect(result.current.streams).not.toBeNull());
    mocks.user = { uid: "viewer" };
    rerender();
    expect(result.current.streams).toBeNull();
  });

  it("loads an owner activity and inline streams into complete AnalysisTab props", async () => {
    const activity = makeActivity("orider_owner");
    seedActivity(activity);
    setDocData("activity_metrics/orider_owner", {
      // version 없는 문서는 이제 stale 로 격하된다 (#2237) — 정상 경로 테스트라 현재 버전을 심는다.
      version: ACTIVITY_METRICS_VERSION,
      computedAt: 1_700_000_000_000,
      movingTimeSec: 3,
      pauseTimeSec: 1,
      np: 190,
      tss: 30,
      trimp: 20,
      avgPower: 175,
      avgHr: 140,
      powerZoneSec: [1, 2, 3, 4, 5, 6, 7],
      hrZoneSec: [1, 2, 3, 4, 5],
      mmp: { "5s": 500 },
    });

    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));

    await waitFor(() => expect(result.current.loadingActivity).toBe(false));
    await waitFor(() => expect(result.current.streams).not.toBeNull());

    expect(result.current.activity?.id).toBe(activity.id);
    expect(result.current.isActivityOwner).toBe(true);
    expect(result.current.serverMetrics.status).toBe("ready");
    expect(result.current.streamSensorSummary?.averagePower).toBe(250);
    expect(result.current.displayedSummary?.averagePower).toBe(250);
    expect(result.current.avgPowerValue).toBe(250);
    expect(result.current.normalizedPowerValue).toBeNull();
    expect(result.current.hasAnalysisStreams).toBe(true);
    expect(result.current.analysisTabProps).toMatchObject({
      activityId: activity.id,
      isOwner: true,
      startTime: activity.startTime,
      sport: "ride",
      suppressServerPowerMetrics: false,
      suppressServerHeartRateMetrics: false,
      suppressServerCadenceMetrics: false,
      summary: {
        averagePower: 250,
        movingTimeSec: 3,
        pauseTimeSec: 1,
      },
    });
    expect(result.current.analysisTabProps?.streams.watts).toEqual(streams.watts);
    render(<AnalysisTab {...result.current.analysisTabProps!} />);
    expect(screen.getByText("190")).toBeInTheDocument();
    expect(screen.getByText("30")).toBeInTheDocument();
    expect(screen.getByText("20")).toBeInTheDocument();
    expect(screen.getByTestId("zone-chart-파워 존")).toHaveTextContent("1,2,3,4,5,6,7");
    expect(screen.getByTestId("power-curve-chart")).toHaveTextContent("500");
    expect(onSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ path: `activity_metrics/${activity.id}` }),
      expect.any(Function),
      expect.any(Function),
    );
    expect(vi.mocked(onSnapshot).mock.calls.filter(([ref]) => (
      ref as unknown as { path: string }
    ).path === `activity_metrics/${activity.id}`)).toHaveLength(1);
    expect(vi.mocked(onSnapshot).mock.calls.filter(([ref]) => (
      ref as unknown as { path: string }
    ).path === `activity_metrics_public/${activity.id}`)).toHaveLength(0);
  });

  it("loads Apple Health route and sensor streams through the canonical activity path", async () => {
    const activity = {
      ...makeActivity("hs_044dd41d554ece74f6fbd3c8a0030b21"),
      source: "apple_health",
    } as Activity;
    const healthStreams: ActivityStreams = {
      ...streams,
      latlng: [[37.5, 127], [37.51, 127.01], [37.52, 127.02], [37.53, 127.03]],
    };
    seedActivity(activity, healthStreams);

    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));

    await waitFor(() => expect(result.current.loadingActivity).toBe(false));
    await waitFor(() => expect(result.current.streams).not.toBeNull());

    expect(result.current.streams?.latlng).toEqual(healthStreams.latlng);
    expect(result.current.analysisProjection?.streams.altitude).toEqual(healthStreams.altitude);
    expect(result.current.hasAnalysisStreams).toBe(true);
    expect(result.current.analysisTabProps?.sport).toBe("ride");
    expect(mocks.getStreams).not.toHaveBeenCalled();
  });

  it("keeps production-shaped pause-gapped HR in the analysis model without rewriting moving time", async () => {
    const sampleCount = 9_388;
    const pauseGaps = new Map([
      [1_000, 1_000],
      [3_000, 1_000],
      [5_000, 1_000],
      [7_000, 1_000],
      [9_000, 1_815],
    ]);
    let elapsedSec = 0;
    const time = Array.from({ length: sampleCount }, (_, index) => {
      if (index > 0) elapsedSec += 1 + (pauseGaps.get(index) ?? 0);
      return elapsedSec;
    });
    const heartrate = Array.from({ length: sampleCount }, (_, index) => 93 + index % 94);
    const activity = {
      ...makeActivity("strava_19949890213"),
      endTime: 1_700_015_203_000,
      summary: {
        ...makeActivity("strava_19949890213").summary,
        elapsedTimeMillis: undefined,
        ridingTimeMillis: 9_385_000,
      },
    } as Activity;
    seedActivity(activity, {
      userId: activity.userId,
      time,
      distance: time.map((_, index) => index * 5),
      altitude: time.map((_, index) => 10 + index % 100),
      heartrate,
    });

    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));

    await waitFor(() => expect(result.current.loadingActivity).toBe(false));
    await waitFor(() => expect(result.current.streams).not.toBeNull());

    expect(time.at(-1)).toBe(15_202);
    expect(result.current.sensorSelectionContext).toMatchObject({
      legacyDurationSec: 9_385,
      explicitDurationSec: 15_203,
    });
    expect(result.current.streamSensorSummary).toMatchObject({
      hasHeartRateStream: true,
      hasRejectedHeartRateStream: false,
      heartRateSource: "heartrate",
    });
    expect(result.current.displayedSummary).toMatchObject({
      ridingTimeMillis: 9_385_000,
      averageHeartRate: result.current.streamSensorSummary?.averageHeartRate,
      maxHeartRate: 186,
    });
    expect(result.current.displayedSummary?.elapsedTimeMillis).toBeUndefined();
    expect(result.current.analysisProjection?.streams.heartrate).toHaveLength(sampleCount);
    expect(result.current.analysisTabProps?.streams.heartrate).toHaveLength(sampleCount);
    expect(result.current.hasStreamHeartRateCandidate).toBe(true);
    expect(result.current.hasAnalysisStreams).toBe(true);
  });

  it("reads the public metrics projection for another rider and never subscribes to social or photo data", async () => {
    mocks.user = { uid: "viewer" };
    const activity = makeActivity("orider_public", "owner");
    seedActivity(activity);

    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));

    await waitFor(() => expect(result.current.loadingActivity).toBe(false));
    await waitFor(() => expect(result.current.streams).not.toBeNull());

    expect(result.current.isActivityOwner).toBe(false);
    // 공개 문서가 없으면 missing — 예전엔 여기서 구독 자체를 막아(`disabled`) 타인의 공개
    // 활동 분석이 영구히 빈 화면이었다.
    expect(result.current.serverMetrics.status).toBe("missing");
    expect(collection).not.toHaveBeenCalled();
    const subscribedPaths = vi.mocked(onSnapshot).mock.calls
      .map(([ref]) => (ref as { path?: string }).path ?? "");
    // owner-only 정본은 건드리지 않는다(rules 가 거부한다). 공개 projection 만 읽는다.
    expect(subscribedPaths).not.toContain(`activity_metrics/${activity.id}`);
    expect(subscribedPaths).toContain(`activity_metrics_public/${activity.id}`);
    expect(subscribedPaths).not.toEqual(expect.arrayContaining([
      expect.stringContaining("kudos"),
      expect.stringContaining("comments"),
      expect.stringContaining("activity_photos"),
    ]));
  });

  it("공개 비소유자의 정상 승인 센서는 공개 서버 분석 projection을 그대로 유지한다", async () => {
    mocks.user = { uid: "viewer" };
    const activity = makeActivity("orider_public_accepted", "owner");
    seedActivity(activity);
    setDocData(`activity_metrics_public/${activity.id}`, {
      version: ACTIVITY_METRICS_VERSION,
      np: 999,
      avgPower: 998,
      avgHr: 197,
      cyclingDynamics: {
        source: "records",
        sampleCount: 10,
        validSampleCount: 9,
        coverage: 0.9,
        balance: { leftAvgPct: 49, rightAvgPct: 51, asymmetryPct: 2 },
      },
      contextSnapshot: { ftp: 400 },
    });

    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.serverMetrics.status).toBe("ready"));
    await waitFor(() => expect(result.current.analysisTabProps).not.toBeNull());

    expect(result.current.serverMetrics.metrics).toMatchObject({ np: 999, avgPower: 998, avgHr: 197 });
    // 활동 단위 분석의 기준값도 뷰어에게 그대로 전달된다 (P1).
    expect(result.current.serverMetrics.metrics?.contextSnapshot).toEqual({ ftp: 400 });
    expect(result.current.analysisTabProps).toMatchObject({
      isOwner: false,
      suppressServerPowerMetrics: false,
      suppressServerHeartRateMetrics: false,
      summary: { averagePower: 250, averageHeartRate: 145 },
    });

    render(<AnalysisTab {...result.current.analysisTabProps!} />);

    expect(screen.queryByTestId("analysis-missing")).not.toBeInTheDocument();
    expect(screen.getByText("999")).toBeInTheDocument();
    expect(screen.getByText("998")).toBeInTheDocument();
    expect(screen.getByText("197")).toBeInTheDocument();
    expect(screen.getByText("사이클링 다이내믹스")).toBeInTheDocument();
    expect(vi.mocked(onSnapshot).mock.calls.filter(([ref]) => (
      ref as unknown as { path: string }
    ).path === `activity_metrics_public/${activity.id}`)).toHaveLength(1);
  });

  it("updates the composed tab through one model subscription and preserves standalone tab reads", async () => {
    const activity = makeActivity("composed_metrics");
    seedActivity(activity);
    setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, np: 190 });
    function ComposedAnalysis() {
      const model = useActivityAnalysisModel(activity.id);
      return model.analysisTabProps ? <AnalysisTab {...model.analysisTabProps} /> : null;
    }
    const { unmount } = render(<ComposedAnalysis />);
    await screen.findByText("190");
    await act(async () => {
      setDocData(`activity_metrics/${activity.id}`, { version: ACTIVITY_METRICS_VERSION, np: 210 });
    });
    expect(screen.getByText("210")).toBeInTheDocument();
    expect(screen.queryByText("190")).not.toBeInTheDocument();
    const metricsReads = () => vi.mocked(onSnapshot).mock.calls.filter(([ref]) => (
      ref as unknown as { path: string }
    ).path === `activity_metrics/${activity.id}`);
    expect(metricsReads()).toHaveLength(1);
    unmount();
    render(<AnalysisTab activityId={activity.id} isOwner streams={streams} />);
    expect(screen.getByText("210")).toBeInTheDocument();
    expect(metricsReads()).toHaveLength(2);
  });

  it("공개 비소유자의 거부된 파워·심박 후보는 AnalysisTab에서 과거 서버 지표로 되살아나지 않는다", async () => {
    mocks.user = { uid: "viewer" };
    const activity = makeActivity("orider_public_rejected", "owner");
    seedActivity(activity, {
      userId: activity.userId,
      time: [0, 1, 2, 3],
      distance: [0, 10, 20, 30],
      watts: [250, 250, 250, 250],
      heartrate: [150, 150, 150, 150],
      cadence: [0, 85, 86, 0],
      sensorStreamsV1: {
        version: 1,
        timeUnit: "relative_seconds",
        resolutionSeconds: 1,
        timeOriginEpochMs: activity.startTime,
        time: [0, 1, 2, 3],
        watts: [200, null, null, null],
        heartrate: [145, null, null, null],
      },
    } as unknown as ActivityStreams);
    setDocData(`activity_metrics_public/${activity.id}`, {
      version: ACTIVITY_METRICS_VERSION,
      np: 999,
      avgPower: 998,
      avgHr: 197,
      cyclingDynamics: {
        source: "records",
        sampleCount: 10,
        validSampleCount: 9,
        coverage: 0.9,
        balance: { leftAvgPct: 49, rightAvgPct: 51, asymmetryPct: 2 },
      },
    });

    const { result } = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.serverMetrics.status).toBe("ready"));
    await waitFor(() => expect(result.current.analysisTabProps).not.toBeNull());

    expect(result.current.streamSensorSummary).toMatchObject({
      hasRejectedPowerStream: true,
      hasRejectedHeartRateStream: true,
      hasRejectedCadenceStream: true,
      averagePower: null,
      averageHeartRate: null,
    });
    expect(result.current.analysisTabProps).toMatchObject({
      suppressServerPowerMetrics: true,
      suppressServerHeartRateMetrics: true,
      suppressServerCadenceMetrics: true,
      summary: { averagePower: null, averageHeartRate: null },
    });

    render(<AnalysisTab {...result.current.analysisTabProps!} />);

    expect(screen.queryByText("999")).not.toBeInTheDocument();
    expect(screen.queryByText("998")).not.toBeInTheDocument();
    expect(screen.queryByText("197")).not.toBeInTheDocument();
    expect(screen.queryByText("파워 분석")).not.toBeInTheDocument();
    expect(screen.queryByText("심박 분석")).not.toBeInTheDocument();
    expect(screen.queryByText("사이클링 다이내믹스")).not.toBeInTheDocument();
  });

  it("retains authorized identity and healthy streams when optional summary is absent", async () => {
    const activity = makeActivity("orider_missing_summary");
    seedActivity({...activity, summary: null} as unknown as Activity);
    const {result} = renderHook(() => useActivityAnalysisModel(activity.id));
    await waitFor(() => expect(result.current.streams?.distance).toEqual(streams.distance));
    expect(result.current.activityProcessing).toBe(false);
    expect(result.current.activity?.id).toBe(activity.id);
    expect(result.current.activity?.summary.distance).toBeUndefined();
    expect(result.current.activity?.summary.tss).toBeUndefined();
    expect(result.current.hasAnalysisStreams).toBe(true);
    expect(result.current.avgPowerValue).toBe(250);
  });

  it("preserves processing state and retries the activity document after three seconds", async () => {
    vi.useFakeTimers();
    const activity = makeActivity("orider_processing");
    setDocData(`activities/${activity.id}`, { userId: activity.userId });
    const timerSpy = vi.spyOn(window, "setTimeout");

    try {
      const { result } = renderHook(() => useActivityAnalysisModel(activity.id));

      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.loadingActivity).toBe(false);
      expect(result.current.activityProcessing).toBe(true);
      expect(result.current.activity).toBeNull();
      expect(timerSpy).toHaveBeenCalledWith(expect.any(Function), 3000);

      seedActivity(activity);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(result.current.loadingActivity).toBe(false);
      expect(result.current.activityProcessing).toBe(false);
      expect(result.current.activity?.id).toBe(activity.id);
    } finally {
      timerSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("backs off processing reads, stops at six, and resets on manual retry, activity and account changes", async () => {
    vi.useFakeTimers();
    setDocData("activities/processing_a", { userId: "owner" });
    setDocData("activities/processing_b", { userId: "owner" });
    const reads = (id: string) => vi.mocked(getDoc).mock.calls.filter(([ref]) => (
      ref as unknown as { path: string }
    ).path === `activities/${id}`).length;
    const { result, rerender, unmount } = renderHook(({ id }) => useActivityAnalysisModel(id), {
      initialProps: { id: "processing_a" },
    });
    try {
      await act(async () => { await Promise.resolve(); });
      expect(reads("processing_a")).toBe(1);
      for (const [index, delay] of [3000, 6000, 12000, 24000, 30000].entries()) {
        await act(async () => { await vi.advanceTimersByTimeAsync(delay - 1); });
        expect(reads("processing_a")).toBe(index + 1);
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(reads("processing_a")).toBe(index + 2);
      }
      await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
      expect(reads("processing_a")).toBe(6);
      expect(result.current.activityProcessing).toBe(false);
      expect(result.current.activityLoadError).toBeInstanceOf(Error);

      await act(async () => { result.current.retryActivity(); });
      expect(reads("processing_a")).toBe(7);
      expect(result.current.activityLoadError).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(reads("processing_a")).toBe(8);

      rerender({ id: "processing_b" });
      await act(async () => { await Promise.resolve(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(reads("processing_b")).toBe(2);
      expect(reads("processing_a")).toBe(8);

      mocks.user = { uid: "new_account" };
      rerender({ id: "processing_b" });
      await act(async () => { await Promise.resolve(); });
      expect(reads("processing_b")).toBe(3);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(reads("processing_b")).toBe(4);
      unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
      expect(reads("processing_b")).toBe(4);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("ignores a stale in-flight processing read after navigation and unmount", async () => {
    let completeRead!: (value: Awaited<ReturnType<typeof getDoc>>) => void;
    vi.mocked(getDoc).mockImplementationOnce(() => new Promise((resolve) => { completeRead = resolve; }));
    const activity = makeActivity("current_activity");
    seedActivity(activity);
    const { result, rerender, unmount } = renderHook(({ id }) => useActivityAnalysisModel(id), {
      initialProps: { id: "stale_processing" },
    });
    rerender({ id: activity.id });
    await waitFor(() => expect(result.current.activity?.id).toBe(activity.id));
    await act(async () => {
      completeRead({ id: "stale_processing", exists: () => true, data: () => ({ userId: "owner" }) } as Awaited<ReturnType<typeof getDoc>>);
    });
    expect(result.current.activity?.id).toBe(activity.id);
    expect(result.current.activityProcessing).toBe(false);
    unmount();

    vi.mocked(getDoc).mockImplementationOnce(() => new Promise((resolve) => { completeRead = resolve; }));
    const pending = renderHook(() => useActivityAnalysisModel("unmounted_processing"));
    const timerSpy = vi.spyOn(window, "setTimeout");
    pending.unmount();
    await act(async () => {
      completeRead({ id: "unmounted_processing", exists: () => true, data: () => ({ userId: "owner" }) } as Awaited<ReturnType<typeof getDoc>>);
    });
    expect(timerSpy).not.toHaveBeenCalledWith(expect.any(Function), 3000);
    timerSpy.mockRestore();
  });
});
