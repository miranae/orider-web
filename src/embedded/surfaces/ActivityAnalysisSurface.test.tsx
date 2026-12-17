import { SurfaceLoadingContext, createSurfaceLoading } from "../surfaceLoading";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityAnalysisModel } from "../../hooks/useActivityAnalysisModel";
import { MemoryRouter } from "react-router-dom";
import activityCopy from "../../i18n/resources/ko/activity.json";
import RunAnalysisPanel from "../../components/activity/RunAnalysisPanel";
import ActivityAnalysisSurface from "./ActivityAnalysisSurface";

const state = vi.hoisted(() => ({ model: {} as ActivityAnalysisModel, growthHistory: vi.fn() }));
vi.mock("../../hooks/useActivityAnalysisModel", () => ({ useActivityAnalysisModel: () => state.model }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: "owner" } }) }));
vi.mock("../../contexts/LocaleContext", () => ({ useLocale: () => ({ locale: "ko", units: "metric" }) }));
vi.mock("../../hooks/useActivityGrowthHistory", () => ({ useActivityGrowthHistory: state.growthHistory }));
vi.mock("../../components/AnalysisTab", () => ({
  default: ({ testPower, embeddedSections, renderSections }: { testPower?: boolean; embeddedSections?: boolean; renderSections?: (sections: import("../../components/AnalysisTab").ActivityAnalysisSections) => React.ReactNode }) => {
    if (state.model.sport === "run" && state.model.serverMetrics?.metrics) {
      return <RunAnalysisPanel embeddedSections={embeddedSections} metrics={state.model.serverMetrics.metrics} />;
    }
    const power = testPower ? <p>power</p> : null;
    const zones = <p>zones</p>;
    return renderSections ? renderSections({ powerCurve: power, zones }) : <div>stream analysis{power}{zones}</div>;
  },
}));
vi.mock("../../features/activity/detail/ActivityPersonalBenchmark", () => ({ ActivityPersonalBenchmark: () => null }));
vi.mock("../../features/activity/detail/ActivityDetailedCharts", () => ({ default: () => null }));
vi.mock("../../features/activity/detail/ActivityPeakEffortInspector", () => ({ default: () => null, visiblePeakEfforts: () => [] }));
afterEach(cleanup);
beforeEach(() => {
  state.model = {
    activity: { id: "a" }, loadingActivity: false, activityProcessing: false, loadingStreams: false,
    showStreamSpinner: false, streamsError: "offline", analysisTabProps: null,
    retryActivity: vi.fn(), retryStreams: vi.fn(), requestStreams: vi.fn(), overview: { enabled: true, loading: true, response: null, error: false, retry: vi.fn() },
  } as unknown as ActivityAnalysisModel;
});

