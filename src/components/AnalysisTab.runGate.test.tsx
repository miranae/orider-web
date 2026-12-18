import { cleanup, fireEvent, render as rtlRender, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../contexts/ThemeContext";
import { OriderThemeProvider } from "../theme";
import koTerms from "../i18n/resources/ko/termGlossary.json";
import enTerms from "../i18n/resources/en/termGlossary.json";
import koActivity from "../i18n/resources/ko/activity.json";
import koGlossary from "../i18n/resources/ko/metricGlossary.json";
import enGlossary from "../i18n/resources/en/metricGlossary.json";
import enActivity from "../i18n/resources/en/activity.json";
import type { ActivityStreams } from "@shared/types";
import type { UseActivityMetricsState } from "../hooks/useActivityMetrics";

const state = vi.hoisted(() => ({ metrics: {} as UseActivityMetricsState, units: "metric" as "metric" | "imperial", language: null as "ko" | "en" | null }));
vi.mock("../hooks/useActivityMetrics", () => ({ useActivityMetrics: () => state.metrics }));
vi.mock("react-i18next", () => ({ useTranslation: (namespace = "activity") => ({ t: (key: string, values?: Record<string, unknown>) => {
  if (!state.language) return key;
  const resource: unknown = namespace === "termGlossary" ? (state.language === "ko" ? koTerms : enTerms) : namespace === "metricGlossary" ? (state.language === "ko" ? koGlossary : enGlossary) : state.language === "ko" ? koActivity : enActivity;
  const value = key.split(".").reduce<unknown>((node, part) => node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined, resource);
  return typeof value === "string" ? value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? "")) : key;
} }) }));
vi.mock("./ZoneDistributionChart", () => ({ default: ({ title, zones = [], emptyDescription }: { title: string; zones?: { seconds: number }[]; emptyDescription?: string }) => <section aria-label={title}>{title}{!zones.some(zone => zone.seconds > 0) && emptyDescription && <p>{emptyDescription}</p>}</section> }));
vi.mock("../contexts/LocaleContext", () => ({ useLocale: () => ({ locale: "ko", units: state.units }) }));

afterEach(() => { cleanup(); state.units = "metric"; state.language = null; });

/** 파워·심박이 전혀 없는 GPS 전용 러닝의 서버 정본. 가장 흔한 러너 구성이다. */
function gpsOnlyRunMetrics(): UseActivityMetricsState {
  return {
    status: "ready",
    metrics: {
      discipline: "run", distanceKm: 16.02, durationSec: 5445, movingTimeSec: 3900,
      avgPower: null, np: null, avgHr: null, maxHr: null,
      powerZoneSec: [], hrZoneSec: [], mmp: {},
      splits: [
        { km: 1, paceSec: 243, gapSec: 238, elevGain: 4, elevLoss: 3, avgHr: null, avgCadence: null },
        { km: 2, paceSec: 247, gapSec: 240, elevGain: 5, elevLoss: 4, avgHr: null, avgCadence: null },
      ],
      runMetrics: { gapAvgSec: 239, minPaceSecPerKm: 205, paceStdDevSec: 12 },
    },
  } as unknown as UseActivityMetricsState;
}

function renderRun() {
  return render(
    <AnalysisTab
      activityId="strava_1" sport="run" isOwner
      streams={{ time: [], distance: [] } as unknown as ActivityStreams}
      summary={{ distance: 16020 } as never}
    />,
  );
}

import AnalysisTab from "./AnalysisTab";
import MetabolismCard from "./MetabolismCard";
import RunAnalysisPanel from "./activity/RunAnalysisPanel";
import { MemoryRouter } from "react-router-dom";

// 경고의 해결 링크(LocalizedLink)가 라우터 안에서 그려진다.
const render: typeof rtlRender = ((ui: Parameters<typeof rtlRender>[0], options?: Parameters<typeof rtlRender>[1]) => rtlRender(ui, { wrapper: MemoryRouter, ...options })) as typeof rtlRender;

