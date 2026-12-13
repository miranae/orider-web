import { PowerReadingControls } from "./PowerReadingControls";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ActivityOverviewPresentation } from "@shared/types/activity-overview";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";
import { savedActivityMetricsState } from "../../../services/savedActivityMetrics";
import ActivityAnalysisBody from "./ActivityAnalysisBody";
import type { ActivityAnalysisSections } from "../../../components/AnalysisTab";

const fixture = vi.hoisted(() => ({ raw: {} as ActivityAnalysisSections, calls: vi.fn(), curve: vi.fn() }));
vi.mock("../../../components/AnalysisTab", () => ({ default: (props: { renderSections: (sections: ActivityAnalysisSections) => ReactNode }) => { fixture.calls(); return props.renderSections(fixture.raw); } }));
vi.mock("./ActivityOverviewCharts", async original => ({ ...await original<typeof import("./ActivityOverviewCharts")>(), OverviewPowerCurve: (props: unknown) => { fixture.curve(props); return <><PowerReadingControls /><div data-testid="power-curve" /></>; } }));
vi.mock("react-chartjs-2", () => ({ Line: () => <div data-testid="power-curve" /> }));

const rich: ActivityOverviewPresentation = {
  session: { discipline: "bike", character: "endurance", load: 42, normalizedPowerW: 175, intensityFactor: 0.8 },
  availability: { personal: "available", records: "evaluated", power: "available", heartRate: "available" },
  priorFitnessStatus: { ctl: 20, atl: 25, tsb: -5, formBand: "productive", asOf: "2026-10-17" },
  postFitnessStatus: { ctl: 21, atl: 28, tsb: -7, formBand: "productive", asOf: "2026-10-18" },
  zones: [{ kind: "power", seconds: [50, 40], currentPercentages: [55.6, 44.4], baselinePercentages: [50, 50], deltaPercentagePoints: [5.6, -5.6], priority: "primary", priorSampleCount: 3 }],
  powerFingerprint: [{ duration: "5m", watts: 240, allTimeBestWatts: 260, allTimeBestPct: 92.3, previousBestPct: 95, medianWatts: 230, deltaPct: 4.3, priorSampleCount: 3 }],
  thresholdWork: { matchesCount: 2, matchesTotalSec: 91, aboveFtpKj: 8 },
  recovery: { hours: 8, load: 42, ctl: 18 },
  energy: { totalKcal: 319, fatPct: 23.6, carbPct: 76.4, fatKcal: 75, carbKcal: 244, fatGrams: 8.3 },
  routeLoad: { climbCount: 1, maxGradePct: 9 },
  sportDetails: [{ label: "평균 파워", value: "170W", priority: "secondary" }, { label: "평균 케이던스", value: "80rpm", priority: "secondary" }, { label: "알 수 없는 근거", value: "서버 값", priority: "secondary" }],
};
const props = (presentation?: ActivityOverviewPresentation) => ({
  overview: { enabled: !!presentation, loading: false, error: false, retry: vi.fn(), response: presentation ? { status: "available", presentation, activityId: "fixture", version: "activity-overview-v1", inputDigest: "fixture" } : null } as Parameters<typeof ActivityAnalysisBody>[0]["overview"],
  analysisProps: {} as NonNullable<Parameters<typeof ActivityAnalysisBody>[0]["analysisProps"]>,
  isOwner: true, preview: false, ftpW: 220, totalCalories: 336, storedLoad: null,
  sharedStats: { averagePower: 170, averageCadence: 80, averageHeartRate: null, maxHeartRate: null },
  timeline: <p>record timeline</p>, provenance: <p>different load source</p>, benchmark: <><PowerReadingControls /><p>90-day reference</p></>, peakInspector: <p>peak locator</p>, sensorFallback: null,
});
const topic = (name: string) => screen.getByRole("heading", { name, level: 2 }).closest("section")!;
beforeEach(() => { fixture.raw = {}; fixture.calls.mockClear(); fixture.curve.mockClear(); });

