import { useState, type ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityAnalysisModel } from "../../../hooks/useActivityAnalysisModel";
import type { RidePeakEffort } from "@shared/types/activity-metrics";
import ActivityDetailedCharts from "./ActivityDetailedCharts";
const mocks = vi.hoisted(() => ({ enabled: undefined as boolean | undefined, range: vi.fn(), map: vi.fn() }));
vi.mock("../../../services/runtimeConfig", () => ({ getRuntimeConfig: () => ({ activityAnalysisExpansionEnabled: mocks.enabled }) }));
vi.mock("./ActivityRangeAnalysisPanel", () => ({ default: (props: unknown) => { mocks.range(props); return <div data-testid="range-analysis" />; }, ActivityRangeControls: () => null }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../../contexts/LocaleContext", () => ({ useLocale: () => ({ units: "metric" }) }));
vi.mock("./ActivityPerformanceCharts", () => ({ default: ({ rangeAnalysis, elevationSuspect }: { rangeAnalysis: ReactNode; elevationSuspect?: boolean }) => <div data-testid="performance-chart">{rangeAnalysis}{elevationSuspect && <p>elevation warning in chart</p>}</div> }));
vi.mock("./ActivityMediaPanel", () => ({ ActivityMediaPanel: (props: unknown) => {
  mocks.map(props);
  return <div data-testid="route-map" />;
} }));
const request = vi.fn();
const peak = { durationSec: 60, startOffsetSec: 0, fromKm: 0, toKm: 0.2 } as RidePeakEffort;
const streams = { distance: [0, 100, 200], time: [0, 10, 20], altitude: [0, 1, 2] };
const model = { activity: { id: "a" }, sport: "ride", streams, effectiveStreams: streams,
  serverMetrics: { metrics: null }, requestStreams: request, loadingStreams: false } as unknown as ActivityAnalysisModel;
beforeEach(() => { mocks.enabled = undefined; mocks.range.mockClear(); mocks.map.mockClear(); request.mockClear(); });
describe("ActivityDetailedCharts peak selection", () => {
  it.each([undefined, false, true])("passes the existing deployment flag(%s) only after explicit opening, retaining actualride selection and zero additional reads", enabled => {
    mocks.enabled = enabled;
    render(<ActivityDetailedCharts model={model} />);
    expect(mocks.range).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "page.detailedCharts" }));
    expect(mocks.range).toHaveBeenCalledOnce();
    expect(mocks.range.mock.lastCall?.[0]).toMatchObject({ activityId: "a", sport: "ride", callableEnabled: enabled === true, selection: { enabled: false, selection: null } });
    expect(request).not.toHaveBeenCalled();
  });
  it("로그인 필요는 재시도·오류 코드를 숨기고 기존 로그인 액션을 실행한다", () => {
    const signIn = vi.fn();
    const requiredModel = { ...model, streams: null, effectiveStreams: null, streamsSignInRequired: true, streamsError: "SIGN_IN_REQUIRED" };
    request.mockClear();
    const { rerender } = render(<ActivityDetailedCharts model={requiredModel} onSignIn={signIn} />);
    fireEvent.click(screen.getByRole("button", { name: "page.detailedCharts" }));
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByText("page.analysisSignInTitle")).toBeInTheDocument();
    expect(screen.queryByText("SIGN_IN_REQUIRED")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "page.retry" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "kudosCard.loginAction" }));
    expect(signIn).toHaveBeenCalledOnce();
    rerender(<ActivityDetailedCharts model={{ ...model, streamsSignInRequired: false }} onSignIn={signIn} />);
    expect(screen.queryByText("page.analysisSignInTitle")).not.toBeInTheDocument();
    expect(screen.getByTestId("performance-chart")).toBeInTheDocument();
  });

  it("호스트 로그인 액션이 없는 임베드는 실행되지 않는 버튼을 만들지 않는다", () => {
    render(<ActivityDetailedCharts model={{ ...model, streams: null, effectiveStreams: null, streamsSignInRequired: true }} highlightedPeak={peak} />);
    expect(screen.getByText("page.analysisSignInTitle")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "kudosCard.loginAction" })).not.toBeInTheDocument();
  });

  it("shows the elevation warning outside the chart only while the chart is unavailable or closed", () => {
    render(<ActivityDetailedCharts model={model} elevationSuspect />);
    expect(screen.getByText("analysisChart.elevationSuspect")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "page.detailedCharts" }));
    expect(screen.queryByText("analysisChart.elevationSuspect")).not.toBeInTheDocument();
    expect(screen.getByText("elevation warning in chart")).toBeVisible();
  });

  it("opens the owner's route with the sensor chart and shows saved GPS readiness", () => {
    const routeStreams = { ...model.streams!, latlng: [[37, 127], [37.01, 127.01]] as [number, number][] };
    const ownerModel = { ...model, isActivityOwner: true, streams: routeStreams, serverMetrics: {
      status: "ready", metrics: { sectionReadiness: { sections: { route: { status: "partial_terminal" } } } },
    } } as ActivityAnalysisModel;
    render(<ActivityDetailedCharts model={ownerModel} />);
    expect(screen.getByText("analysisReading.zoneReference")).toBeVisible();
    expect(screen.queryByTestId("route-map")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "page.detailedCharts" }));
    expect(mocks.map).toHaveBeenLastCalledWith(expect.objectContaining({ allowOwnerPreview: true, streams: routeStreams }));
    expect(screen.getByTestId("performance-chart")).toBeVisible();
  });

  it("draws only authorized route parts for a visitor and keeps the sensor chart when the map is hidden", () => {
    const routeStreams = { ...model.streams!, latlng: [[37, 127], [37.01, 127.01]] as [number, number][] };
    const visitorModel = { ...model, authorizedActivityAccess: true, streams: routeStreams };
    const parts: [number, number][][] = [[[38, 128], [38.01, 128.01]]];
    const view = render(<ActivityDetailedCharts model={visitorModel} publicRouteParts={parts} />);
    fireEvent.click(screen.getByRole("button", { name: "page.detailedCharts" }));
    expect(mocks.map).toHaveBeenLastCalledWith(expect.objectContaining({
      allowOwnerPreview: false, publicRouteParts: parts, streams: null, markerPosition: null, selectedRunRange: undefined,
    }));
    view.rerender(<ActivityDetailedCharts model={visitorModel} publicRouteParts={[]} />);
    expect(screen.queryByTestId("route-map")).not.toBeInTheDocument();
    expect(screen.getByTestId("performance-chart")).toBeVisible();
  });

  it("clears forced-open peak selection on hide and permits an ordinary reopen without stream reads", () => {
    const clear = vi.fn();
    function Host() {
      const [selection, setSelection] = useState<RidePeakEffort | null>(peak);
      return <ActivityDetailedCharts model={model} highlightedPeak={selection} onClearHighlightedPeak={() => {
        clear(); setSelection(null);
      }} />;
    }
    render(<Host />);
    expect(screen.getByTestId("performance-chart")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "page.hideDetailedCharts" }));
    expect(clear).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("performance-chart")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "page.detailedCharts" }));
    expect(screen.getByTestId("performance-chart")).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
