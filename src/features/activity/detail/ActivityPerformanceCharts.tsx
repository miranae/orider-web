import { hasImportedObservations } from "./importedActivityObservations";
import type { Activity, ActivityStreams } from "@shared/types";
import { isRawPartStreams } from "../../../services/activityStreamSource";
import { buildAlignedActivityChartChannels, buildRecordedChartSummary, type buildSummaryStats, type ActivitySensorSelectionContext } from "./activityDetailDerived";
import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../../contexts/LocaleContext";
import ElevationChart, { type OverlayDataset } from "../../../components/ElevationChart";
import { ActivityZoneTimeline } from "../../../components/activity/ActivityZoneTimeline";
import { Card, ChartLegend, Section, Text, ToggleButton, ToggleControls } from "../../../theme/components";
import { formatDistance } from "../../../utils/units";
import InfoTip from "../../../components/InfoTip";
import { elapsedRangeFromChartSelection, formatElapsedBoundary } from "./activityRangeSelection";
import { activityVisualRangeStats } from "./activityVisualRangeStats";
import { runningCadenceSpm } from "../../../utils/runningCadence";
import type { OverlayConfig, SampledPoint } from "./activityDetailUtils";
import type { ActivityAnalysisModel } from "../../../hooks/useActivityAnalysisModel";
import { ActivityStoredChartStats } from "./ActivityStoredChartStats";

interface ActivityPerformanceChartsProps {
  analysisStyle?: boolean;
  chartIdentity?: string;
  hoverIndex?: number | null;
  visualRange?: [number, number] | null;
  onVisualRangeChange?: (range: [number, number] | null) => void;
  visualSummaryStats?: ReturnType<typeof buildSummaryStats>;
  selectedElapsedRange?: { startOffsetSec: number; endOffsetSec: number } | null;
  rawElapsedAxis?: readonly number[] | null;
  sourceIndices?: readonly number[];
  rawStreams?: ActivityStreams | null;
  sensorSelectionContext?: ActivitySensorSelectionContext;
  segments?: readonly { id: string | number; name: string; startIndex: number; endIndex: number; summary?: string; href?: string }[];
  embedded?: boolean;
  axisControls?: ReactNode;
  rangeControls?: ReactNode;
  rangeAnalysis?: ReactNode;
  elapsedAxisSec?: readonly number[];
  xAxis?: "distance" | "elapsed";
  elevData: Array<{ distance: number; elevation: number }>;
  availableOverlays: OverlayConfig[];
  activeOverlays: Set<string>;
  focusedOverlayKey: string | null;
  toggleOverlay: (key: string) => void;
  chartOverlays: OverlayDataset[];
  hoverPoint: SampledPoint | null;
  summaryStats: ReturnType<typeof buildSummaryStats>;
  recording?: { activity: Activity; state: ActivityAnalysisModel["serverMetrics"] };
  canonicalSummary?: boolean;
  elevationSuspect?: boolean;
  powerPreview?: boolean;
  sport: string;
  recordedRunCadenceUnit: Parameters<typeof runningCadenceSpm>[1];
  onHoverIndex?: (index: number | null) => void;
  chartHighlightRange?: [number, number];
  hasElevation?: boolean;
  range?: [number, number];
  onRangeChange?: (range: [number, number]) => void;
  metrics: ActivityAnalysisModel["serverMetrics"]["metrics"];
  powerSource?: NonNullable<ActivityAnalysisModel["streamSensorSummary"]>["powerSource"];
}