describe("러닝 분석 게이트", () => {
  it("인증 대기 러닝 분석은 데이터 결측을 단정하지 않고 로그인 후 실제 상태로 전환한다", () => {
    state.language = "ko";
    state.metrics = { status: "missing", metrics: null } as UseActivityMetricsState;
    const signIn = vi.fn();
    const props = { sport: "run" as const, streams: { time: [], distance: [] } as unknown as ActivityStreams };
    const { rerender } = render(<AnalysisTab {...props} streamsSignInRequired onSignIn={signIn} />);
    expect(screen.getByText("로그인하고 상세 분석을 확인하세요")).toBeInTheDocument();
    expect(screen.queryByTestId("analysis-missing")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "로그인" }));
    expect(signIn).toHaveBeenCalledOnce();
    rerender(<AnalysisTab {...props} streamsSignInRequired={false} onSignIn={signIn} />);
    expect(screen.getByTestId("analysis-missing")).toBeInTheDocument();
    expect(screen.queryByText("로그인하고 상세 분석을 확인하세요")).not.toBeInTheDocument();
  });

  it("로그인 대기 상태에서도 이미 공개된 러닝 페이스·심박 요약은 표시한다", () => {
    state.language = "ko";
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgHr: 150, avgSpeedKph: 12 });
    render(<AnalysisTab sport="run" streams={{ time: [], distance: [] } as unknown as ActivityStreams} streamsSignInRequired />);
    expect(screen.getByTestId("run-recap")).toHaveTextContent("5:00/km");
    expect(screen.getByText("150")).toBeInTheDocument();
  });

  it.each(["ko", "en"] as const)("서버 근거로만 쉬운 요약을 보여주고 고급 지표를 접어 둔다 locale=%s", language => {
    state.language = language;
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgSpeedKph: 12, avgHr: 150, avgPower: 264, trimp: 90 });
    renderRun();
    const recap = screen.getByTestId("run-recap");
    expect(recap).toHaveTextContent(language === "ko" ? "16.0km를 평균 5:00/km로 달렸어요." : "You covered 16.0km at an average pace of 5:00/km.");
    expect(recap).not.toHaveTextContent(/PR|FTP|개인 최고|개선|회복|injury|recovery|improved|\{\{/);
    expect(screen.getByTestId("run-recap").nextElementSibling).toBe(screen.getByTestId("run-split-profile"));
    const details = screen.getByTestId("run-detail-disclosure");
    expect(details).not.toHaveAttribute("open");
    expect(within(details).getByText(language === "ko" ? "러닝 파워" : "Running power")).not.toBeVisible();
    details.setAttribute("open", "");
    expect(within(details).getByText("264 W")).toBeVisible();
    expect(screen.getByTestId("run-raw-splits")).not.toHaveAttribute("open");
  });

  it.each(["ko", "en"] as const)("보조 요약과 심박 전문 지표는 접고 평균 심박과 선택 구간은 유지한다 locale=%s", language => {
    state.language = language;
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgSpeedKph: 12, avgHr: 150, maxHr: 172, decoupling: { basis: "speed_hr", hrDriftPct: 3.2, decouplingPct: 4.1 } });
    renderRun();
    const resource = language === "ko" ? koActivity : enActivity;
    const recapDetails = screen.getByTestId("run-recap-details");
    expect(recapDetails).not.toHaveAttribute("open");
    expect(within(recapDetails).getByText(/3:59/)).not.toBeVisible();
    expect(screen.getByTestId("selected-run-split")).toBeVisible();
    const hrDetails = screen.getByTestId("run-hr-details");
    expect(hrDetails).not.toHaveAttribute("open");
    expect(within(hrDetails).getByText("3.2%")).not.toBeVisible();
    expect(screen.getByText("150")).toBeVisible();
    hrDetails.setAttribute("open", "");
    expect(within(hrDetails).getByText("3.2%")).toBeVisible();
    expect(hrDetails).toHaveTextContent(resource.analysis.run.hrDriftDefinition);
    expect(hrDetails).toHaveTextContent(resource.analysis.run.hrComparisonLimits);
  });

  it("선택 콜백은 초기·키보드·부분 구간의 원래 서버 행을 전달하고 결측이면 비운다", () => {
    state.language = "ko";
    const metrics = gpsOnlyRunMetrics().metrics!;
    const splits = [{ km: 1, paceSec: 300 }, { km: 2, paceSec: 310 }, { km: 2.5, paceSec: 320 }, { km: 3, paceSec: NaN }];
    const onSelectSplit = vi.fn();
    const { container, rerender } = render(<RunAnalysisPanel metrics={{ ...metrics, splits, distanceKm: 2.5 }} onSelectSplit={onSelectSplit} />);
    expect(container.querySelector('[data-analysis-section="splits"]')).toBeNull();
    expect(onSelectSplit).toHaveBeenLastCalledWith(splits[0]);
    const rows = within(screen.getByRole("group", { name: "km별 페이스 탐색" })).getAllByRole("button");
    fireEvent.keyDown(rows[0]!, { key: "ArrowDown" });
    expect(onSelectSplit).toHaveBeenLastCalledWith(splits[1]);
    fireEvent.click(rows[2]!);
    expect(onSelectSplit).toHaveBeenLastCalledWith(splits[2]);
    expect(onSelectSplit.mock.calls.at(-1)![0]).toBe(splits[2]);
    rerender(<RunAnalysisPanel metrics={{ ...metrics, splits: [] }} onSelectSplit={onSelectSplit} />);
    expect(onSelectSplit).toHaveBeenLastCalledWith(null);
  });

  it("위치 근거가 있을 때만 선택 구간 보기 동작을 노출한다", () => {
    state.language = "en";
    const metrics = gpsOnlyRunMetrics().metrics!;
    const onViewSplitLocation = vi.fn();
    const { rerender } = render(<RunAnalysisPanel metrics={metrics} onViewSplitLocation={onViewSplitLocation} />);
    expect(screen.queryByRole("button", { name: "View route and elevation" })).not.toBeInTheDocument();
    rerender(<RunAnalysisPanel metrics={metrics} onViewSplitLocation={onViewSplitLocation} canViewSplitLocation />);
    fireEvent.click(screen.getByRole("button", { name: "View route and elevation" }));
    expect(onViewSplitLocation).toHaveBeenCalledTimes(1);
    rerender(<RunAnalysisPanel metrics={metrics} onViewSplitLocation={onViewSplitLocation} canViewSplitLocation={false} />);
    expect(screen.queryByRole("button", { name: "View route and elevation" })).not.toBeInTheDocument();
  });

  it("21개 스플릿은 세로 탐색하며 마지막 구간의 결과도 목록 위에서 즉시 확인한다", () => {
    state.language = "ko";
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { distanceKm: 21.02, splits: Array.from({ length: 21 }, (_, index) => ({ km: index + 1, paceSec: 350 - index, gapSec: 345 - index, avgHr: 140 + index, avgCadence: 95, elevGain: 1, elevLoss: 1 })), cadenceUnit: "strides_per_minute" });
    renderRun();
    const group = screen.getByRole("group", { name: "km별 페이스 탐색" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons).toHaveLength(21);
    expect(group).toHaveStyle({ overflowY: "auto", overflowX: "hidden", maxHeight: "calc(var(--space-8) * 6)" });
    expect(buttons[0]).toHaveStyle({ minHeight: "44px" });
    buttons[0]!.focus();
    fireEvent.keyDown(buttons[0]!, { key: "End" });
    expect(buttons[20]).toHaveFocus();
    expect(buttons[20]).toHaveAttribute("aria-pressed", "true");
    const selected = screen.getByTestId("selected-run-split");
    expect(selected).toHaveTextContent("21km 구간 기록");
    expect(selected).toHaveTextContent("5:30/km");
    expect(selected).toHaveTextContent("160 bpm");
    expect(selected).toHaveTextContent("190 spm");
    expect(selected.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.keyDown(buttons[20]!, { key: "ArrowUp" });
    expect(buttons[19]).toHaveFocus();
    fireEvent.keyDown(buttons[19]!, { key: "Home" });
    expect(buttons[0]).toHaveFocus();
    fireEvent.click(buttons[5]!);
    expect(selected).toHaveTextContent("6km 구간 기록");
  });

  it("단일·같은 페이스 막대는 차이를 만들어내지 않고 부분 구간은 가장 빠른 1km로 부르지 않는다", () => {
    state.language = "ko";
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { distanceKm: 1.5, splits: [{ km: 1, paceSec: 300, avgHr: null }, { km: 2, paceSec: 200, avgHr: null }] });
    renderRun();
    expect(screen.getByTestId("split-bar-1")).toHaveStyle({ width: "25%" });
    expect(screen.getByTestId("split-bar-2")).toHaveStyle({ width: "100%" });
    const group = screen.getByRole("group", { name: "km별 페이스 탐색" });
    const rows = within(group).getAllByRole("button");
    expect(rows[1]).toHaveTextContent("부분 구간");
    expect(rows[1]).not.toHaveTextContent("가장 빠름");
    cleanup();
    Object.assign(state.metrics.metrics!, { distanceKm: 2, splits: [{ km: 1, paceSec: 300 }, { km: 2, paceSec: 300 }] });
    renderRun();
    expect(screen.getByTestId("split-bar-1")).toHaveStyle({ width: "100%" });
    expect(screen.getByTestId("split-bar-2")).toHaveStyle({ width: "100%" });
    cleanup();
    Object.assign(state.metrics.metrics!, { distanceKm: null, distanceSource: null, splits: [{ km: 1, paceSec: 300 }] });
    renderRun();
    expect(screen.getByTestId("split-bar-1")).toHaveStyle({ width: "100%" });
    expect(screen.getByRole("group", { name: "km별 페이스 탐색" })).not.toHaveTextContent("가장 빠름");
  });

  it("센서 비공개·결측을 추정으로 채우지 않고 케이던스 해설은 정의만 보여준다", () => {
    state.language = "en";
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgSpeedKph: null, avgCadence: null, avgPower: null, avgHr: null, cadenceUnit: "spm", splits: [{ km: 1, paceSec: 337, gapSec: null, avgHr: null, avgCadence: 191 }] });
    renderRun();
    const selected = screen.getByTestId("selected-run-split");
    expect(selected).not.toHaveTextContent(/bpm|W|Grade-adjusted/);
    expect(screen.queryByText("Running power")).not.toBeInTheDocument();
    fireEvent.click(within(selected).getByRole("button", { name: /Cadence — Show metric explanation/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent(enGlossary.cadence.definition);
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/170|185|optimal|target/);
  });

  it.each(["ko", "en"] as const)("러닝 심박 존 제목이 번역 키 대신 현지화된 제목으로 보인다 locale=%s", language => {
    state.language = language;
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgHr: 150, maxHr: 172, hrZoneSec: [0, 0, 100, 200, 0] });
    const { container } = renderRun();
    const resource = language === "ko" ? koActivity : enActivity;
    expect(screen.getByText(resource.analysis.zones.hr)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/analysis\.|runCards\.|stat\./);
  });

  it("페이스 단위는 마일 설정을 따르되 스플릿은 원래 1km 단위다", () => {
    state.units = "imperial";
    state.metrics = gpsOnlyRunMetrics();
    renderRun();
    expect(screen.getByText("6:25/mi")).toBeInTheDocument();
    expect(screen.getAllByText("analysis.run.splitsUnits").length).toBeGreaterThan(0);
  });
  it("부분 공유 스플릿에서 고도가 빠져도 페이스를 보존한다", () => {
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { splits: [{ km: 1, paceSec: 337, gapSec: null }] });
    renderRun();
    expect(within(screen.getByTestId("selected-run-split")).getByText("5:37/km")).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });
  it("이전 분석과 업로드 중인 입력은 수치와 함께 표시한다", () => {
    state.metrics = { ...gpsOnlyRunMetrics(), status: "stale" } as UseActivityMetricsState;
    Object.assign(state.metrics.metrics!, { inputPending: true, computedAt: 1000, version: 33 });
    renderRun();
    expect(screen.getByText("serverMetrics.staleChip")).toBeInTheDocument();
    expect(screen.getByText("serverMetrics.provisionalChip")).toBeInTheDocument();
  });

  it("러닝 파워를 FTP·NP·페달 분석과 분리한다", () => {
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgPower: 264, np: 290, if: 1.2, vi: 1.1, avgHr: 150, avgCadence: 88.8, cadenceUnit: "strides_per_minute", contextSnapshot: { ftp: null }, quadrant: { q1Pct: 20 }, cyclingDynamics: {} });
    renderRun();
    expect(screen.getByText("stat.runningPower")).toBeInTheDocument();
    expect(screen.getByText(/178 spm/)).toBeInTheDocument();
    for (const label of ["NP", "IF", "VI", "overviewEvidence.ftpMissing", "analysis.section.pedalQuality", "analysis.metric.ef", "analysis.metric.decoupling"]) expect(screen.queryByText(label)).not.toBeInTheDocument();
  });

  it("뷰어에게도 러닝 스플릿을 보존한다", () => {
    state.metrics = gpsOnlyRunMetrics();
    render(<AnalysisTab activityId="public-run" sport="run" streams={{ time: [], distance: [] } as unknown as ActivityStreams} />);
    expect(screen.getAllByText("analysis.section.splits").length).toBeGreaterThan(0);
    expect(screen.getByText("3:59/km")).toBeInTheDocument();
  });

  it("파워·심박이 없어도 러닝 분석을 막지 않는다", () => {
    state.metrics = gpsOnlyRunMetrics();
    renderRun();
    // 이 문구가 뜨면 아래 러닝 섹션 전체가 조기 종료로 unreachable 이다.
    expect(screen.queryByText("analysis.empty.noStreamsTitle")).not.toBeInTheDocument();
    expect(screen.getAllByText("analysis.section.splits").length).toBeGreaterThan(0);
  });

  it("서버 러닝 지표를 카드로 노출한다", () => {
    state.metrics = gpsOnlyRunMetrics();
    renderRun();
    expect(screen.getByText("analysis.metric.fastestKm")).toBeInTheDocument();
    expect(screen.getByText("analysis.metric.paceConsistency")).toBeInTheDocument();
  });

  it("공개 스플릿 누락을 센서 스트림 없음으로 오인하지 않는다", () => {
    state.metrics = {
      status: "ready",
      metrics: { discipline: "run", distanceKm: 5, durationSec: 1800, avgPower: null, avgHr: null, splits: [], runMetrics: {} },
    } as unknown as UseActivityMetricsState;
    renderRun();
    expect(screen.queryByText("analysis.empty.noStreamsTitle")).not.toBeInTheDocument();
    expect(screen.getByText("analysis.run.splitsUnavailable")).toBeInTheDocument();
  });
});