it("keeps settled cadence, recorded calories and speed visible while heart rate, fuel and elevation are pending", () => {
  fixture.raw = { heartRate: <p>143 bpm</p>, cadence: <p>83 rpm</p>, exercise: <p>31 km/h</p>, climbs: <p>climb details</p> };
  renderWithProviders(<ActivityAnalysisBody {...props(rich)} totalCalories={336} serverMetrics={savedActivityMetricsState({
    caloriesKcal: 336, caloriesSource: "time", inputPending: true, inputCoverage: "pending",
    sectionReadiness: { sections: {
      heartRate: { status: "pending" }, cadence: { status: "final" }, power: { status: "pending" },
      climb: { status: "pending" }, route: { status: "pending" },
    } },
  })} />);
  const sensors = within(screen.getByTestId("K22-11"));
  expect(sensors.getByRole("status")).toHaveTextContent(/심박.*계산/);
  expect(sensors.getByText("83 rpm")).toBeVisible();
  expect(sensors.queryByText("143 bpm")).not.toBeInTheDocument();
  const energy = within(screen.getByTestId("K22-12"));
  expect(energy.getByRole("status")).toBeVisible();
  expect(energy.getByText("336 kcal")).toBeVisible();
  expect(energy.getByText("시간 기반 추정")).toBeVisible();
  expect(energy.queryByText("319 kcal")).not.toBeInTheDocument();
  const terrain = within(screen.getByTestId("K22-13"));
  expect(terrain.getByRole("status")).toBeVisible();
  expect(terrain.getByText("31 km/h")).toBeVisible();
  expect(terrain.queryByText("9%")).not.toBeInTheDocument();
});

it("qualifies preserved sensor, calorie and terrain values with their saved readiness and time", () => {
  fixture.raw = { heartRate: <p>143 bpm</p>, cadence: <p>83 rpm</p> };
  renderWithProviders(<ActivityAnalysisBody {...props(rich)} totalCalories={336} serverMetrics={savedActivityMetricsState({
    caloriesKcal: 336, caloriesSource: "heart_rate", computedAt: Date.UTC(2026, 11, 12, 8, 51),
    inputPending: true, inputCoverage: "pending", savedInputCoverage: "partial_terminal",
    sectionReadiness: { sections: { heartRate: { status: "partial_terminal" }, climb: { status: "partial_terminal" } } },
    pendingSectionReadiness: { sections: { heartRate: { status: "pending" }, climb: { status: "pending" } } },
  })} />);
  for (const id of ["K22-11", "K22-12", "K22-13"]) {
    const section = within(screen.getByTestId(id));
    expect(section.getByText("참고", { exact: true })).toBeVisible();
    expect(section.getByRole("status")).toBeVisible();
    expect(section.getAllByText(/이전 분석.*기준/).length).toBeGreaterThan(0);
  }
  expect(within(screen.getByTestId("K22-11")).getByText("143 bpm")).toBeVisible();
  expect(within(screen.getByTestId("K22-12")).getByText("심박 기반")).toBeVisible();
  expect(within(screen.getByTestId("K22-13")).getByText("9%")).toBeVisible();
});