/** 공유 웹/임베드 차트. 표본 선택·단위·서버 구간 계약은 기존 상세 모델을 그대로 사용한다. */
export default function ActivityPerformanceCharts({
  elevData, availableOverlays, activeOverlays, focusedOverlayKey, toggleOverlay,
  chartOverlays, hoverPoint, summaryStats, recording, canonicalSummary = false, elevationSuspect = false, powerPreview = false, sport, recordedRunCadenceUnit,
  onHoverIndex, chartHighlightRange, metrics, powerSource, hasElevation = true, range, onRangeChange,
  axisControls, rangeControls, rangeAnalysis, elapsedAxisSec, xAxis, embedded = false,
  analysisStyle = false, selectedElapsedRange, chartIdentity, hoverIndex, visualRange, onVisualRangeChange, visualSummaryStats, segments, rawElapsedAxis, sourceIndices, rawStreams, sensorSelectionContext,
}: ActivityPerformanceChartsProps) {
  const { t } = useTranslation("activity");
  const { units } = useLocale();
  const hasStreams = elevData.length > 0;
  const focusedOverlay = availableOverlays.find(cfg => cfg.key === focusedOverlayKey) ?? null;
  const separateStats = sport === "ride" && recording?.activity.source === "orider";
  const observed = useMemo(() => separateStats && rawStreams ? buildRecordedChartSummary(rawStreams, sensorSelectionContext) : null,
    [separateStats, rawStreams, sensorSelectionContext]);
  const wholeStats = separateStats ? observed?.stats : summaryStats;
  const chartPowerSource = separateStats ? observed?.powerSource : powerSource;
  const chartPowerLabel = chartPowerSource
    ? t(chartPowerSource === "watts_calc" || chartPowerSource === "virtualPowerOverride" ? "page.chartVirtualPower" : "page.chartMeasuredPower")
    : t("overlay.power");
  const overlayLabel = (cfg: OverlayConfig) => cfg.key === "power" ? chartPowerLabel : t(`overlay.${cfg.label}`);
  const storedStats = separateStats && recording && <ActivityStoredChartStats {...recording} speedInMiles={analysisStyle && units === "imperial"} />;
  const labeledOverlays = separateStats && !analysisStyle ? chartOverlays.map(overlay => overlay.key === "power"
    ? { ...overlay, label: `${chartPowerLabel} (${overlay.unit})` } : overlay) : chartOverlays;
  const title = !hasElevation ? t("page.detailedCharts") : availableOverlays.length > 0 ? t("page.elevTitleWithPerf") : t("page.elevProfile");
  const sourceChannels = useMemo(() => analysisStyle && rawStreams ? buildAlignedActivityChartChannels(rawStreams, sensorSelectionContext) : null, [analysisStyle, rawStreams, sensorSelectionContext]);
  const analysisData = useMemo(() => rawStreams && !hasImportedObservations(rawStreams) && sourceIndices?.length === elevData.length && rawStreams.altitude?.length === rawStreams.distance?.length
    ? elevData.map((point, index) => ({ ...point, elevation: rawStreams.altitude![sourceIndices[index]!] ?? NaN })) : elevData, [rawStreams, sourceIndices, elevData]);
  const analysisOverlays = useMemo(() => analysisStyle && rawStreams && sourceIndices ? chartOverlays.map(overlay => ({ ...overlay,
    data: overlay.data.map((value, index) => {
      const rawIndex = sourceIndices[index];
      if (rawIndex === undefined || rawIndex < 0) return null;
      const source = overlay.key === "speed" ? hasImportedObservations(rawStreams) ? undefined : rawStreams.velocity_smooth : overlay.key === "cadence" ? sourceChannels?.alignedCadence : undefined;
      return source && (source[rawIndex] == null || !Number.isFinite(source[rawIndex])) ? null : value;
    }),
  })) : chartOverlays, [analysisStyle, rawStreams, sourceIndices, chartOverlays, sourceChannels]);
  const observedStats = useMemo(() => analysisStyle ? activityVisualRangeStats(rawStreams, sensorSelectionContext, rawElapsedAxis, sourceIndices, visualRange, selectedElapsedRange) : null, [analysisStyle, rawStreams, sensorSelectionContext, rawElapsedAxis, sourceIndices, visualRange, selectedElapsedRange]);
  if (analysisStyle) {
    const stats = selectedElapsedRange ? observedStats : visualRange ? visualSummaryStats ?? observedStats : wholeStats;
    const useCanonicalLabels = !separateStats && canonicalSummary && !visualRange && !selectedElapsedRange;
    const showObservationLabels = separateStats && !selectedElapsedRange && !visualRange;
    const formatMetric = (cfg: OverlayConfig, value: number | null | undefined, summary = false) => {
      if (value == null || !Number.isFinite(value)) return "—";
      if (summary && sport === "run" && cfg.key === "speed") value = value > 0 ? 60 / value * (units === "imperial" ? 1.609344 : 1) : null;
      else if (summary && sport === "run" && cfg.key === "cadence" && recordedRunCadenceUnit != null) value = runningCadenceSpm(value, recordedRunCadenceUnit);
      else if (sport !== "run" && cfg.key === "speed" && units === "imperial") value /= 1.609344;
      return value == null || !Number.isFinite(value) ? "—" : cfg.formatValue?.(value) ?? (cfg.key === "speed" ? value.toFixed(1) : String(Math.round(value)));
    };
    const elevationValue = (value: number | undefined) => value == null || !Number.isFinite(value) ? "—" : String(Math.round(units === "imperial" ? value / 0.3048 : value));
    const distanceDelta = selectedElapsedRange ? observedStats?.distance ?? null : visualRange && elevData[visualRange[0]] && elevData[visualRange[1]]
      ? elevData[visualRange[1]]!.distance - elevData[visualRange[0]]!.distance : null;
    const timeWindow = selectedElapsedRange ?? (visualRange && rawElapsedAxis && sourceIndices ? elapsedRangeFromChartSelection(rawElapsedAxis, sourceIndices, visualRange) : null);
    const summaryParts = [distanceDelta !== null && Number.isFinite(distanceDelta) && distanceDelta >= 0 ? formatDistance(distanceDelta, units) : null,
      timeWindow ? formatElapsedBoundary(timeWindow.endOffsetSec - timeWindow.startOffsetSec) : null].filter(Boolean);
    return <div className="activity-analysis-charts">
      <ElevationChart data={analysisData} overlays={analysisOverlays} elapsedAxisSec={elapsedAxisSec} xAxis={xAxis} showElevation={hasElevation}
        onHoverIndex={onHoverIndex} highlightRange={chartHighlightRange} rangeMode={!!onRangeChange} range={range} onRangeChange={onRangeChange} analysisPresentation={{ elapsedViewport: selectedElapsedRange, axisControls, identity: chartIdentity, visualRange, onVisualRangeChange, hoverIndex, segments,
          elevationObservationTimeSec: isRawPartStreams(rawStreams) ? elapsedAxisSec : undefined,
          segmentsLabel: t("tab.segments"), segmentDetailsLabel: t("tab.segments"), canonicalRange: chartHighlightRange, selectionHint: t("analysisChart.selectHint"), selectionCaption: visualRange ? <div className="activity-analysis-selection"><Text variant="bodySmall">{t("analysisChart.selection")} · {summaryParts.join(" · ")}</Text></div> : null,
          controls: rangeControls ? <div className="activity-analysis-controls">{rangeControls}</div> : undefined,
          maximumLabel: t(useCanonicalLabels ? "analysisChart.canonicalMaximum" : showObservationLabels ? "analysisChart.observedMaximum" : "peakInspector.maximum"),
          averageLabel: useCanonicalLabels ? t("analysisChart.canonicalAverage") : showObservationLabels ? t("analysisChart.observedAverage") : visualRange ? t("peakInspector.average") : <InfoTip tone="inherit" title={t("peakInspector.average")} content={t(selectedElapsedRange ? "analysisChart.observedRangeStats" : "analysisChart.observedStats")} label={t("peakInspector.average")}>{t("peakInspector.average")}</InfoTip>,
          keyboardLabel: t("analysisChart.keyboardHelp"),
          elevation: { label: t("page.elevation"), note: elevationSuspect ? t("analysisChart.elevationSuspect") : undefined, maximum: elevationValue(stats?.maxElev), current: elevationValue(hoverIndex == null ? hoverPoint?.altitude : analysisData[hoverIndex]?.elevation), unit: units === "imperial" ? "ft" : "m", formatScale: elevationValue },
          lanes: Object.fromEntries(availableOverlays.map(cfg => [cfg.key, { label: overlayLabel(cfg),
            ...(powerPreview && cfg.key === "power" ? {
              maximumLabel: t("peakInspector.maximum"),
              averageLabel: t("peakInspector.average"),
            } : {}),
            maximum: formatMetric(cfg, stats?.overlays[cfg.key]?.max, true), average: formatMetric(cfg, stats?.overlays[cfg.key]?.avg, true),
            current: formatMetric(cfg, hoverIndex != null ? analysisOverlays.find(overlay => overlay.key === cfg.key)?.data[hoverIndex] : hoverPoint ? cfg.getValue(hoverPoint) : null), formatScale: value => formatMetric(cfg, value), unit: sport !== "run" && cfg.key === "speed" && units === "imperial" ? "mph" : cfg.unit }])) }} />
      {rangeAnalysis}
      <ActivityZoneTimeline metrics={metrics} />
      {storedStats}
    </div>;
  }
  const content = <>

          {/* Overlay toggle buttons */}
          {hasStreams && availableOverlays.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 mb-2">
              {hasElevation && <ChartLegend marker="dot" items={[{ color: "var(--chart-altitude)", label: t("page.elevation") }]} />}
              <ToggleControls variant="metric" aria-label={t("page.detailedCharts")}>
                {availableOverlays.map((cfg) => <ToggleButton
                  key={cfg.key}
                  selected={activeOverlays.has(cfg.key)}
                  showCheck
                  onClick={() => toggleOverlay(cfg.key)}
                  aria-label={`${overlayLabel(cfg)}${cfg.key === focusedOverlayKey ? `, ${t("page.chartCurrentScale", { metric: overlayLabel(cfg) })}` : ""}`}
                >{overlayLabel(cfg)}{cfg.formatValue && ` ${cfg.unit}`}</ToggleButton>)}
              </ToggleControls>
            </div>
          )}
          {focusedOverlay && <p className="sr-only" aria-live="polite">{t("page.chartCurrentScale", { metric: overlayLabel(focusedOverlay) })}</p>}
          {/* Hover data panel */}
          {hasStreams && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--fs-xs)] mb-2 min-h-[var(--space-5)]" style={{ color: 'var(--ink-2)' }}>
              {hoverPoint ? (
                <>
                  <span className="font-medium" style={{ color: 'var(--ink-0)' }}>{formatDistance(hoverPoint.distance, units)}</span>
                  <span style={{ color: 'var(--line)' }}>|</span>
                  {hasElevation && <span style={{ color: "var(--chart-altitude)" }}>{t("page.elevationLabel", { value: Math.round(hoverPoint.altitude) })}</span>}
                  {availableOverlays.flatMap((cfg) => {
                    if (!activeOverlays.has(cfg.key)) return [];
                    const val = cfg.getValue(hoverPoint);
                    if (val == null || !Number.isFinite(val) || val < 0) return [];
                    return [
                      <span key={`${cfg.key}-sep`} style={{ color: 'var(--line)' }}>|</span>,
                      <span key={cfg.key} style={{ color: cfg.dotColor }}>
                        {overlayLabel(cfg)} {cfg.formatValue?.(val) ?? (cfg.key === "speed" ? val.toFixed(1) : Math.round(val))} {cfg.unit}
                      </span>,
                    ];
                  })}
                </>
              ) : wholeStats ? (
                <>
                  {hasElevation && <span style={{ color: "var(--chart-altitude)" }}>{t("page.elevationRange", { min: Math.round(wholeStats.minElev), max: Math.round(wholeStats.maxElev) })}</span>}
                  {availableOverlays.flatMap((cfg) => {
                    const rawStat = wholeStats.overlays[cfg.key];
                    const stat = rawStat && sport === "run" && cfg.key === "speed" ? { ...rawStat, avg: rawStat.avg > 0 ? 60 / rawStat.avg * (units === "imperial" ? 1.609344 : 1) : 0 }
                      : rawStat && sport === "run" && cfg.key === "cadence" && recordedRunCadenceUnit != null ? { ...rawStat, avg: runningCadenceSpm(rawStat.avg, recordedRunCadenceUnit) ?? rawStat.avg } : rawStat;
                    if (!stat || !activeOverlays.has(cfg.key)) return [];
                    const observedLabels = separateStats && !(powerPreview && cfg.key === "power");
                    return [
                      !separateStats && <span key={`${cfg.key}-sep`} style={{ color: 'var(--line)' }}>|</span>,
                      <span key={cfg.key} style={{ color: cfg.dotColor }}>
                        {separateStats && `${overlayLabel(cfg)} · `}
                        {t(observedLabels ? "analysisChart.observedAverage" : "page.avgPrefix")} {Number.isFinite(stat.avg) ? cfg.formatValue?.(stat.avg) ?? (cfg.key === "speed" ? stat.avg.toFixed(1) : Math.round(stat.avg)) : "—"} {cfg.unit}
                        {separateStats && Number.isFinite(stat.max) && ` · ${t(observedLabels ? "analysisChart.observedMaximum" : "peakInspector.maximum")} ${cfg.key === "speed" ? stat.max.toFixed(1) : Math.round(stat.max)} ${cfg.unit}`}
                      </span>,
                    ];
                  })}
                </>
              ) : null}
            </div>
          )}

          {rangeControls}
          {hasElevation && elevationSuspect && <Text as="p" variant="caption" tone="secondary">{t("analysisChart.elevationSuspect")}</Text>}
          <ElevationChart
            elapsedAxisSec={elapsedAxisSec} xAxis={xAxis}
            data={elevData}
            height={chartOverlays.length > 0 ? 96 : !hasElevation ? 56 : 200}
            showElevation={hasElevation}
            rangeMode={!!onRangeChange} range={range} onRangeChange={onRangeChange}
            onHoverIndex={hasStreams ? onHoverIndex : undefined}
            overlays={labeledOverlays.length > 0 ? labeledOverlays : undefined}
            focusedOverlayKey={focusedOverlayKey}
            separateOverlayLanes={chartOverlays.length > 0}
            highlightRange={chartHighlightRange}
          />
          {rangeAnalysis}
          <ActivityZoneTimeline metrics={metrics} />
          {storedStats}
  </>;
  return embedded ? <Section title={title} headingLevel={3}>{content}</Section>
    : <Card><Text as="h2" variant="subtitle" weight={600} className="mb-3">{title}</Text>{content}</Card>;
}