describe("running split measurement quality", () => {
  it.each(["ko", "en"] as const)("explains a conflicting timer without presenting split pace locale=%s", language => {
    state.language = language;
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { avgSpeedKph: 12, runMetrics: { gapAvgSec: 239, minPaceSecPerKm: 205, splitTimeBasis: "observed_moving", splitTimeStatus: "native_timer_mismatch", splitMovingTimeSec: 4000 } });
    const { container } = renderRun();
    const resource = language === "ko" ? koActivity : enActivity;
    expect(screen.getByText(resource.analysis.run.splitTimerMismatch)).toBeVisible();
    expect(screen.queryByTestId("run-split-profile")).not.toBeInTheDocument();
    expect(screen.queryByTestId("run-raw-splits")).not.toBeInTheDocument();
    expect(screen.getByTestId("run-recap")).toHaveTextContent("5:00/km");
    expect(screen.getByTestId("run-recap")).not.toHaveTextContent(/3:59|3:25/);
    expect(container).not.toHaveTextContent(/native_timer|observed_moving|splitTimerMismatch/);
  });
  it.each(["ko", "en"] as const)("keeps missing split elevation unavailable while showing measured zero locale=%s", language => {
    state.language = language;
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { splits: [{ km: 1, paceSec: 337, gapSec: null, elevGain: null, elevLoss: null }, { km: 2, paceSec: 340, gapSec: 340, elevGain: 0, elevLoss: 0 }] });
    renderRun();
    const resource = language === "ko" ? koActivity : enActivity;
    expect(screen.getByTestId("selected-run-split")).toHaveTextContent("5:37/km");
    expect(within(screen.getByTestId("selected-run-split")).queryByText(resource.analysis.metric.elevGain)).not.toBeInTheDocument();
    const rows = within(screen.getByTestId("run-raw-splits")).getAllByRole("row", { hidden: true });
    expect(within(rows[1]!).getAllByRole("cell", { hidden: true }).slice(1, 3).map(cell => cell.textContent)).toEqual(["—", "—"]);
    expect(rows[2]).toHaveTextContent("+0m / −0m");
    const group = screen.getByRole("group", { name: resource.analysis.run.profileLabel });
    fireEvent.click(within(group).getAllByRole("button")[1]!);
    expect(within(screen.getByTestId("selected-run-split")).getByText(resource.analysis.metric.elevGain)).toBeInTheDocument();
    expect(screen.getByTestId("selected-run-split")).toHaveTextContent("0m");
  });
});


