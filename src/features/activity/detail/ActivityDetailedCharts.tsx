import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ActivityAnalysisModel } from "../../../hooks/useActivityAnalysisModel";
import { getRuntimeConfig } from "../../../services/runtimeConfig";
import { useLocale } from "../../../contexts/LocaleContext";
import type { RidePeakEffort } from "@shared/types/activity-metrics";
import { resolvePeakEffortLocation } from "./activityPeakEfforts";
import { useActivityRangeSelection } from "../../../hooks/useActivityRangeSelection";
import ActivityRangeAnalysisPanel, { ActivityRangeControls } from "./ActivityRangeAnalysisPanel";
import { Button, Text } from "../../../theme/components";
import ActivityPerformanceCharts from "./ActivityPerformanceCharts";
import { ActivityAnalysisSignInCard, StreamUnavailableCard } from "./ActivityDetailStates";
import { buildChartOverlays, buildSampledData, buildSummaryStats, selectChartOverlay } from "./activityDetailDerived";
import { canonicalActivityChartMetrics, withCanonicalChartSummary, getPerformanceOverlays } from "./activityPerformancePresentation";
import { ActivityMediaPanel } from "./ActivityMediaPanel";
import { activityIndependentRoute } from "./activityIndependentRoute";
import { ActivityRouteReadiness } from "./ActivityAnalysisReadiness";

