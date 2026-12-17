import { readSavedActivityAnalysisSummary, withCorrectedCyclingAverages } from "../../services/savedActivityMetrics";
import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { ActivityPublicAccess } from "../../features/activity/detail/ActivityPublicAccess";
import type { PublicActivityModelInput } from "../../hooks/useActivityAnalysisModel";

import { ActivityGrowthPanel } from "../../features/activity/detail/ActivityGrowthPanel";
import { buildSampledData } from "../../features/activity/detail/activityDetailDerived";
import ActivityDetailedCharts from "../../features/activity/detail/ActivityDetailedCharts";
import { ActivityPersonalBenchmark } from "../../features/activity/detail/ActivityPersonalBenchmark";
import ActivityPeakEffortInspector from "../../features/activity/detail/ActivityPeakEffortInspector";
import { visiblePeakEfforts, resolvePeakEffortLocation, twentyMinuteEffort } from "../../features/activity/detail/activityPeakEfforts";
import type { RidePeakEffort } from "@shared/types/activity-metrics";
import { useTranslation } from "react-i18next";
import Avatar from "../../components/Avatar";
import { useActivityUnitFormatters, useFormatFullDate } from "../../features/activity/detail/activityDisplay";
import { getSportLabelKey } from "../../utils/sportType";
import { useAuth } from "../../contexts/AuthContext";
import AnalysisTab from "../../components/AnalysisTab";
import ActivityAnalysisBody from "../../features/activity/detail/ActivityAnalysisBody";
import { ActivityAnalysisSummary } from "../../features/activity/detail/ActivityAnalysisSummary";
import { analysisReadiness } from "../../features/activity/detail/ActivityAnalysisReadiness";
import { useLocale } from "../../contexts/LocaleContext";
import { isImplausibleAvgSpeed } from "../../utils/activitySanity";
import "../../pages/activity/activity-detail-page.css";
import ActivityOverviewEvidence from "../../features/activity/detail/ActivityOverviewEvidence";
import { ActivityReanalysisControl } from "../../features/activity/detail/ActivityReanalysisControl";
import AiRideAnalysisCard from "../../components/activity/AiRideAnalysisCard";
import { useSavedActivityAnalysisSelection } from "../../hooks/useSavedActivityAnalysisSelection";
import { useActivityAnalysisModel } from "../../hooks/useActivityAnalysisModel";
import { Button, Stack } from "../../theme";
import { ACTIVITY_ANALYSIS_CONTENT_DEADLINE_MS, useEmbeddedContent } from "../surfaceLoading";
import { Resolvable } from "../../components/redesign/states/Resolvable";

export interface ActivityAnalysisSurfaceProps {
  activityId: string;
  retryKey: number;
  onReady: () => void;
  section?: string | null;
  onFirstContent?: (elapsedMs: number) => void;
  onError: (code: "activity_load_failed" | "activity_not_found" | "streams_load_failed") => void;
}

const analysisNavigation = [
  { id: "K22-9", slot: 5, label: "detail.analysisTopics.training" },
  { id: "K22-3", slot: 2, label: "detail.analysisTopics.intensity" },
  { id: "K22-2", slot: 1, label: "detail.analysisTopics.records", runLabel: "runEfforts.curveTitle" },
  { id: "K22-4", slot: 3, label: "analysis.section.lapAnalysis" },
  { id: "K22-5", slot: 4, label: "ai.header", runLabel: "ai.headerRun" },
];

type SurfaceErrorCode = Parameters<ActivityAnalysisSurfaceProps["onError"]>[0];

function revealSection(target: Element | null | undefined) {
  if (!target) return;
  if (target instanceof HTMLDetailsElement) target.open = true;
  const disclosure = target.querySelector("details");
  if (disclosure) disclosure.open = true;
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  target.scrollIntoView({ block: "start" });
}

/** 표면을 긴급히 닫을 때는 이 함수 한 곳에서 surface.error를 보내고 내용을 반환하지 않는다.
 * 새 원격 플래그나 계산 요청 없이 웹 핫픽스로 내리고, 정상 구현을 복원하면 host.retry로 다시 열린다. */