describe("분석 용어 설명의 공용 동선", () => {
  it.each(["ko", "en"] as const)("NP·IF·TSS는 개요와 같은 정의를 텍스트 트리거로 연다 locale=%s", language => {
    state.language = language;
    state.metrics = gpsOnlyRunMetrics();
    Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: 200, np: 220, tss: 70, if: 0.8, powerZoneSec: [], hrZoneSec: [], runMetrics: null, splits: [] });
    render(<ThemeProvider><OriderThemeProvider><AnalysisTab sport="ride" isOwner streams={{ time: [], distance: [] } as unknown as ActivityStreams} /></OriderThemeProvider></ThemeProvider>);
    const terms = language === "ko" ? koTerms : enTerms;
    for (const id of ["np", "if", "tss"] as const) {
      const trigger = document.querySelector(`[data-glossary-key="${id}"] button`)!;
      expect(trigger).toHaveStyle({ color: "var(--color-primary-dark)" });
      expect((trigger as HTMLElement).style.textDecoration).toBe("");
      expect(trigger.querySelector("svg")).toBeNull();
      fireEvent.focus(trigger);
      fireEvent.click(trigger);
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toHaveClass("ds-tooltip-content");
      expect(tooltip).toHaveTextContent(terms.terms[id].label);
      expect(tooltip).toHaveTextContent(terms.terms[id].description);
      expect(trigger).toHaveAttribute("aria-describedby", tooltip.id);
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.blur(trigger);
    }
  });
});


