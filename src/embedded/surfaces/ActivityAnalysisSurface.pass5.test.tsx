import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ActivityAnalysisSurface from "./ActivityAnalysisSurface";

vi.mock("../../contexts/LocaleContext", () => ({ useLocale: () => ({ units: "metric" }) }));
const props = vi.hoisted(() => ({
  analysis: vi.fn(),
  charts: vi.fn(),
  routeParts: [[[37, 127], [37.01, 127.01]]],
}));
vi.mock("../../hooks/useActivityAnalysisModel", () => ({ useActivityAnalysisModel: () => ({
  activity: { id: "public", nickname: "Visitor ride" }, sport: "ride", isActivityOwner: false,
  loadingActivity: false, activityProcessing: false, loadingStreams: false, showStreamSpinner: false,
  overview: { enabled: true, loading: false, response: { status: "available", presentation: {
    session: { discipline: "bike", loadSource: "estimated_power", ftpVerificationRequired: true, load: 42 },
  } } },
  analysisTabProps: { activityId: "public", isOwner: false },
  retryActivity: vi.fn(), retryStreams: vi.fn(),
}) }));
// 비소유자 활동은 공개 접근 경로에서 허가된 모델을 받는다.
vi.mock("../../features/activity/detail/ActivityPublicAccess", () => ({
  ActivityPublicAccess: ({ children }: { children: (value: unknown) => unknown }) => children({
    model: { activity: { id: "public" }, metrics: { status: "ready", metrics: null } },
    routeParts: props.routeParts,
  }),
}));
vi.mock("../../features/activity/detail/ActivityDetailedCharts", () => ({
  default: (value: unknown) => { props.charts(value); return null; },
}));
vi.mock("../../components/activity/AiRideAnalysisCard", () => ({ default: () => null }));
vi.mock("../../components/AnalysisTab", () => ({
  default: (value: { renderSections: (sections: import("../../components/AnalysisTab").ActivityAnalysisSections) => React.ReactNode }) => {
    props.analysis(value);
    return value.renderSections({ zones: <p>Stored zones</p> });
  },
}));

it("uses the shared ride analysis for a visitor without turning the threshold notice into an owner action", () => {
  render(<ActivityAnalysisSurface activityId="public" retryKey={0} onReady={vi.fn()} onError={vi.fn()} />);
  expect(within(screen.getByTestId("K22-14")).queryByRole("link")).not.toBeInTheDocument();
  expect(within(screen.getByTestId("K22-3")).getByText("Stored zones")).toBeVisible();
  expect(props.analysis).toHaveBeenCalledWith(expect.objectContaining({ isOwner: false }));
  expect(props.charts).toHaveBeenCalledWith(expect.objectContaining({ publicRouteParts: props.routeParts }));
});