describe("activity analysis domain composition", () => {
  it("puts each topic in reading order without the former Summary and technical-card documents", () => {
    fixture.raw = { load: <p>stored TSS 43</p>, pedaling: <p>pedaling facts</p>, speedCurve: <p>speed curve</p>, metabolism: <p>FATMAX</p> };
    const { container } = renderWithProviders(<ActivityAnalysisBody {...props(rich)} />);
    expect(Array.from(container.querySelectorAll("[data-analysis-topic]")).map(node => node.getAttribute("data-analysis-topic"))).toEqual(["timeline", "training", "intensity", "records", "efficiency", "energy", "terrain"]);
    expect(screen.queryByRole("heading", { name: "활동 해석" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "상세 지표와 근거" })).not.toBeInTheDocument();
    expect(fixture.calls).toHaveBeenCalledTimes(1);
    expect(within(topic("훈련 부하와 체력")).getByText("stored TSS 43")).toBeInTheDocument();
    expect(screen.queryByText("90-day reference")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "최근 90일" }));
    expect(screen.queryByTestId("power-curve")).not.toBeInTheDocument();
    expect(within(topic("파워 기록과 최고 노력")).getByText("90-day reference")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "역대 기록" }));
    expect(screen.getByTestId("power-curve")).toBeVisible();
    expect(within(topic("파워 기록과 최고 노력")).getByText("peak locator")).toBeInTheDocument();
    expect(within(topic("회복·에너지")).getByText("FATMAX")).toBeInTheDocument();
  });

  it("keeps different calorie definitions, recovery model inputs and fuel facts together", () => {
    renderWithProviders(<ActivityAnalysisBody {...props(rich)} />);
    const energy = within(topic("회복·에너지"));
    expect(energy.getByText("336 kcal")).toBeInTheDocument();
    expect(energy.getByText("319 kcal")).toBeInTheDocument();
    expect(energy.getByText("8.3 g")).toBeInTheDocument();
    expect(energy.getByText(/지방·탄수화물 배분은/)).toHaveTextContent(/모델의 추정값/);
    expect(energy.getByText("18")).toBeInTheDocument();
    expect(screen.getAllByText("319 kcal")).toHaveLength(1);
  });

  it("renders one power-duration curve and preserves comparison fields at that duration", () => {
    renderWithProviders(<ActivityAnalysisBody {...props({
      ...rich, powerFingerprint: [...rich.powerFingerprint!, { duration: "20m", watts: 220, allTimeBestWatts: 220, allTimeBestPct: 100, previousBestPct: 110, recordAchievement: "new" }],
    })} />);
    expect(screen.getAllByTestId("power-curve")).toHaveLength(1);
    const records = within(topic("파워 기록과 최고 노력"));
    expect(records.getByText("92.3%")).toBeInTheDocument();
    expect(records.getByText("95%")).toBeInTheDocument();
    expect(records.getByText("110%")).toBeInTheDocument();
    expect(records.getByText("230 W")).toBeInTheDocument();
  });

  it("shows identical all-time and prior comparisons once, with weights when saved", () => {
    const row = rich.powerFingerprint![0]!;
    fixture.raw.context = { ftp: 220, weightKg: 80, caloriesKcal: null, substrate: null,
      zoneKj: undefined, workKj: null, maxHr: null, hrZones: null, powerZones: null, powerCurve: [] };
    renderWithProviders(<ActivityAnalysisBody {...props({
      ...rich, powerFingerprint: [{ ...row, previousBestPct: row.allTimeBestPct }],
    })} totalCalories={319} />);
    const records = within(topic("파워 기록과 최고 노력"));
    expect(records.getAllByText("92.3%")).toHaveLength(1);
    expect(records.getByRole("columnheader", { name: "W/kg" })).toBeInTheDocument();
    expect(records.getByText("3.00")).toBeInTheDocument();
    expect(within(topic("회복·에너지")).getAllByText("319 kcal")).toHaveLength(1);
  });

  it("removes source-matched sport-detail copies and preserves unknown or differing values", () => {
    renderWithProviders(<ActivityAnalysisBody {...props(rich)} />);
    expect(screen.queryByText("170W")).not.toBeInTheDocument();
    expect(screen.queryByText("80rpm")).not.toBeInTheDocument();
    expect(screen.getByText("서버 값")).toBeInTheDocument();
  });

  it("keeps the same assembler for raw-only analysis without empty primary headings", () => {
    fixture.raw = { power: <p>measured power</p>, heartRate: <p>heart response</p> };
    renderWithProviders(<ActivityAnalysisBody {...props()} benchmark={null} peakInspector={null} provenance={null} totalCalories={null} />);
    expect(within(topic("파워 기록과 최고 노력")).getByText("measured power")).toBeInTheDocument();
    expect(within(topic("심박·페달링 효율")).getByText("heart response")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "훈련 부하와 체력" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "회복·에너지" })).not.toBeInTheDocument();
  });
});


it.each(["disabled", "loading"])("does not adopt cached canonical fields while overview is %s", mode => {
  const input = props(rich);
  input.overview.enabled = mode !== "disabled";
  input.overview.loading = mode === "loading";
  renderWithProviders(<ActivityAnalysisBody {...input} analysisProps={null} benchmark={null} peakInspector={null} provenance={null} totalCalories={null} />);
  expect(screen.queryByText("175")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "훈련 부하와 체력" })).not.toBeInTheDocument();
});

it("suppresses legacy recovery hours when sport-specific guidance supersedes the model", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, recoveryGuidance: "sport_specific" })} />);
  expect(within(topic("회복·에너지")).queryByText("8시간")).not.toBeInTheDocument();
  expect(within(topic("회복·에너지")).getByText(/수면·피로감·통증/)).toBeInTheDocument();
});

it("keeps an unmatched known producer fact beside its own domain", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, sportDetails: [{ label: "평균 케이던스", value: "81rpm", priority: "secondary" }] })} />);
  expect(within(topic("심박·페달링 효율")).getByText("81rpm")).toBeInTheDocument();
});

it("shows a corrected saved sensor average without repeating the older overview value", () => {
  fixture.raw = { heartRate: <p>138 bpm</p>, cadence: <p>82 rpm</p> };
  const input = props({ ...rich, sportDetails: [
    { label: "평균 심박", value: "150bpm", priority: "secondary" },
    { label: "평균 케이던스", value: "95rpm", priority: "secondary" },
  ] });
  input.analysisProps.serverMetrics = { status: "ready", metrics: { analysisSummary: {
    schemaVersion: 1, correctedAverages: { averageHeartRate: 138, averageCadence: 82 },
  } } } as NonNullable<typeof input.analysisProps.serverMetrics>;
  renderWithProviders(<ActivityAnalysisBody {...input} />);
  const sensors = within(topic("심박·페달링 효율"));
  expect(sensors.getByText("138 bpm")).toBeVisible();
  expect(sensors.getByText("82 rpm")).toBeVisible();
  expect(sensors.queryByText("150bpm")).not.toBeInTheDocument();
  expect(sensors.queryByText("95rpm")).not.toBeInTheDocument();
});