it.each(["ko", "en"] as const)("대사와 FATMAX도 같은 텍스트 설명 동선을 제공한다 locale=%s", language => {
  state.language = language;
  render(<MetabolismCard substrate={{ totalKcal: 500, fatKcal: 200, carbKcal: 300, fatPct: 0.4 }}
    fatMax={{ fatMaxWatts: 170, fatMaxPctFtp: 0.68, sustainableMin: null, tssAtFatMax: null }} />);
  const activity = language === "ko" ? koActivity : enActivity;
  const terms = language === "ko" ? koTerms : enTerms;
  for (const label of [activity.metabolism.section, activity.metabolism.fatMaxZone]) {
    const trigger = screen.getByRole("button", { name: terms.openLabel.replace("{{term}}", label) });
    expect(trigger).toHaveStyle({ color: "var(--color-primary-dark)" });
    expect((trigger as HTMLElement).style.textDecoration).toBe("");
    expect(trigger.querySelector("svg")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole("tooltip")).toHaveClass("ds-tooltip-content");
    if (label === activity.metabolism.fatMaxZone) expect(screen.getByRole("tooltip")).toHaveTextContent(terms.terms.fatmax.description);
    fireEvent.keyDown(document, { key: "Escape" });
  }
});


it.each(["ko", "en"] as const)("Threshold describes the recorded FTP band instead of a lactate test locale=%s", language => {
  state.language = language;
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: 200, np: 220, zonesSec: { sweetSpot: 0, threshold: 60, vo2: 0, anaerobic: 0 }, powerZoneSec: [], hrZoneSec: [], runMetrics: null, splits: [] });
  render(<ThemeProvider><OriderThemeProvider><AnalysisTab sport="ride" isOwner streams={{ time: [], distance: [] } as unknown as ActivityStreams} /></OriderThemeProvider></ThemeProvider>);
  fireEvent.click(screen.getByText("Threshold", { selector: "button" }));
  const tooltip = screen.getByRole("tooltip");
  expect(tooltip).toHaveClass("ds-tooltip-content");
  expect(tooltip).toHaveTextContent((language === "ko" ? koActivity : enActivity).analysis.glossary.threshold);
  expect(tooltip).toHaveTextContent(/95[~–]106%/);
});