describe("embedded activity independent overview readiness", () => {
  it("signals shell before overview and keeps stream errors separate", () => {
    const onError = vi.fn(); const onReady = vi.fn();
    const { rerender } = render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={onError} onReady={onReady} />);
    expect(onError).not.toHaveBeenCalled();
    state.model.overview = { ...state.model.overview, loading: false, response: { status: "available", activityId: "a", version: "activity-overview-v1", inputDigest: "d", presentation: { coachSentence: "saved evidence", session: { discipline: "swim" } } } };
    rerender(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={onError} onReady={onReady} />);
    expect(screen.getByText("saved evidence")).toBeInTheDocument();
    expect(onError).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("signals readiness again after visiting another activity error with the same retry key", () => {
    const onReady = vi.fn(); const onError = vi.fn();
    state.model.overview = { ...state.model.overview, loading: false, response: { status: "available", activityId: "a", version: "activity-overview-v1", inputDigest: "d", presentation: { coachSentence: "saved evidence", session: { discipline: "swim" } } } };
    const savedModel = state.model;
    const { rerender } = render(<ActivityAnalysisSurface activityId="a" retryKey={0} onReady={onReady} onError={onError} />);
    expect(onReady).toHaveBeenCalledTimes(1);
    state.model = { ...savedModel, activity: { ...savedModel.activity!, id: "b" }, overview: { ...savedModel.overview, response: null, error: true } };
    rerender(<ActivityAnalysisSurface activityId="b" retryKey={0} onReady={onReady} onError={onError} />);
    expect(onError).toHaveBeenCalledWith("streams_load_failed");
    state.model = savedModel;
    rerender(<ActivityAnalysisSurface activityId="a" retryKey={0} onReady={onReady} onError={onError} />);
    expect(screen.getByText("saved evidence")).toBeInTheDocument();
    expect(onReady).toHaveBeenCalledTimes(3);
    rerender(<ActivityAnalysisSurface activityId="a" retryKey={0} onReady={onReady} onError={onError} />);
    expect(onReady).toHaveBeenCalledTimes(3);
    expect(savedModel.retryActivity).not.toHaveBeenCalled();
    expect(savedModel.retryStreams).not.toHaveBeenCalled();
    expect(savedModel.overview.retry).not.toHaveBeenCalled();
  });
  it("reports the same error separately for each activity entry without duplicate rerender reports", () => {
    state.model.overview = { ...state.model.overview, loading: false, error: true };
    const onError = vi.fn(); const onReady = vi.fn();
    const { rerender } = render(<ActivityAnalysisSurface activityId="a" retryKey={0} onReady={onReady} onError={onError} />);
    state.model = { ...state.model, activity: { ...state.model.activity!, id: "b" } };
    rerender(<ActivityAnalysisSurface activityId="b" retryKey={0} onReady={onReady} onError={onError} />);
    expect(onError).toHaveBeenCalledTimes(2);
    rerender(<ActivityAnalysisSurface activityId="b" retryKey={0} onReady={onReady} onError={onError} />);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onReady).toHaveBeenCalledTimes(2);
  });
  it("retries canonical overview together with streams after host retry", () => {
    const { rerender } = render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={vi.fn()} onReady={vi.fn()} />);
    rerender(<ActivityAnalysisSurface activityId="a" retryKey={1} onError={vi.fn()} onReady={vi.fn()} />);
    expect(state.model.overview.retry).toHaveBeenCalledTimes(1);
    expect(state.model.retryStreams).toHaveBeenCalledTimes(1);
  });
  it("reports stream failure only when overview is also unavailable", () => {
    state.model.overview = { ...state.model.overview, loading: false, error: true };
    const onError = vi.fn();
    render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={onError} onReady={vi.fn()} />);
    expect(onError).toHaveBeenCalledWith("streams_load_failed");
  });
  it("does not hide activity authorization/load failures behind optional overview", () => {
    state.model.activityLoadError = new Error("permission-denied");
    const onError = vi.fn();
    render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={onError} onReady={vi.fn()} />);
    expect(onError).toHaveBeenCalledWith("activity_load_failed");
  });
});