it("shows the stored average power in the records section alongside other power statistics", () => {
  fixture.raw = { power: <p>최대 파워 380 W</p> };
  const input = props(rich);
  input.analysisProps.summary = { averagePower: 170 } as NonNullable<typeof input.analysisProps.summary>;
  renderWithProviders(<ActivityAnalysisBody {...input} showAveragePower sharedStats={{ ...input.sharedStats, averagePower: 152 }} />);
  const records = within(topic("파워 기록과 최고 노력"));
  expect(records.getByText("152 W")).toBeVisible();
  expect(records.queryByText("170W")).not.toBeInTheDocument();
});

it("preserves both fuel model outputs without repeating the fuel chart", () => {
  fixture.raw = { context: { ftp: 220, weightKg: null, caloriesKcal: 336, substrate: { totalKcal: 320, fatPct: 0.25, fatKcal: 80, carbKcal: 240 }, zoneKj: undefined, workKj: null, maxHr: null, hrZones: null, powerZones: null, powerCurve: [] } as unknown as NonNullable<ActivityAnalysisSections["context"]> };
  renderWithProviders(<ActivityAnalysisBody {...props(rich)} />);
  const energy = within(topic("회복·에너지"));
  expect(energy.getByText("319 kcal")).toBeInTheDocument();
  expect(energy.getByText("320 kcal")).toBeInTheDocument();
  expect(energy.getByText("80 kcal")).toBeInTheDocument();
});


it("preserves partial fuel facts when the canonical split is incomplete", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, energy: { totalKcal: 319, fatKcal: 75, carbKcal: 244, fatPct: 23.6 } })} />);
  const energy = within(topic("회복·에너지"));
  expect(energy.getByText("75 kcal")).toBeInTheDocument();
  expect(energy.getByText("244 kcal")).toBeInTheDocument();
  expect(energy.getByText("23.6%")).toBeInTheDocument();
});

it("retains the prior-only fitness timestamp and form without manufacturing a post state", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, postFitnessStatus: undefined })} />);
  expect(topic("훈련 부하와 체력")).toHaveTextContent("2026-10-17");
  expect(topic("훈련 부하와 체력")).not.toHaveTextContent("2026-10-18");
});

it("preserves the complete highlighted peak scene even outside inspector durations", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, peakMoment: { durationSec: 90, avgPowerW: 371, avgSpeedKmh: 51, maxHr: 191, fromKm: 2, toKm: 3 } })} peakInspector={null} />);
  const records = topic("파워 기록과 최고 노력");
  expect(records).toHaveTextContent("1분 30초");
  expect(records).toHaveTextContent("371 W");
  expect(records).toHaveTextContent("51 km/h");
  expect(records).toHaveTextContent("191 bpm");
});

it("keeps a legacy zone visual from its real seconds without inventing numeric percentages", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, zones: [{ kind: "heartRate", seconds: [60, 30], priority: "primary" }] })} />);
  const intensity = topic("강도 분포와 고강도");
  expect(within(intensity).getByRole("cell", { name: "1:00" })).toBeVisible();
  expect(within(intensity).getByRole("cell", { name: "0:30" })).toBeVisible();
  expect(within(intensity).queryByRole("columnheader", { name: "%" })).not.toBeInTheDocument();
  expect(within(intensity).queryByRole("columnheader", { name: "평소" })).not.toBeInTheDocument();
});

it("does not promote a two-sample median into the representative comparison curve", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, comparisonMetadata: { windowDays: 90, character: "endurance", priorSampleCount: 2, historyCompleteness: "complete" }, powerFingerprint: [{ duration: "5m", watts: 240, medianWatts: 230, deltaPct: 4.3, priorSampleCount: 2 }] })} />);
  expect(fixture.curve.mock.lastCall?.[0]).toMatchObject({ comparableMedian: false });
  expect(within(topic("파워 기록과 최고 노력")).getByText("230 W")).toBeInTheDocument();
});