it.each(["ko", "en"] as const)("긴 분석 숫자와 단위를 중간에서 나누지 않는다 locale=%s", language => {
  state.language = language;
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", durationSec: 2405, avgPower: 140, np: 160, contextSnapshot: { weightKg: 80 }, powerZoneSec: [], hrZoneSec: [], runMetrics: null, splits: [] });
  render(<ThemeProvider><OriderThemeProvider><AnalysisTab sport="ride" isOwner streams={{ time: [], distance: [] } as unknown as ActivityStreams} /></OriderThemeProvider></ThemeProvider>);
  for (const text of ["0:40:05", "1.75"]) {
    const value = screen.getByText(text);
    expect(value).toHaveStyle({ whiteSpace: "nowrap", flexShrink: 0 });
    expect(value.parentElement).toHaveStyle({ flexWrap: "wrap" });
    expect(value.closest(".activity-analysis-metric-grid")).toBeInTheDocument();
  }
  expect(screen.getAllByText("W/kg", { selector: ".ds-text--unit" })[0]).toHaveStyle({ whiteSpace: "nowrap", flexShrink: 0 });
});

it("integrated Analysis removes only populated rich-summary fields and preserves stored TSS plus uncovered power durations", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: 200, np: 220, tss: 70, if: 0.8, mmp: { "5s": 400, "5m": 240 }, matches: { count: 2, totalSec: 42, longestSec: 30, peakW: 400 }, powerZoneSec: [], hrZoneSec: [], runMetrics: null, splits: [] });
  const base = { activityId: "bike", sport: "ride" as const, isOwner: true, streams: { time: [], distance: [] } as unknown as ActivityStreams };
  const { rerender } = render(<ThemeProvider><OriderThemeProvider><AnalysisTab {...base} integratedPresentation={{ session: { discipline: "bike", load: 70, normalizedPowerW: 220 }, powerFingerprint: [{ duration: "5m", watts: 240 }], thresholdWork: { matchesTotalSec: 42 } }} /></OriderThemeProvider></ThemeProvider>);
  expect(screen.queryByText("NP")).not.toBeInTheDocument();
  expect(screen.getByText("IF")).toBeInTheDocument();
  expect(screen.getByText("analysis.metric.matchesTime")).toBeInTheDocument();
  expect(screen.getByText("70")).toBeInTheDocument();
  expect(screen.getByText("analysis.section.powerCurve")).toBeInTheDocument();
  rerender(<ThemeProvider><OriderThemeProvider><AnalysisTab {...base} integratedPresentation={{ session: { discipline: "bike", intensityFactor: 0.8 }, thresholdWork: { matchesCount: 2, matchesTotalSec: 42 } }} /></OriderThemeProvider></ThemeProvider>);
  expect(screen.getByText("NP")).toBeInTheDocument();
  expect(screen.queryByText("analysis.metric.matchesTime")).not.toBeInTheDocument();
  expect(screen.queryByText("IF")).not.toBeInTheDocument();
  rerender(<ThemeProvider><OriderThemeProvider><AnalysisTab {...base} /></OriderThemeProvider></ThemeProvider>);
  expect(screen.getByText("NP")).toBeInTheDocument();
  expect(screen.getByText("IF")).toBeInTheDocument();
});

it("does not leave a power heading when its only metric is already in the rich visualization", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: null, np: 220, powerZoneSec: [], hrZoneSec: [], runMetrics: null, splits: [] });
  const { rerender } = render(<ThemeProvider><OriderThemeProvider><AnalysisTab sport="ride" isOwner streams={{ time: [], distance: [] } as unknown as ActivityStreams} integratedPresentation={{ session: { discipline: "bike", normalizedPowerW: 220 } }} /></OriderThemeProvider></ThemeProvider>);
  expect(screen.queryByText("analysis.section.power")).not.toBeInTheDocument();
  rerender(<ThemeProvider><OriderThemeProvider><AnalysisTab sport="ride" isOwner streams={{ time: [], distance: [] } as unknown as ActivityStreams} /></OriderThemeProvider></ThemeProvider>);
  expect(screen.getByText("analysis.section.power")).toBeInTheDocument();
});

it("suppresses an exactly matching HR distribution but preserves raw zones when the presentation differs", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: null, np: null, avgHr: 140, hrZoneSec: [10, 20, 30, 0, 0], runMetrics: null, splits: [] });
  const props = { sport: "ride" as const, isOwner: true, streams: { time: [], distance: [] } as unknown as ActivityStreams };
  const { rerender } = render(<AnalysisTab {...props} integratedPresentation={{ session: { discipline: "bike" }, zones: [{ kind: "heartRate", priority: "primary", seconds: [10, 20, 30, 0, 0] }] }} />);
  expect(screen.queryByText("analysis.zones.hr")).not.toBeInTheDocument();
  rerender(<AnalysisTab {...props} integratedPresentation={{ session: { discipline: "bike" }, zones: [{ kind: "heartRate", priority: "primary", seconds: [10, 20, 31, 0, 0] }] }} />);
  expect(screen.getByText("analysis.zones.hr")).toBeInTheDocument();
});