describe("embedded activity analysis missing vs connection failure", () => {
  it("says analysis data is missing (not a connection problem) and tapping it requests streams", () => {
    state.model.streamsError = null;
    state.model.overview = { ...state.model.overview, loading: false, error: false, response: { status: "unavailable", activityId: "a", reason: "metrics_unavailable" } };
    render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={vi.fn()} onReady={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("이 활동에는 보여 줄 분석 데이터가 없어요.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("연결 상태를 확인");
    fireEvent.click(screen.getByRole("button", { name: "이 활동에는 보여 줄 분석 데이터가 없어요." }));
    expect(state.model.requestStreams).toHaveBeenCalledTimes(1);
    expect(state.model.overview.retry).not.toHaveBeenCalled();
  });
  it("keeps the connection message for overview failures and tapping it re-reads overview and streams", () => {
    state.model.overview = { ...state.model.overview, loading: false, error: true };
    render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={vi.fn()} onReady={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /잠시 연결할 수 없어요/ }));
    expect(state.model.overview.retry).toHaveBeenCalledTimes(1);
    expect(state.model.retryStreams).toHaveBeenCalledTimes(1);
  });
  it("leaves the message untappable when loaded streams hold nothing to analyse", () => {
    state.model.streamsError = null;
    state.model.streams = { userId: "u", time: [], distance: [] } as unknown as ActivityAnalysisModel["streams"];
    state.model.overview = { ...state.model.overview, loading: false, error: false, response: { status: "unavailable", activityId: "a", reason: "metrics_unavailable" } };
    render(<ActivityAnalysisSurface activityId="a" retryKey={0} onError={vi.fn()} onReady={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("보여 줄 분석 데이터가 없어요");
    expect(screen.queryByRole("button", { name: /분석 데이터가 없어요/ })).not.toBeInTheDocument();
  });
});


describe("analysis section and first content contract", () => {
  it.each([["power", "K22-2"], ["zones", "K22-3"], ["splits", "K22-4"]])("scrolls once to %s after stored data arrives", async (section, target) => {
    const scroll = vi.fn(function (this: Element) { expect(this).toHaveAttribute("data-testid", target); }); HTMLElement.prototype.scrollIntoView = scroll;
    state.model = { ...state.model, isActivityOwner: true, sport: section === "splits" ? "run" : "ride", streamsError: null,
      serverMetrics: { status: "loading", metrics: null } } as unknown as ActivityAnalysisModel;
    const onFirstContent = vi.fn(), onReady = vi.fn();
    const props = { activityId: "a", retryKey: 0, section, onReady, onFirstContent, onError: vi.fn() };
    const { rerender } = render(<ActivityAnalysisSurface {...props} />);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onFirstContent).not.toHaveBeenCalled();
    expect(scroll).not.toHaveBeenCalled();
    const metrics = section === "splits" ? { discipline: "run", splits: [{ km: 1, paceSec: 300 }] } : { version: 999 };
    state.model = { ...state.model, serverMetrics: { status: "ready", metrics },
      analysisTabProps: { testPower: true }, overview: { ...state.model.overview, loading: false } } as unknown as ActivityAnalysisModel;
    rerender(<ActivityAnalysisSurface {...props} />);
    await waitFor(() => expect(onFirstContent).toHaveBeenCalledTimes(1));
    expect(onFirstContent).toHaveBeenCalledBefore(scroll);
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender(<ActivityAnalysisSurface {...props} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(onFirstContent).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("handles late running splits once per attempt (pointer input: %s)", async touched => {
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    const props = { activityId: "a", retryKey: 0, section: "splits", onReady: vi.fn(), onFirstContent: vi.fn(), onError: vi.fn() };
    const updateSplits = (splits: { km: number; paceSec: number }[]) => {
      state.model = { ...state.model, isActivityOwner: true, sport: "run", streamsError: null,
        analysisTabProps: {}, serverMetrics: { status: "ready", metrics: { discipline: "run", splits } },
      } as unknown as ActivityAnalysisModel;
    };
    updateSplits([]);
    const { rerender } = render(<ActivityAnalysisSurface {...props} />);
    await waitFor(() => expect(props.onFirstContent).toHaveBeenCalledOnce());
    expect(scroll).not.toHaveBeenCalled();
    if (touched) fireEvent.pointerDown(screen.getByRole("main"));
    for (const km of [1, 2]) {
      updateSplits([{ km, paceSec: 300 }]);
      rerender(<ActivityAnalysisSurface {...props} />);
      await act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      expect(screen.getByTestId("run-split-profile")).toBeVisible();
      expect(scroll).toHaveBeenCalledTimes(touched ? 0 : 1);
    }
    expect(props.onFirstContent).toHaveBeenCalledOnce();
    scroll.mockClear();
    fireEvent.click(screen.getByTestId("K22-1-3"));
    expect(scroll.mock.contexts.at(-1)).toBe(screen.getByTestId("K22-4"));
    expect(scroll).toHaveBeenCalledOnce();
    rerender(<ActivityAnalysisSurface {...props} retryKey={1} />);
    await waitFor(() => expect(props.onFirstContent).toHaveBeenCalledTimes(2));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll.mock.contexts.at(-1)).toBe(screen.getByTestId("K22-4"));
  });
  it("keeps user scroll position when analysis arrives later", async () => {
    const scroll = vi.fn(); HTMLElement.prototype.scrollIntoView = scroll;
    state.model = { ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
      serverMetrics: { status: "loading", metrics: null } } as unknown as ActivityAnalysisModel;
    const onFirstContent = vi.fn();
    const props = { activityId: "a", retryKey: 0, section: "zones", onReady: vi.fn(), onFirstContent, onError: vi.fn() };
    const { rerender } = render(<ActivityAnalysisSurface {...props} />);
    fireEvent.wheel(screen.getByRole("main"));
    state.model = { ...state.model, serverMetrics: { status: "ready", metrics: { version: 999 } },
      analysisTabProps: {}, overview: { ...state.model.overview, loading: false } } as unknown as ActivityAnalysisModel;
    rerender(<ActivityAnalysisSurface {...props} />);
    await waitFor(() => expect(onFirstContent).toHaveBeenCalledTimes(1));
    expect(scroll).not.toHaveBeenCalled();
  });
});


describe("analysis navigation fallbacks and content timeout", () => {
  it.each(["unknown", "power", "splits", null])("keeps overview for absent or unsupported section %s", async section => {
    const scroll = vi.fn(); HTMLElement.prototype.scrollIntoView = scroll;
    state.model = { ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
      analysisTabProps: {}, serverMetrics: { status: "ready", metrics: { version: 999 } } } as unknown as ActivityAnalysisModel;
    const first = vi.fn();
    render(<ActivityAnalysisSurface activityId="a" retryKey={0} section={section} onReady={vi.fn()} onError={vi.fn()} onFirstContent={first} />);
    await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    expect(scroll).not.toHaveBeenCalled();
  });
  it("keeps a settled historical no-data explanation instead of timing it out", async () => {
    vi.useFakeTimers();
    try {
      state.model = { ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
        overview: { ...state.model.overview, loading: false, response: { status: "unavailable" }, error: false },
        serverMetrics: { status: "missing", metrics: null } } as unknown as ActivityAnalysisModel;
      const onError = vi.fn();
      render(<ActivityAnalysisSurface activityId="a" retryKey={0} onReady={vi.fn()} onError={onError} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(onError).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("이 활동에는 보여 줄 분석 데이터가 없어요.");
    } finally { vi.useRealTimers(); }
  });
  it("waits thirty seconds for first data and recovers when late data arrives", async () => {
    vi.useFakeTimers();
    try {
      state.model = { ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
        serverMetrics: { status: "loading", metrics: null } } as unknown as ActivityAnalysisModel;
      const onError = vi.fn(), first = vi.fn();
      const props = { activityId: "a", retryKey: 0, onReady: vi.fn(), onError, onFirstContent: first };
      const view = render(<ActivityAnalysisSurface {...props} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(29_999); });
      expect(onError).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(onError).toHaveBeenCalledExactlyOnceWith("streams_load_failed");
      expect(first).not.toHaveBeenCalled();
      state.model = { ...state.model, serverMetrics: { status: "ready", metrics: { version: 999 } },
        analysisTabProps: {} } as unknown as ActivityAnalysisModel;
      view.rerender(<ActivityAnalysisSurface {...props} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(onError).toHaveBeenCalledTimes(1);
      expect(first).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});

describe("FU.17 activity analysis signals", () => {
  it("reports first analysis content while the open growth comparison is still loading", async () => {
    state.growthHistory.mockReturnValue({ activities: [], loading: true });
    state.model = {
      ...state.model,
      activity: { id: "a", userId: "owner", type: "Swim", summary: {} },
      isActivityOwner: true,
      streamsError: null,
    } as ActivityAnalysisModel;
    const send = vi.fn();
    const flow = createSurfaceLoading("activity-analysis", send, vi.fn());
    flow.start();
    const surface = () => <MemoryRouter><SurfaceLoadingContext.Provider value={flow}>
      <ActivityAnalysisSurface activityId="a" retryKey={0}
        onReady={() => flow.ready({ activityId: "a" })} onError={vi.fn()} />
    </SurfaceLoadingContext.Provider></MemoryRouter>;
    try {
      const { rerender } = render(surface());
      expect(state.growthHistory).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "지난 활동과 비교" }));
      expect(state.growthHistory).toHaveBeenCalledWith("comparison", 0);

      state.model = { ...state.model, analysisTabProps: { testPower: true } } as unknown as ActivityAnalysisModel;
      rerender(surface());
      expect(screen.getByText("stream analysis")).toBeVisible();
      expect(within(screen.getByRole("region", { name: activityCopy.growth.title })).getByRole("status")).toBeVisible();
      await waitFor(() => expect(send).toHaveBeenCalledWith("telemetry.event", expect.objectContaining({
        milestone: "first_content", surface: "activity_analysis",
      }), expect.any(String)));
    } finally {
      flow.stop();
    }
  });

  it("reports first analysis content once when the overview is painted", async () => {
    const send = vi.fn();
    const flow = createSurfaceLoading("activity-analysis", send, vi.fn());
    flow.start();
    const surface = () => <SurfaceLoadingContext.Provider value={flow}>
      <ActivityAnalysisSurface activityId="a" retryKey={0}
        onReady={() => flow.ready({ activityId: "a" })} onError={vi.fn()} />
    </SurfaceLoadingContext.Provider>;
    const view = render(surface());
    expect(send).not.toHaveBeenCalledWith("telemetry.event", expect.anything(), expect.anything());
    state.model.overview = { ...state.model.overview, loading: false, response: {
      status: "available", activityId: "a", version: "activity-overview-v1", inputDigest: "d",
      presentation: { coachSentence: "saved evidence", session: { discipline: "swim" } },
    } };
    view.rerender(surface());
    expect(screen.getByText("saved evidence")).toBeVisible();
    await waitFor(() => expect(send).toHaveBeenCalledWith("telemetry.event", expect.objectContaining({
      milestone: "first_content", surface: "activity_analysis",
    }), expect.any(String)));
    expect(send.mock.calls.map(([type]) => type)).toEqual(["surface.ready", "telemetry.event"]);
    flow.stop();
  });

  // permission-denied 와 활동 없음은 공개 접근(ActivityPublicAccess)으로 넘어가므로 여기서 오류로 보고하지 않는다.
  it.each([["unavailable", "network"]])(
    "reports %s as %s without a first-content signal", (code, reason) => {
      const send = vi.fn();
      const flow = createSurfaceLoading("activity-analysis", send, vi.fn());
      flow.start();
      state.model.activity = null;
      state.model.activityLoadError = code ? Object.assign(new Error(), { code }) : null;
      render(<SurfaceLoadingContext.Provider value={flow}>
        <ActivityAnalysisSurface activityId="a" retryKey={0} onReady={vi.fn()} onError={vi.fn()} />
      </SurfaceLoadingContext.Provider>);
      expect(send.mock.calls).toEqual([["surface.error", {
        code: "activity_load_failed", reason,
      }, undefined]]);
      flow.stop();
    },
  );
});

it("uses the shared ride summary and estimated power table with AI immediately after the summary", () => {
  state.model = {
    ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
    overview: { ...state.model.overview, loading: false, response: {
      status: "available", activityId: "a", version: "activity-overview-v1", inputDigest: "fixture",
      presentation: {
        coachSentence: "K22 synthetic riding summary",
        session: { discipline: "bike", loadSource: "estimated_power", load: 45, ftpVerificationRequired: true },
        powerFingerprint: [{ duration: "1m", watts: 381 }, { duration: "5m", watts: 192 }],
      },
    } },
  } as ActivityAnalysisModel;
  render(<MemoryRouter><ActivityAnalysisSurface activityId="a" retryKey={0} onReady={vi.fn()} onError={vi.fn()} /></MemoryRouter>);
  const summary = screen.getByTestId("K22-7");
  expect(within(summary).getByRole("heading", { name: "K22 synthetic riding summary" })).toBeVisible();
  expect(within(screen.getByTestId("K22-14")).getByRole("link")).toHaveAttribute("href", "/ko/settings/training?sport=bike&focus=ftp");
  expect(summary.nextElementSibling).toBe(screen.getByTestId("K22-5"));
  const power = within(screen.getByTestId("K22-2"));
  expect(power.getByRole("cell", { name: "192" })).toBeVisible();
  expect(power.queryByRole("cell", { name: "381" })).not.toBeInTheDocument();
});

it("keeps measured average power and corrected sensor readings when the overview is available", () => {
  state.model = {
    ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
    analysisTabProps: { summary: { averagePower: 130 } },
    serverMetrics: { status: "ready", metrics: { avgPower: 130, avgHr: 149, avgCadence: 95, analysisSummary: {
      schemaVersion: 1, correctedAverages: { averagePower: 154, averageHeartRate: 137, averageCadence: 84 },
    } } },
    overview: { ...state.model.overview, loading: false, response: {
      status: "available", activityId: "a", version: "activity-overview-v1", inputDigest: "fixture",
      presentation: {
        session: { discipline: "bike", loadSource: "tss", load: 45, normalizedPowerW: 181 },
        availability: { power: "available", heartRate: "available" },
      },
    } },
  } as unknown as ActivityAnalysisModel;
  render(<MemoryRouter><ActivityAnalysisSurface activityId="a" retryKey={0} onReady={vi.fn()} onError={vi.fn()} /></MemoryRouter>);
  expect(within(screen.getByTestId("K22-2")).getByText("154 W")).toBeVisible();
  const summary = within(screen.getByTestId("K22-7"));
  expect(summary.getByText("137")).toBeVisible();
  expect(summary.getByText("84")).toBeVisible();
  expect(summary.queryByText("149")).not.toBeInTheDocument();
  expect(summary.queryByText("95")).not.toBeInTheDocument();
});

it("leaves missing stored average power empty even when the activity summary has a value", () => {
  state.model = {
    ...state.model, isActivityOwner: true, sport: "ride", streamsError: null,
    analysisTabProps: { summary: { averagePower: 222 } },
    serverMetrics: { status: "ready", metrics: { avgPower: null, np: 180 } },
    overview: { ...state.model.overview, loading: false, response: {
      status: "available", activityId: "a", version: "activity-overview-v1", inputDigest: "fixture",
      presentation: {
        session: { discipline: "bike", loadSource: "tss", load: 45, normalizedPowerW: 180 },
        availability: { power: "available" },
      },
    } },
  } as ActivityAnalysisModel;
  render(<MemoryRouter><ActivityAnalysisSurface activityId="a" retryKey={0} onReady={vi.fn()} onError={vi.fn()} /></MemoryRouter>);
  expect(screen.getByTestId("K22-7")).toBeVisible();
  expect(screen.queryByText("222 W")).not.toBeInTheDocument();
});