it("does not create data topics for basis-only raw context", () => {
  fixture.raw = { context: { ftp: 220, maxHr: 190, weightKg: null, caloriesKcal: null, substrate: undefined, zoneKj: undefined, workKj: null, hrZones: null, powerZones: null, powerCurve: [] } };
  renderWithProviders(<ActivityAnalysisBody {...props()} ftpW={220} benchmark={null} peakInspector={null} provenance={null} totalCalories={null} />);
  expect(screen.queryByRole("heading", { name: "훈련 부하와 체력" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "강도 분포와 고강도" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "파워 기록과 최고 노력" })).not.toBeInTheDocument();
});

it("keeps public loading diagnostics private and offers recovery for transient owner unavailability", () => {
  const input = props();
  input.overview.enabled = true;
  input.overview.loading = true;
  const { rerender } = renderWithProviders(<ActivityAnalysisBody {...input} isOwner={false} analysisProps={null} />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  input.overview.loading = false;
  input.overview.response = { status: "unavailable", activityId: "fixture", reason: "metrics_unavailable" };
  rerender(<ActivityAnalysisBody {...input} isOwner analysisProps={null} />);
  // 안내 문장 옆 아이콘 버튼
  expect(screen.getByRole("button", { name: "평가 근거 다시 불러오기" })).toHaveClass("ds-btn--icon-only");
  input.overview.response = { status: "unavailable", activityId: "fixture", reason: "rollout_disabled" };
  rerender(<ActivityAnalysisBody {...input} isOwner analysisProps={null} />);
  expect(screen.queryByRole("button", { name: "평가 근거 다시 불러오기" })).not.toBeInTheDocument();
});


it("shows the recorded zone distribution first and reveals exact comparison evidence on demand", () => {
  renderWithProviders(<ActivityAnalysisBody {...props(rich)} />);
  const power = within(screen.getByRole("heading", { name: "파워", level: 3 }).closest("section")!);
  expect(power.getByRole("group", { name: /55.6%/ })).toBeVisible();
  expect(power.queryByText("시간·일량과 비교 근거")).not.toBeInTheDocument();
  fireEvent.click(power.getByRole("button", { name: "Z1 회복 비교 근거" }));
  expect(screen.getByText(/\+5.6%p/)).toBeVisible();
});

it("keeps fitness scope available behind an initially closed explanation", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({ ...rich, fitnessScope: "integrated" })} />);
  const explanation = screen.getByText(/체력·피로·폼은 기록된/);
  expect(explanation).not.toBeVisible();
  fireEvent.click(screen.getByText("체력 지표의 범위와 계산 기준"));
  expect(explanation).toBeVisible();
});

// 「임계값 설정하기」는 활동 종목의 기준값 칸으로 간다. 남에게는 링크 없이 사유만.
it.each([
  ["bike", "/settings/training?sport=bike&focus=ftp"],
  ["run", "/settings/training?sport=run&focus=threshold-pace"],
  ["swim", "/settings/training?sport=swim&focus=css"],
] as const)("links a missing %s threshold to that sport's threshold field", (discipline, href) => {
  const presentation = { ...rich, thresholdBasis: "none", session: { ...rich.session, discipline } } as ActivityOverviewPresentation;
  const view = renderWithProviders(<ActivityAnalysisBody {...props(presentation)} />);
  expect(screen.getByTestId("analysis-threshold-cta")).toHaveAttribute("href", expect.stringContaining(href));
  view.rerender(<ActivityAnalysisBody {...props(presentation)} isOwner={false} />);
  expect(screen.queryByTestId("analysis-threshold-cta")).not.toBeInTheDocument();
  if (discipline === "bike") {
    expect(screen.getByText(/이 라이더가 직접 설정한/)).toHaveTextContent("이 라이더가 직접 설정한 FTP가 없어");
  } else {
    expect(screen.getByText(/이 라이더의 임계값이 없어/)).toBeInTheDocument();
  }
});

it("shows estimated power from five minutes onward and combines the high zones without a record comparison", () => {
  const input = props({
    ...rich,
    availability: { ...rich.availability!, power: "estimated" },
    powerFingerprint: [{ duration: "1m", watts: 333 }, ...rich.powerFingerprint!],
    zones: [{ kind: "power", seconds: [100, 20, 10, 0, 0, 30, 40], priority: "primary" }],
  });
  fixture.raw = { anaerobic: <p>CP and W prime</p>, power: <p>Maximum power and VI</p> };
  renderWithProviders(<ActivityAnalysisBody {...input} />);

  const records = within(screen.getByTestId("K22-2"));
  expect(records.getByRole("rowheader", { name: "5분" })).toBeVisible();
  expect(records.queryByRole("rowheader", { name: "1분" })).not.toBeInTheDocument();
  expect(records.queryByTestId("power-curve")).not.toBeInTheDocument();
  expect(records.queryByText("Maximum power and VI")).not.toBeInTheDocument();
  expect(records.getByText(/개인기록에 반영하지/)).toBeVisible();
  const intensity = within(screen.getByTestId("K22-3"));
  const merged = intensity.getByRole("rowheader", { name: /Z6\+/ }).closest("tr")!;
  expect(within(merged).getByRole("cell", { name: "1:10" })).toBeVisible();
  expect(intensity.queryByRole("rowheader", { name: /Z7/ })).not.toBeInTheDocument();
  expect(intensity.getByText("2회 · 1분 31초")).toBeVisible();
  expect(screen.queryByTestId("K22-10")).not.toBeInTheDocument();
});