/** 원시 스트림은 사용자가 상세 차트를 열 때만 기존 로더에 요청한다. */
export default function ActivityDetailedCharts({ model, highlightedPeak = null, onClearHighlightedPeak, onSignIn, elevationSuspect = false, publicRouteParts }: {
  model: ActivityAnalysisModel;
  highlightedPeak?: RidePeakEffort | null;
  onClearHighlightedPeak?: () => void;
  onSignIn?: () => void;
  elevationSuspect?: boolean;
  publicRouteParts?: [number, number][][];
}) {
  const { t } = useTranslation("activity");
  const { units } = useLocale();
  const [openedActivityId, setOpenedActivityId] = useState<string | null>(null);
  const [activeOverlays, setActiveOverlays] = useState<Set<string> | null>(null);
  const [focusedOverlayKey, setFocusedOverlayKey] = useState<string | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const activity = model.activity;
  const activityId = activity?.id;
  const opened = !!activityId && (openedActivityId === activityId || highlightedPeak != null);
  const sampled = useMemo(() => buildSampledData(model.effectiveStreams, model.sensorSelectionContext),
    [model.effectiveStreams, model.sensorSelectionContext]);
  const sourceIndices = useMemo(() => sampled.map(point => point.sourceIndex ?? -1), [sampled]);
  const rangeSelection = useActivityRangeSelection(model, sampled);
  const peakAxis = model.serverMetrics.metrics?.peakEfforts?.indexAxis;
  const peakLocation = useMemo(() => resolvePeakEffortLocation(highlightedPeak, peakAxis, model.streams, sampled),
    [highlightedPeak, peakAxis, model.streams, sampled]);
  const peakChartRange = peakLocation?.chartRange;
  const locatedPeak = peakChartRange ? highlightedPeak : null;
  const [previousLocatedPeak, setPreviousLocatedPeak] = useState(locatedPeak);
  if (previousLocatedPeak !== locatedPeak) {
    setPreviousLocatedPeak(locatedPeak);
    if (locatedPeak && rangeSelection.enabled) rangeSelection.toggle();
  }
  const cadenceUnit = model.serverMetrics?.metrics?.cadenceUnit
    ?? (model.activity?.source === "strava" ? "strides_per_minute" : model.activity?.source === "orider" ? "spm" : null);
  const available = useMemo(() => getPerformanceOverlays(sampled, model.sport, units, cadenceUnit, t("analysis.run.cadenceUnit")),
    [sampled, model.sport, units, cadenceUnit, t]);
  const selected = activeOverlays ?? new Set(available.map(cfg => cfg.key));
  const canonicalMetrics = canonicalActivityChartMetrics(model.activity, model.serverMetrics.metrics, !!model.activePowerOverride);
  const altitude = model.effectiveStreams?.altitude;
  const hasElevation = Array.isArray(altitude) && altitude.some(value => value != null && Number.isFinite(value));
  const hasVisibleChart = opened && !model.streamsSignInRequired && sampled.length > 0;
  const overlays = buildChartOverlays(available, selected, sampled, label => label === "power" && model.streamSensorSummary?.powerSource
    ? t(model.streamSensorSummary?.powerSource === "watts_calc" || model.streamSensorSummary?.powerSource === "virtualPowerOverride"
      ? "page.chartVirtualPower" : "page.chartMeasuredPower") : t(`overlay.${label}`));
  if (!activity || (model.sport !== "run" && model.sport !== "ride")) return null;
  const showRoute = model.sport === "ride";
  const publicAccess = model.authorizedActivityAccess === true;
  const owner = model.isActivityOwner === true && !publicAccess;
  const routeStreams = owner ? model.streams : null;
  const hasTrack = (owner || publicAccess) && (publicRouteParts !== undefined ? publicRouteParts.length > 0
    : !!(activity.thumbnailTrack || routeStreams?.latlng?.length || activityIndependentRoute(routeStreams)));
  const hasAuthorizedMap = hasTrack || (owner || publicAccess) && publicRouteParts === undefined && !!activity.mapImageUrl;
  const ownerHighlight = rangeSelection.selection ? rangeSelection.routeRange ?? undefined : peakLocation?.routeRange;
  return (
    <section className="space-y-4" aria-label={t("page.detailedCharts")}>
      <Button variant="outline" aria-expanded={opened} onClick={() => {
        if (opened) {
          setOpenedActivityId(null);
          onClearHighlightedPeak?.();
          if (rangeSelection.enabled) rangeSelection.toggle();
        }
        else {
          setOpenedActivityId(activity.id);
          setActiveOverlays(null); setFocusedOverlayKey(null); setHoverIndex(null); rangeSelection.clear();
          if (!model.streamsSignInRequired && !model.streams && !model.loadingStreams) model.requestStreams();
        }
      }}>{t(opened ? "page.hideDetailedCharts" : "page.detailedCharts")}</Button>
      {showRoute && <ActivityRouteReadiness state={model.serverMetrics} owner={owner} hasRoute={hasTrack} />}
      {opened && showRoute && hasAuthorizedMap && <ActivityMediaPanel
        activity={activity} allowOwnerPreview={owner} publicRouteParts={publicRouteParts} streams={routeStreams}
        sport={model.sport} hasTrack={hasTrack} summary={activity.summary}
        markerPosition={owner && !rangeSelection.selection ? peakLocation?.markerPosition ?? null : null}
        selectedRunRange={owner ? ownerHighlight : undefined}
        hoveredSegment={null} photos={[]} uploadedPhotos={[]} flyToPosition={null} t={t}
      />}
      {elevationSuspect && (!hasVisibleChart || !hasElevation) && <Text as="p" variant="caption" tone="secondary">{t("analysisChart.elevationSuspect")}</Text>}
      {opened && model.streamsSignInRequired && <ActivityAnalysisSignInCard onSignIn={onSignIn} />}
      {opened && !model.streamsSignInRequired && (model.loadingStreams || model.showStreamSpinner) && <p role="status">{t("page.loadingGps")}</p>}
      {opened && !model.streamsSignInRequired && !model.loadingStreams && !model.showStreamSpinner && (model.streamsError || !sampled.length) && (
        <StreamUnavailableCard title={t("page.detailedCharts")} message={model.streamsError ?? t("page.chartsUnavailable")}
          retryLabel={t("page.retry")} onRetry={() => { void model.retryStreams(); }} />
      )}
      {hasVisibleChart && <ActivityPerformanceCharts elevationSuspect={elevationSuspect}
        rawStreams={model.effectiveStreams} sensorSelectionContext={model.sensorSelectionContext}
        selectedElapsedRange={rangeSelection.selection} rawElapsedAxis={rangeSelection.axis} sourceIndices={sourceIndices}
        elevData={sampled.map(point => ({ distance: point.distance, elevation: point.altitude }))}
        availableOverlays={available} activeOverlays={selected} focusedOverlayKey={focusedOverlayKey}
        toggleOverlay={key => {
          const next = selectChartOverlay(selected, key);
          setActiveOverlays(next.activeOverlays); setFocusedOverlayKey(next.focusedOverlayKey);
        }}
        chartOverlays={overlays} hoverPoint={hoverIndex == null ? null : sampled[hoverIndex] ?? null}
        canonicalSummary={canonicalMetrics != null}
        recording={{ activity, state: model.serverMetrics }} powerPreview={model.activePowerOverride != null}
        summaryStats={withCanonicalChartSummary(buildSummaryStats(model.effectiveStreams, model.streamSensorSummary), canonicalMetrics)}
        sport={model.sport} recordedRunCadenceUnit={cadenceUnit} hasElevation={hasElevation}
        chartHighlightRange={rangeSelection.selection ? rangeSelection.chartRange : peakChartRange}
        onHoverIndex={setHoverIndex} metrics={model.serverMetrics?.metrics} powerSource={model.streamSensorSummary?.powerSource}
        elapsedAxisSec={rangeSelection.sampledAxis ?? undefined} xAxis={rangeSelection.xAxis}
        rangeControls={<ActivityRangeControls selection={rangeSelection} showToggle part="toolbar" />}
        rangeAnalysis={<><ActivityRangeControls selection={rangeSelection} part="details" /><ActivityRangeAnalysisPanel callableEnabled={getRuntimeConfig().activityAnalysisExpansionEnabled === true} activityId={rangeSelection.analysisActivityId ?? activity.id} sport={model.sport} selection={rangeSelection} previewActive={model.activePowerOverride != null} /></>}
        range={rangeSelection.selection ? rangeSelection.chartRange : [0, sampled.length - 1]}
        onRangeChange={rangeSelection.enabled && rangeSelection.sampledAxis ? rangeSelection.selectChart : undefined}
      />}
    </section>
  );
}