export default function ActivityAnalysisSurface(props: ActivityAnalysisSurfaceProps) {
  const { user } = useAuth();
  return <ActivityAnalysisEntry key={`${user?.uid ?? "guest"}:${props.activityId}`} {...props} />;
}

function ignoreAccessReady() {}
function ActivityAnalysisEntry(props: ActivityAnalysisSurfaceProps) {
  const [publicMode, setPublicMode] = useState(false);
  const requirePublic = useCallback(() => setPublicMode(true), []);
  if (publicMode) return <ActivityPublicAccess embedded activityId={props.activityId} retryKey={props.retryKey}
    onReady={ignoreAccessReady} onError={props.onError}>
    {({ model, routeParts }) => <ActivityAnalysisContent {...props} publicInput={model} publicRouteParts={routeParts} />}
  </ActivityPublicAccess>;
  return <ActivityAnalysisContent {...props} onPublicAccessRequired={requirePublic} />;
}

function ActivityAnalysisContent({
  activityId, retryKey, onReady, onError, section, onFirstContent, publicInput, publicRouteParts, onPublicAccessRequired,
}: ActivityAnalysisSurfaceProps & { publicInput?: PublicActivityModelInput; publicRouteParts?: [number, number][][]; onPublicAccessRequired?: () => void }) {
  const [peakSelection, setPeakSelection] = useState<{ activityId: string; peak: RidePeakEffort | null }>({ activityId, peak: null });
  const { selected: savedAnalysis, select: selectSavedAnalysis } = useSavedActivityAnalysisSelection(activityId);
  const model = useActivityAnalysisModel(activityId, publicInput, savedAnalysis, { ownerProbeOnly: true });
  const showingSaved = !!savedAnalysis;
  const requiresPublic = !publicInput && !model.loadingActivity && !model.activityProcessing
    && (!model.activityLoadError && (!model.activity || model.isActivityOwner === false)
      || typeof model.activityLoadError === "object" && model.activityLoadError !== null
      && "code" in model.activityLoadError && model.activityLoadError.code === "permission-denied");
  useEffect(() => { if (requiresPublic) onPublicAccessRequired?.(); }, [requiresPublic, onPublicAccessRequired]);
  const hasStoredAnalysis = !!model.serverMetrics?.metrics && !!model.analysisTabProps;
  const { user } = useAuth();
  const { t: tCommon } = useTranslation("common");
  const { t } = useTranslation("activity");
  const correctedAverages = model.sport === "ride"
    ? readSavedActivityAnalysisSummary(model.serverMetrics?.metrics)?.correctedAverages : undefined;
  const powerPreview = model.activePowerOverride != null;
  const serverMetrics = useMemo(() => withCorrectedCyclingAverages(model.serverMetrics, correctedAverages, powerPreview),
    [model.serverMetrics, correctedAverages, powerPreview]);
  const formatFullDate = useFormatFullDate();
  const { units } = useLocale();
  const { distVal, distUnit, speedVal, speedUnit } = useActivityUnitFormatters(units);
  useEffect(() => { setPeakSelection({ activityId, peak: null }); }, [activityId, user?.uid, model.isActivityOwner, model.serverMetrics?.metrics?.computedAt, model.activePowerOverride]);
  const selectedPeak = !showingSaved && peakSelection.activityId === activityId
    && visiblePeakEfforts(model.serverMetrics?.metrics ?? null, model.activePowerOverride != null || model.analysisTabProps?.suppressServerPowerMetrics === true)
      .some(peak => peak.durationSec === peakSelection.peak?.durationSec && peak.startOffsetSec === peakSelection.peak?.startOffsetSec && peak.avgPowerW === peakSelection.peak?.avgPowerW)
    ? peakSelection.peak : null;
  const peakLocation = useMemo(() => selectedPeak ? resolvePeakEffortLocation(selectedPeak, model.serverMetrics?.metrics?.peakEfforts?.indexAxis, model.streams,
    buildSampledData(model.effectiveStreams, model.sensorSelectionContext)) : null,
  [selectedPeak, model.serverMetrics, model.streams, model.effectiveStreams, model.sensorSelectionContext]);
  const lastRetryKey = useRef(retryKey);
  const readyKey = useRef<number | null>(null);
  const errorKey = useRef<string | null>(null);

  // A new activity entry needs its own host terminal notification, including revisits.
  useEffect(() => {
    readyKey.current = null;
    errorKey.current = null;
  }, [activityId]);

  useEffect(() => {
    if (lastRetryKey.current === retryKey) return;
    lastRetryKey.current = retryKey;
    readyKey.current = null;
    errorKey.current = null;
    if (model.activity) {
      model.overview.retry();
      void model.retryStreams();
    } else {
      model.retryActivity();
    }
  }, [model.activity, model.overview.retry, model.retryActivity, model.retryStreams, retryKey]);

  const activitySettled = !model.loadingActivity && !model.activityProcessing;
  const analysisSettled = !model.loadingStreams && !model.showStreamSpinner && !model.overview.loading
    && model.serverMetrics?.status !== "loading";
  const showingAnalysis = hasStoredAnalysis || model.overview.response?.status === "available"
    || Boolean(model.analysisTabProps && (model.sport === "run" || !model.loadingStreams && !model.showStreamSpinner));
  const missingActivity = activitySettled && !model.activity && !model.activityLoadError;
  const streamsFailed = !showingAnalysis && analysisSettled && (model.streamsError || model.overview.error);
  const embedded = useEmbeddedContent("activity_analysis", {
    attempt: retryKey,
    loading: requiresPublic || !activitySettled || Boolean(model.activity && model.activity.id !== activityId)
      || Boolean(model.activity && !showingAnalysis && !analysisSettled),
    error: model.activityLoadError || (streamsFailed ? model.overview.failure ?? model.streamsError ?? model.overview.error : null),
    reason: missingActivity ? "not_found" : undefined,
    code: model.activityLoadError ? "activity_load_failed" : missingActivity ? "activity_not_found" : "streams_load_failed",
  });

  useEffect(() => {
    if (requiresPublic || embedded) return;
    let code: SurfaceErrorCode;
    if (model.activityLoadError) code = "activity_load_failed";
    else if (!model.loadingActivity && !model.activity && !model.activityProcessing) code = "activity_not_found";
    else if (!hasStoredAnalysis && !model.loadingStreams && model.streamsError
      && !model.overview.loading && model.overview.response?.status !== "available") code = "streams_load_failed";
    else return;

    const key = `${retryKey}:${code}`;
    if (errorKey.current === key) return;
    errorKey.current = key;
    onError(code);
  }, [
    requiresPublic,
    activityId,
    embedded,
    model.activity,
    model.activityLoadError,
    hasStoredAnalysis,
    model.activityProcessing,
    model.loadingActivity,
    model.loadingStreams,
    model.streamsError,
    model.overview.loading,
    model.overview.response,
    onError,
    retryKey,
  ]);

  useEffect(() => {
    if (
      requiresPublic || readyKey.current === retryKey
      || model.loadingActivity
      || model.activityLoadError || !model.activity || model.activity.id !== activityId
      || model.activityProcessing

    ) return;
    readyKey.current = retryKey;
    onReady();
  }, [
    requiresPublic, activityId, model.activity, model.activityLoadError,
    model.activityProcessing,
    hasStoredAnalysis,
    model.analysisTabProps,
    model.loadingActivity,
    model.loadingStreams,
    model.overview.response,
    model.showStreamSpinner,
    onReady,
    retryKey,
  ]);

  const errorCallback = useRef(onError); errorCallback.current = onError;
  const [timeoutAttempt, setTimeoutAttempt] = useState<string | null>(null);
  const attemptKey = `${activityId}:${retryKey}`;
  const content = useRef<HTMLElement>(null);
  const attempt = useRef({ activityId, retryKey, startedAt: performance.now(), first: false, scrolled: false, touched: false });
  if (attempt.current.activityId !== activityId || attempt.current.retryKey !== retryKey) {
    attempt.current = { activityId, retryKey, startedAt: performance.now(), first: false, scrolled: false, touched: false };
  }
  const hasContent = !requiresPublic && !!model.activity && model.activity.id === activityId && !model.loadingActivity
    && !model.activityProcessing && (hasStoredAnalysis || !!model.streams || model.overview.response?.status === "available");
  const awaitingContent = model.loadingActivity || model.activityProcessing || model.loadingStreams
    || model.showStreamSpinner || model.overview.loading || model.serverMetrics?.status === "loading";
  // 늦은 응답이 도착하면(공통 로더가 오류·재시도를 지운다) 타임아웃을 풀어 내용이나 화면 내 재시도를 다시 보여 준다.
  if (timeoutAttempt !== null && timeoutAttempt === attemptKey && (hasContent || !awaitingContent)) setTimeoutAttempt(null);
  const contentTimedOut = timeoutAttempt === attemptKey && !hasContent && awaitingContent;
  useEffect(() => {
    if (requiresPublic || hasContent || contentTimedOut || !awaitingContent) return;
    const timer = window.setTimeout(() => {
      if (errorKey.current?.startsWith(`${retryKey}:`)) return;
      errorKey.current = `${retryKey}:content_timeout`;
      setTimeoutAttempt(attemptKey);
      errorCallback.current("streams_load_failed");
    }, ACTIVITY_ANALYSIS_CONTENT_DEADLINE_MS);
    return () => window.clearTimeout(timer);
  }, [activityId, retryKey, attemptKey, requiresPublic, hasContent, contentTimedOut, awaitingContent]);
  useEffect(() => {
    const root = window;
    const current = attempt.current;
    const touch = () => { current.touched = true; };
    root.addEventListener("touchstart", touch, { passive: true });
    root.addEventListener("wheel", touch, { passive: true });
    root.addEventListener("pointerdown", touch, { passive: true });
    root.addEventListener("keydown", touch);
    return () => {
      root.removeEventListener("touchstart", touch); root.removeEventListener("wheel", touch);
      root.removeEventListener("pointerdown", touch); root.removeEventListener("keydown", touch);
    };
  }, [activityId, retryKey, requiresPublic, model.loadingActivity, model.activityProcessing]);
  const scrollToSection = useCallback(() => {
    const current = attempt.current;
    if (!current.first || contentTimedOut || current.scrolled || current.touched) return;
    if (section !== "power" && section !== "zones" && section !== "splits") return;
    const target = content.current?.querySelector(`[data-analysis-section="${section}"]`);
    if (target && (target.childElementCount > 0 || target.textContent?.trim())) {
      current.scrolled = true; revealSection(target);
    }
  }, [contentTimedOut, section]);
  useEffect(() => {
    if (!hasContent || contentTimedOut) return;
    const current = attempt.current;
    const frame = requestAnimationFrame(() => {
      if (attempt.current !== current) return;
      if (!current.first) { current.first = true; onFirstContent?.(Math.round(performance.now() - current.startedAt)); }
      scrollToSection();
    });
    return () => cancelAnimationFrame(frame);
  }, [activityId, retryKey, hasContent, contentTimedOut, scrollToSection, onFirstContent, model.analysisTabProps, model.serverMetrics]);

  const [navigation, setNavigation] = useState<string[]>([]);
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const refresh = () => {
      const ids = analysisNavigation.map(({ id }) => id).filter(id => {
        const target = root.querySelector(`[data-testid="${id}"]`);
        return target && (target.childElementCount > 0 || target.textContent?.trim());
      });
      setNavigation(previous => previous.join() === ids.join() ? previous : ids);
      scrollToSection();
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [activityId, retryKey, requiresPublic, model.loadingActivity, model.activityProcessing, contentTimedOut, scrollToSection]);

  if (requiresPublic || contentTimedOut) return null;
  if (model.loadingActivity || model.activityProcessing) {
    return (
      <div className="orider-embedded-status" role="status" aria-label={tCommon("surfaceStatus.loadingAnalysis")}>
        <div className="orider-embedded-status__pulse" />
      </div>
    );
  }

  if (model.activityLoadError || !model.activity) return null;

  const ride = model.sport === "ride";
  const presentation = ride && !showingSaved && model.overview.enabled && !model.overview.loading
    && model.overview.response?.status === "available" ? model.overview.response.presentation : undefined;
  const analysisReady = model.analysisTabProps && (model.sport === "run" || hasStoredAnalysis || (!model.loadingStreams && !model.showStreamSpinner));
  const loadStatus = analysisReadiness(powerPreview ? undefined : serverMetrics, "load");
  const metrics = serverMetrics?.metrics;
  const currentInputs = metrics?.inputPending !== true && metrics?.inputCoverage !== "pending";
  const storedMetrics = currentInputs ? metrics : null;
  const sensorStats = {
    averagePower: model.analysisTabProps?.suppressServerPowerMetrics ? null : storedMetrics?.avgPower ?? null,
    averageCadence: model.analysisTabProps?.suppressServerCadenceMetrics ? null : storedMetrics?.avgCadence ?? null,
    averageHeartRate: model.analysisTabProps?.suppressServerHeartRateMetrics ? null : storedMetrics?.avgHr ?? null,
    maxHeartRate: model.analysisTabProps?.suppressServerHeartRateMetrics ? null : storedMetrics?.maxHr ?? null,
  };
  const storedSpeed = metrics?.avgSpeedKph;
  const benchmark = !showingSaved && (!ride || model.isActivityOwner) && <ActivityPersonalBenchmark activityId={activityId} ownerUid={model.isActivityOwner ? user?.uid : null}
        sport={ride ? "bike" : model.sport} embedded={ride}
        metrics={model.activePowerOverride || model.analysisTabProps?.suppressServerPowerMetrics ? null : model.serverMetrics?.metrics ?? null} />;
  const invalidatedPower = model.activePowerOverride != null || model.analysisTabProps?.suppressServerPowerMetrics === true;
  const peakInspector = (visiblePeakEfforts(metrics ?? null, invalidatedPower).length > 0 || twentyMinuteEffort(metrics ?? null, invalidatedPower)) && <ActivityPeakEffortInspector chartOnly activityId={activityId} metrics={model.serverMetrics?.metrics ?? null}
        invalidated={invalidatedPower}
        suppressHeartRate={model.analysisTabProps?.suppressServerHeartRateMetrics} suppressCadence={model.analysisTabProps?.suppressServerCadenceMetrics}
        locationUnavailable={!!model.streams && selectedPeak != null && !peakLocation}
        locating={model.loadingStreams && peakSelection.activityId === activityId && peakSelection.peak != null}
        onLocate={showingSaved ? undefined : peak => {
          setPeakSelection({ activityId, peak });
          if (peak && !model.streams && !model.loadingStreams) model.requestStreams();
          if (peak && ride) requestAnimationFrame(() => content.current?.querySelector('[data-testid="K22-8"]')?.scrollIntoView?.({ block: "start" }));
        }} />;
  const charts = !showingSaved && (model.sport === "run" || model.sport === "ride") && <ActivityDetailedCharts key={activityId}
    model={serverMetrics === model.serverMetrics ? model : { ...model, serverMetrics }} publicRouteParts={publicRouteParts}
    elevationSuspect={presentation?.routeLoad?.elevationSuspect} highlightedPeak={selectedPeak} onClearHighlightedPeak={() => setPeakSelection({ activityId, peak: null })} />;
  const ai = model.activity?.id === activityId && (model.sport === "ride" || model.sport === "run") && <div data-testid="K22-5"><AiRideAnalysisCard
        activityId={activityId} enabled sport={model.sport} isActivityOwner={model.isActivityOwner}
        summaryPreview={model.activity?.aiSummaryPreview} summaryPreviewEn={model.activity?.aiSummaryPreview_en} /></div>;

  return (
    <main ref={content} className="orider-embedded-surface space-y-4" data-testid="embedded-activity-analysis">
      {!model.isActivityOwner && model.activity && (
        <header className="orider-embedded-author" data-testid="embedded-activity-author">
          <Avatar name={model.activity.nickname} imageUrl={model.activity.profileImage} size="md" />
          <div className="orider-embedded-author__text">
            <div className="orider-embedded-author__name">{model.activity.nickname || tCommon("label.rider")}</div>
            <div className="orider-embedded-author__title">{model.activity.description || tCommon(getSportLabelKey(model.activity.type))}</div>
            <div className="orider-embedded-author__date">{formatFullDate(model.activity.startTime)}</div>
          </div>
        </header>
      )}
      {model.activity?.id === activityId && <ActivityReanalysisControl canReanalyze={model.isActivityOwner} onAccessRevoked={model.retryActivity} compact calculatedAt={metrics?.computedAt} activityId={activityId} selectedRevision={savedAnalysis?.revisionId} onSelect={selectSavedAnalysis} />}
      {navigation.length > 0 && <nav data-testid="K22-1" className="overflow-x-auto" aria-label={t("analysisReading.navigation")}><Stack direction="row" className="w-max" gap="var(--space-2)">
        {analysisNavigation.filter(({ id }) => navigation.includes(id)).map(({ id, slot, label, runLabel }) => <Button key={id} size="sm" touchHeight variant="ghost" data-testid={`K22-1-${slot}`}
          onClick={() => revealSection(content.current?.querySelector(`[data-testid="${id}"]`))}>
          {t(model.sport === "run" && runLabel ? runLabel : label).replace(/^🤖\s*/u, "")}
        </Button>)}
      </Stack></nav>}
      {ride ? <ActivityAnalysisSummary presentation={presentation} isOwner={model.isActivityOwner}
        serverMetrics={powerPreview ? undefined : serverMetrics}
        averageHeartRate={sensorStats.averageHeartRate} averageCadence={sensorStats.averageCadence}
        averageSpeed={storedSpeed != null && Number.isFinite(storedSpeed) && !isImplausibleAvgSpeed(storedSpeed, "bike") ? speedVal(storedSpeed) : undefined}
        speedUnit={speedUnit} distance={presentation?.session.distanceKm != null ? distVal(presentation.session.distanceKm * 1000) : undefined}
        distanceUnit={distUnit} workKj={invalidatedPower ? null : metrics?.workKj} />
        : !showingSaved && <ActivityOverviewEvidence isOwner={model.isActivityOwner} overview={model.overview} preview={powerPreview} />}
      {ride && ai}
      {ride ? charts && <div data-testid="K22-8">{charts}</div> : charts}
      {ride && (analysisReady || presentation || loadStatus.pending || loadStatus.recalculating) ? <ActivityAnalysisBody
        overview={model.overview} analysisProps={model.analysisTabProps} serverMetrics={serverMetrics} isOwner={model.isActivityOwner}
        intensityRoute={model.activity ? { id: activityId, userId: model.activity.userId, thumbnailTrack: model.activity.thumbnailTrack, parts: publicRouteParts } : undefined}
        summaryOutside={!!presentation} showAveragePower preview={model.activePowerOverride != null} ftpW={metrics?.contextSnapshot?.ftp ?? null}
        totalCalories={metrics?.caloriesKcal ?? null} storedLoad={invalidatedPower ? null : metrics?.tss ?? null}
        sharedStats={sensorStats} timeline={null} provenance={null} benchmark={benchmark} peakInspector={peakInspector} sensorFallback={null} />
        : analysisReady && model.analysisTabProps ? <>{benchmark}{peakInspector}<AnalysisTab {...model.analysisTabProps} embeddedSections /></>
          : model.loadingStreams || model.showStreamSpinner ? <div className="orider-embedded-status" role="status">{tCommon("surfaceStatus.loadingAnalysis")}</div>
          : model.overview.loading ? <div className="orider-embedded-status" role="status">{tCommon("embeddedStatus.loading")}</div>
            : model.overview.response?.status === "available" ? null
              : <div className="orider-embedded-status" role="alert">
                {/* 개요 조회 오류만 연결 실패다. 그 외에는 보여 줄 분석 데이터가 없는 것 — 문구를 누르면 다시 읽는다. */}
                <Resolvable resolve={model.overview.error || !model.streams ? { onClick: () => {
                  if (model.overview.error) model.overview.retry();
                  if (!model.streams) {
                    if (model.streamsError) void model.retryStreams();
                    else model.requestStreams();
                  }
                } } : undefined}>{tCommon(model.overview.error ? "embeddedStatus.unavailable" : "embeddedStatus.analysisMissing")}</Resolvable>
              </div>}
      {!showingSaved && model.activity?.summary && <ActivityGrowthPanel activity={model.activity}
        metrics={model.serverMetrics?.metrics ?? null} isOwner={model.isActivityOwner}
        onComparisonReady={() => performance.mark("activity_analysis_growth_ready")} />}
      {!ride && ai}
    </main>
  );
}