it("shows a previous estimated average as its own metric when no five-minute peak was saved", () => {
  const input = props();
  fixture.raw = { context: { powerCurve: [{ durationSeconds: 60, maxPower: 300 }] } as NonNullable<ActivityAnalysisSections["context"]> };
  const metrics = {
    isVirtualPower: true, avgPower: 146, computedAt: Date.UTC(2026, 11, 12, 8, 51),
    analysisSummary: { schemaVersion: 1, correctedAverages: { averagePower: 152 } },
  } as NonNullable<NonNullable<typeof input.analysisProps.serverMetrics>["metrics"]>;
  const analysisProps = { ...input.analysisProps, serverMetrics: { status: "stale" as const, metrics } };
  const view = renderWithProviders(<ActivityAnalysisBody {...input} analysisProps={analysisProps} />);
  const power = within(screen.getByTestId("K22-2"));
  expect(power.getByText("152 W")).toBeVisible();
  expect(power.getByText(/분석 판 · /)).toBeVisible();
  expect(power.queryByRole("table")).not.toBeInTheDocument();
  expect(power.queryByText("170 W")).not.toBeInTheDocument();

  view.rerender(<ActivityAnalysisBody {...input} analysisProps={{
    ...analysisProps, serverMetrics: { status: "stale", metrics: { ...metrics, inputPending: true } },
  }} />);
  expect(screen.queryByTestId("K22-2")).not.toBeInTheDocument();

  view.rerender(<ActivityAnalysisBody {...input} analysisProps={{
    ...analysisProps, isVirtualPower: true, serverMetrics: { status: "stale", metrics: { ...metrics, isVirtualPower: false } },
  }} />);
  expect(screen.queryByTestId("K22-2")).not.toBeInTheDocument();
});

it("keeps completed zones visible while the other sensor is pending", () => {
  const input = props({ ...rich, zones: [...rich.zones!, { kind: "heartRate", seconds: [30, 60], priority: "secondary" }] });
  input.analysisProps.serverMetrics = { status: "ready", metrics: {
    sectionReadiness: { sections: { power: { status: "pending" }, heartRate: { status: "partial_terminal" } } },
  } as NonNullable<NonNullable<typeof input.analysisProps.serverMetrics>["metrics"]> };
  renderWithProviders(<ActivityAnalysisBody {...input} />);
  const intensity = within(screen.getByTestId("K22-3"));
  const power = within(intensity.getByRole("region", { name: "파워" }));
  const heartRate = within(intensity.getByRole("region", { name: "심박" }));
  expect(power.getByRole("status")).toHaveTextContent("구역을 계산하고 있어요");
  expect(power.queryByRole("table")).not.toBeInTheDocument();
  expect(heartRate.getByText("참고")).toBeVisible();
  expect(heartRate.getByRole("table")).toBeVisible();
  expect(intensity.queryByText(/FTP 초과 30초/)).not.toBeInTheDocument();
});

it("keeps the highest-power section in place while the first power result is pending", () => {
  const input = props(rich);
  input.analysisProps.serverMetrics = { status: "ready", metrics: {
    sectionReadiness: { sections: { power: { status: "pending" } } },
  } as NonNullable<NonNullable<typeof input.analysisProps.serverMetrics>["metrics"]> };

  renderWithProviders(<ActivityAnalysisBody {...input} />);
  const power = within(screen.getByTestId("K22-2"));
  expect(power.getByRole("status")).toHaveTextContent(/최고 파워를 계산/);
  expect(power.queryByTestId("power-curve")).not.toBeInTheDocument();
  expect(power.queryByText("peak locator")).not.toBeInTheDocument();
});