it("shows one matching fuel split in integrated analysis while preserving FATMAX, model differences and standalone output", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: 200, np: null, powerZoneSec: [], hrZoneSec: [], runMetrics: null, splits: [], substrate: { totalKcal: 319, fatKcal: 75, carbKcal: 244, fatPct: 0.236 }, fatMax: { fatMaxWatts: 170, fatMaxPctFtp: 0.68 } });
  const props = { sport: "ride" as const, isOwner: true, streams: { time: [], distance: [] } as unknown as ActivityStreams };
  const presentation = { session: { discipline: "bike" as const }, energy: { totalKcal: 319, fatKcal: 75, carbKcal: 244, fatPct: 23.6, carbPct: 76.4 } };
  const { container, rerender } = render(<ThemeProvider><OriderThemeProvider><AnalysisTab {...props} integratedPresentation={presentation} /></OriderThemeProvider></ThemeProvider>);
  expect(container.querySelector(".fuel-split-bar")).toBeNull();
  expect(screen.getByText("170")).toBeInTheDocument();
  rerender(<ThemeProvider><OriderThemeProvider><AnalysisTab {...props} integratedPresentation={{ ...presentation, energy: { ...presentation.energy, totalKcal: 336 } }} /></OriderThemeProvider></ThemeProvider>);
  expect(container.querySelectorAll(".fuel-split-bar")).toHaveLength(1);
  rerender(<ThemeProvider><OriderThemeProvider><AnalysisTab {...props} /></OriderThemeProvider></ThemeProvider>);
  expect(container.querySelectorAll(".fuel-split-bar")).toHaveLength(1);
  state.metrics = { ...state.metrics, metrics: { ...state.metrics.metrics!, fatMax: null } };
  rerender(<ThemeProvider><OriderThemeProvider><AnalysisTab {...props} integratedPresentation={presentation} /></OriderThemeProvider></ThemeProvider>);
  expect(screen.queryByText("metabolism.section")).not.toBeInTheDocument();
});


it.each([true, false])("explains missing activity-time HR reference in empty zones, assembled=%s", assembled => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgHr: 150, runMetrics: null, splits: [] });
  const props = { sport: "ride" as const, streams: { time: [], distance: [] } as unknown as ActivityStreams,
    renderSections: assembled ? ((sections: import("./AnalysisTab").ActivityAnalysisSections) => <>{sections.zones}</>) : undefined };
  const { rerender } = render(<AnalysisTab {...props} isOwner />);
  const zone = () => within(screen.getByRole("region", { name: "analysis.zones.hr" }));
  const ownerNotice = assembled ? "analysisReading.hrZonesLockedOwner" : "overviewEvidence.hrContextMissing";
  expect(zone().getByText(ownerNotice)).toBeInTheDocument();
  if (assembled) expect(zone().getByRole("link", { name: ownerNotice })).toHaveAttribute("href", expect.stringContaining("focus=max-hr"));
  rerender(<AnalysisTab {...props} isOwner={false} />);
  expect(zone().getByText(assembled ? "analysisReading.hrZonesLockedOther" : ownerNotice)).toBeInTheDocument();
  expect(zone().queryByRole("link")).not.toBeInTheDocument();
  state.metrics = { ...state.metrics, metrics: { ...state.metrics.metrics!, contextSnapshot: { maxHr: 190 } } } as UseActivityMetricsState;
  rerender(<AnalysisTab {...props} isOwner />);
  expect(screen.queryByText("overviewEvidence.hrContextMissing")).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "analysis.zones.hr" })).getByText("analysis.empty.hrZonesDesc")).toBeInTheDocument();
});

// 심박 기준 정본이 없다는 경고 문구를 주인이 누르면 최대심박 칸으로. 남에게는 글자 그대로, 덧붙는 문장 없음.
it("makes the missing heart-rate reference notice open the max-HR field only for the owner", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgHr: 150, runMetrics: null, splits: [] });
  const props = { sport: "ride" as const, streams: { time: [], distance: [] } as unknown as ActivityStreams };
  const { rerender } = render(<AnalysisTab {...props} isOwner />);
  const notice = screen.getAllByText("overviewEvidence.hrContextMissing").find((node) => node.closest("a"))!.closest("a");
  expect(notice).toHaveAttribute("href", expect.stringContaining("/settings/training?sport=bike&focus=max-hr"));
  rerender(<AnalysisTab {...props} isOwner={false} />);
  expect(screen.getAllByText("overviewEvidence.hrContextMissing").every((node) => !node.closest("a"))).toBe(true);
});