it("shows first load and reserve progress without revealing provisional values", () => {
  const input = props(rich);
  fixture.raw = { load: <p>provisional load</p>, anaerobic: <p>provisional reserve</p> };
  const serverMetrics = savedActivityMetricsState({
    inputPending: true, inputCoverage: "pending",
    sectionReadiness: { sections: { load: { status: "pending" }, power: { status: "pending" } } },
  });
  const view = renderWithProviders(<ActivityAnalysisBody {...input} analysisProps={null} serverMetrics={serverMetrics} />);
  for (const [id, value] of [["K22-9", "provisional load"], ["K22-10", "provisional reserve"]]) {
    const section = within(screen.getByTestId(id));
    expect(section.getByRole("status")).toHaveTextContent(/계산하고 있어요/);
    expect(section.queryByText(value)).not.toBeInTheDocument();
    expect(section.queryByText(/이전 분석 · .+ 기준/)).not.toBeInTheDocument();
  }
  view.rerender(<ActivityAnalysisBody {...input} serverMetrics={serverMetrics} analysisProps={{ ...input.analysisProps, isVirtualPower: true }} />);
  expect(screen.queryByTestId("K22-10")).not.toBeInTheDocument();
});

it("keeps saved load and reserve visible during recalculation and marks their evidence separately", () => {
  const input = props(rich);
  fixture.raw = { load: <p>stored load</p>, anaerobic: <p>stored reserve</p> };
  input.analysisProps.serverMetrics = savedActivityMetricsState({
    tss: 42, computedAt: Date.UTC(2026, 11, 12, 8, 51), inputPending: true, inputCoverage: "pending", savedInputCoverage: "partial_terminal",
    sectionReadiness: { sections: { load: { status: "partial_terminal" }, power: { status: "final" } } },
    pendingSectionReadiness: { sections: { load: { status: "pending" }, power: { status: "pending" } } },
  });
  renderWithProviders(<ActivityAnalysisBody {...input} />);
  const training = within(screen.getByTestId("K22-9"));
  expect(training.getByText("참고")).toBeVisible();
  expect(training.getByText("stored load")).toBeInTheDocument();
  expect(training.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
  expect(training.getByRole("status")).toBeVisible();
  const reserve = within(screen.getByTestId("K22-10"));
  expect(reserve.queryByText("참고")).not.toBeInTheDocument();
  expect(reserve.getByText("stored reserve")).toBeVisible();
  expect(reserve.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
  expect(reserve.getByRole("status")).toBeVisible();
});

it("keeps dated power and zone readings while new power input is pending", () => {
  const input = { ...props(), benchmark: null, peakInspector: null };
  fixture.raw = { context: {
    powerZones: [{ seconds: 61 }], powerCurve: [{ durationSeconds: 300, maxPower: 260 }],
  } as NonNullable<ActivityAnalysisSections["context"]> };
  input.analysisProps.serverMetrics = savedActivityMetricsState({
    computedAt: Date.UTC(2026, 11, 12, 8, 51), inputPending: true, inputCoverage: "pending", savedInputCoverage: "partial_terminal",
    sectionReadiness: { sections: { power: { status: "partial_terminal" } } },
    pendingSectionReadiness: { sections: { power: { status: "pending" } } },
  });

  const { rerender } = renderWithProviders(<ActivityAnalysisBody {...input} />);
  const power = within(screen.getByTestId("K22-2"));
  expect(power.getByRole("status")).toHaveTextContent(/최고 파워를 계산/);
  expect(power.getByText("참고")).toBeVisible();
  expect(power.getByTestId("power-curve")).toBeVisible();
  expect(power.getByText(/이전 분석 · .+ 기준/)).toBeVisible();

  const zones = within(screen.getByTestId("K22-3"));
  expect(zones.getByRole("status")).toHaveTextContent(/구역을 계산/);
  expect(zones.getByRole("cell", { name: "1:01" })).toBeVisible();
  expect(zones.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
  rerender(<ActivityAnalysisBody {...input} overview={props(rich).overview} />);
  expect(power.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
  expect(zones.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
});

it("dates the previous saved zone rows inside the intensity section", () => {
  const input = props();
  fixture.raw = { context: { powerZones: [{ seconds: 61 }] } as NonNullable<ActivityAnalysisSections["context"]> };
  input.analysisProps.serverMetrics = { status: "stale", metrics: {
    computedAt: Date.UTC(2026, 11, 12, 8, 51), inputCoverage: "complete",
  } as NonNullable<NonNullable<typeof input.analysisProps.serverMetrics>["metrics"]> };
  renderWithProviders(<ActivityAnalysisBody {...input} />);
  const intensity = within(screen.getByTestId("K22-3"));
  expect(intensity.getByRole("cell", { name: "1:01" })).toBeVisible();
  expect(intensity.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
  expect(intensity.queryByRole("status")).not.toBeInTheDocument();
});

it("requires both saved reserve readings when no detailed model is available", () => {
  const input = { ...rich, thresholdWork: { ...rich.thresholdWork, wPrimeRemainingPct: 26 } };
  const { rerender } = renderWithProviders(<ActivityAnalysisBody {...props(input)} />);
  expect(screen.queryByTestId("K22-10")).not.toBeInTheDocument();

  rerender(<ActivityAnalysisBody {...props({ ...input, thresholdWork: { ...input.thresholdWork, wPrimeDepletionPct: 74 } })} />);
  const reserve = within(screen.getByTestId("K22-10"));
  expect(reserve.getByText("26%")).toBeVisible();
  expect(reserve.getByText("74%")).toBeVisible();
});

it("keeps the longest match with the intensity facts and shows the measured reserve model separately", () => {
  fixture.raw = {
    highIntensity: { matches: { count: 2, totalSec: 91, peakW: 300, longestW: 320, longestSec: 51 } },
    anaerobic: <p>CP and W prime</p>,
  };
  renderWithProviders(<ActivityAnalysisBody {...props(rich)} />);

  const intensity = within(screen.getByTestId("K22-3"));
  expect(intensity.getByText("51초")).toBeVisible();
  expect(intensity.getByText("320 W")).toBeVisible();
  expect(intensity.queryByText("CP and W prime")).not.toBeInTheDocument();
  expect(within(screen.getByTestId("K22-10")).getByText("CP and W prime")).toBeVisible();
});

it("omits power and intensity topics for a ride with only GPS data", () => {
  renderWithProviders(<ActivityAnalysisBody {...props({
    ...rich, availability: { ...rich.availability!, power: "not_applicable", heartRate: "unavailable" },
    powerFingerprint: undefined, thresholdWork: undefined, zones: undefined,
  })} peakInspector={null} />);

  expect(screen.queryByTestId("K22-2")).not.toBeInTheDocument();
  expect(screen.queryByTestId("K22-3")).not.toBeInTheDocument();
});

it("keeps the selected sensor average when the saved power metrics are suppressed", () => {
  fixture.raw = { power: <p>Average power 190 W</p> };
  const input = props(rich);
  renderWithProviders(<ActivityAnalysisBody {...input} analysisProps={{ ...input.analysisProps, suppressServerPowerMetrics: true }} />);

  const records = within(screen.getByTestId("K22-2"));
  expect(records.getByText("Average power 190 W")).toBeVisible();
  expect(records.queryByTestId("power-curve")).not.toBeInTheDocument();
  expect(records.queryByText("peak locator")).not.toBeInTheDocument();
});

it("keeps saved speed and hides terrain details when elevation is suspect", () => {
  fixture.raw = { exercise: <p>saved speed</p>, climbs: <p>climb detail</p> };
  renderWithProviders(<ActivityAnalysisBody {...props({
    ...rich, routeLoad: { ...rich.routeLoad, elevationSuspect: true },
  })} />);
  const speed = within(screen.getByTestId("K22-13"));
  expect(speed.getByRole("heading", { name: "속도" })).toBeVisible();
  expect(speed.getByText("saved speed")).toBeVisible();
  expect(speed.queryByText("9%")).not.toBeInTheDocument();
  expect(speed.queryByText("climb detail")).not.toBeInTheDocument();
});

it("shows only the saved calorie total for heart-rate or time based load without power", () => {
  fixture.raw = { energyFacts: <p>power work</p>, metabolism: <p>FATMAX</p> };
  renderWithProviders(<ActivityAnalysisBody {...props({
    ...rich, session: { discipline: "bike", loadSource: "trimp", caloriesKcal: 210 },
    availability: { ...rich.availability!, power: "unavailable" },
  })} totalCalories={null} />);
  expect(screen.getByTestId("K22-12")).toHaveTextContent("210 kcal");
  expect(screen.getByTestId("K22-12")).not.toHaveTextContent(/FATMAX|power work|319 kcal/);
});

it("keeps independent heart-rate, cadence and pedal balance for estimated power", () => {
  fixture.raw = { cadence: <p>saved cadence</p>, heartRate: <p>saved heart rate</p>, dynamics: <p>measured pedal balance</p> };
  renderWithProviders(<ActivityAnalysisBody {...props({
    ...rich, availability: { ...rich.availability!, power: "estimated" },
  })} />);
  const efficiency = within(screen.getByTestId("K22-11"));
  expect(efficiency.getByText("saved cadence")).toBeVisible();
  expect(efficiency.getByText("saved heart rate")).toBeVisible();
  fireEvent.click(efficiency.getByText("페달링 패턴 자세히 보기"));
  expect(efficiency.getByText("measured pedal balance")).toBeVisible();
});