// 분석 스트림 없음 빈 상태 문구를 주인이 누르면 연동(가져오기) 화면으로. 남에게는 글자 그대로, 새 버튼 없음.
it("makes the no-stream empty state open connections only for the owner", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", runMetrics: null, splits: [] });
  const props = { sport: "ride" as const, streams: { time: [], distance: [] } as unknown as ActivityStreams };
  const { rerender } = render(<AnalysisTab {...props} isOwner />);
  for (const key of ["analysis.empty.noStreamsTitle", "analysis.noData"]) {
    expect(screen.getByRole("link", { name: key })).toHaveAttribute("href", expect.stringContaining("/settings/connections"));
  }
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  rerender(<AnalysisTab {...props} isOwner={false} />);
  expect(screen.getByText("analysis.empty.noStreamsTitle")).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

// 가상 파워 칩을 주인이 누르면 기기 설정의 가상 파워 칸으로. 남에게는 칩 그대로.
it("makes the virtual-power chip open the device virtual-power field only for the owner", () => {
  state.metrics = gpsOnlyRunMetrics();
  Object.assign(state.metrics.metrics!, { discipline: "bike", avgPower: 200, np: 220, runMetrics: null, splits: [] });
  const props = { sport: "ride" as const, isVirtualPower: true, streams: { time: [], distance: [] } as unknown as ActivityStreams };
  const themed = (owner: boolean) => <ThemeProvider><OriderThemeProvider><AnalysisTab {...props} isOwner={owner} /></OriderThemeProvider></ThemeProvider>;
  const { rerender } = render(themed(true));
  expect(screen.getByRole("link", { name: "vp.badge" })).toHaveAttribute("href", expect.stringContaining("/settings/device?focus=virtual-power"));
  rerender(themed(false));
  expect(screen.getByText("vp.badge")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "vp.badge" })).not.toBeInTheDocument();
});

it("keeps a stale saved running curve and record in the real analysis panel", () => {
 state.language = "ko";
 state.metrics = gpsOnlyRunMetrics(); state.metrics.status = "stale";
 Object.assign(state.metrics.metrics!, { version: 1, inputCoverage: "complete", inputPending: false });
 Object.assign(state.metrics.metrics!.runMetrics!, { paceCurve: [{durationSec:300,paceSecPerKm:321}], distanceRecords: {"5km":1200} });
 renderRun();
 const panel = screen.getByTestId("run-efforts"); panel.setAttribute("open", "");
 expect(within(panel).getByText("5:21/km")).toBeVisible();
 expect(within(panel).getByText("20:00")).toBeVisible();
 expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
});

it("embedded canonical running keeps pace zones and split anchors on the real early return", () => {
  state.metrics = gpsOnlyRunMetrics();
  state.metrics = { ...state.metrics, metrics: { ...state.metrics.metrics!, avgHr: 145, hrZoneSec: [60, 120, 80, 0, 0], maxHr: 180 } };
  render(<AnalysisTab activityId="run-anchor" sport="run" embeddedSections isOwner
    streams={{ time: [], distance: [] } as unknown as ActivityStreams} />);
  expect(screen.getByTestId("K22-2")).toContainElement(screen.getByTestId("run-efforts"));
  expect(screen.getByTestId("K22-3")).toHaveAttribute("data-analysis-section", "zones");
  const target = screen.getByTestId("K22-4");
  expect(target).toBeInTheDocument();
  expect(target).toContainElement(screen.getByTestId("run-split-profile"));
  expect([...screen.getByTestId("run-analysis").querySelectorAll('[data-analysis-section="splits"]')]).toEqual([target]);
});

it("표시 가능한 부분 구간은 이동 대상으로 삼고 결측·무효·타이머 불일치 안내는 수동 탐색만 유지한다", () => {
  const metrics = gpsOnlyRunMetrics().metrics!;
  const partial = { km: 0.5, paceSec: 305 };
  const { rerender } = render(<RunAnalysisPanel embeddedSections metrics={{ ...metrics, splits: [partial] }} />);
  const target = screen.getByTestId("K22-4");
  expect(target).toHaveAttribute("data-analysis-section", "splits");
  expect(within(target).getByTestId("run-split-profile")).toBeVisible();
  for (const splits of [[], [{ km: 0, paceSec: 300 }, { km: 1, paceSec: NaN }]]) {
    rerender(<RunAnalysisPanel embeddedSections metrics={{ ...metrics, splits }} />);
    expect(target).not.toHaveAttribute("data-analysis-section");
    expect(within(target).getByText("analysis.run.splitsUnavailable")).toBeVisible();
  }
  rerender(<RunAnalysisPanel embeddedSections metrics={{ ...metrics,
    runMetrics: { ...metrics.runMetrics!, splitTimeStatus: "native_timer_mismatch" },
  }} />);
  expect(target).not.toHaveAttribute("data-analysis-section");
  expect(within(target).getByText("analysis.run.splitTimerMismatch")).toBeVisible();
});
