import { useEffect, useRef, useState, useMemo } from "react";

import { ActivityGrowthPanel } from "../../features/activity/detail/ActivityGrowthPanel";
import { buildSampledData } from "../../features/activity/detail/activityDetailDerived";
import ActivityDetailedCharts from "../../features/activity/detail/ActivityDetailedCharts";
import { ActivityPersonalBenchmark } from "../../features/activity/detail/ActivityPersonalBenchmark";
import ActivityPeakEffortInspector from "../../features/activity/detail/ActivityPeakEffortInspector";
import { visiblePeakEfforts, resolvePeakEffortLocation } from "../../features/activity/detail/activityPeakEfforts";
import type { RidePeakEffort } from "@shared/types/activity-metrics";
import { useTranslation } from "react-i18next";
import Avatar from "../../components/Avatar";
import { useFormatFullDate } from "../../features/activity/detail/activityDisplay";
import { getSportLabelKey } from "../../utils/sportType";
import { useAuth } from "../../contexts/AuthContext";
import AnalysisTab from "../../components/AnalysisTab";
import ActivityOverviewEvidence from "../../features/activity/detail/ActivityOverviewEvidence";
import { ActivityReanalysisControl } from "../../features/activity/detail/ActivityReanalysisControl";
import AiRideAnalysisCard from "../../components/activity/AiRideAnalysisCard";
import { useSavedActivityAnalysisSelection } from "../../hooks/useSavedActivityAnalysisSelection";
import { useActivityAnalysisModel } from "../../hooks/useActivityAnalysisModel";
import { useEmbeddedContent } from "../surfaceLoading";
import { Resolvable } from "../../components/redesign/states/Resolvable";

export interface ActivityAnalysisSurfaceProps {
  activityId: string;
  retryKey: number;
  onReady: () => void;
  onError: (code: "activity_load_failed" | "activity_not_found" | "streams_load_failed") => void;
}

type SurfaceErrorCode = Parameters<ActivityAnalysisSurfaceProps["onError"]>[0];

export default function ActivityAnalysisSurface({
  activityId,
  retryKey,
  onReady,
  onError,
}: ActivityAnalysisSurfaceProps) {
  const [peakSelection, setPeakSelection] = useState<{ activityId: string; peak: RidePeakEffort | null }>({ activityId, peak: null });
  const { selected: savedAnalysis, select: selectSavedAnalysis } = useSavedActivityAnalysisSelection(activityId);
  const model = useActivityAnalysisModel(activityId, undefined, savedAnalysis);
  const showingSaved = !!savedAnalysis;
  const hasStoredAnalysis = !!model.serverMetrics?.metrics && !!model.analysisTabProps;
  const { user } = useAuth();
  const { t: tCommon } = useTranslation("common");
  const formatFullDate = useFormatFullDate();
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
    loading: !activitySettled || Boolean(model.activity && model.activity.id !== activityId)
      || Boolean(model.activity && !showingAnalysis && !analysisSettled),
    error: model.activityLoadError || (streamsFailed ? model.overview.failure ?? model.streamsError ?? model.overview.error : null),
    reason: missingActivity ? "not_found" : undefined,
    code: model.activityLoadError ? "activity_load_failed" : missingActivity ? "activity_not_found" : "streams_load_failed",
  });

  useEffect(() => {
    if (embedded) return;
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
      readyKey.current === retryKey
      || model.loadingActivity
      || model.activityLoadError || !model.activity || model.activity.id !== activityId
      || model.activityProcessing
      || (!hasStoredAnalysis && (model.loadingStreams || model.showStreamSpinner || !model.analysisTabProps)
        && model.overview.response?.status !== "available"
        && !(embedded && analysisSettled && !streamsFailed))
    ) return;
    readyKey.current = retryKey;
    onReady();
  }, [
    activityId, analysisSettled, embedded, streamsFailed, model.activity, model.activityLoadError,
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

  if (model.loadingActivity || model.activityProcessing) {
    return (
      <div className="orider-embedded-status" role="status" aria-label={tCommon("surfaceStatus.loadingAnalysis")}>
        <div className="orider-embedded-status__pulse" />
      </div>
    );
  }

  if (model.activityLoadError || !model.activity) return null;

  return (
    <main className="orider-embedded-surface" data-testid="embedded-activity-analysis">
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
      {model.activity?.id === activityId && <ActivityReanalysisControl canReanalyze={model.isActivityOwner} onAccessRevoked={model.retryActivity} activityId={activityId} selectedRevision={savedAnalysis?.revisionId} onSelect={selectSavedAnalysis} />}
      {!showingSaved && <ActivityOverviewEvidence isOwner={model.isActivityOwner} overview={model.overview} preview={model.activePowerOverride != null} />}
      {!showingSaved && model.activity?.summary && <ActivityGrowthPanel activity={model.activity}
        metrics={model.serverMetrics?.metrics ?? null} isOwner={model.isActivityOwner} />}
      {!showingSaved && <ActivityPersonalBenchmark activityId={activityId} ownerUid={model.isActivityOwner ? user?.uid : null}
        sport={model.sport === "ride" ? "bike" : model.sport}
        metrics={model.activePowerOverride || model.analysisTabProps?.suppressServerPowerMetrics ? null : model.serverMetrics?.metrics ?? null} />}
      <ActivityPeakEffortInspector chartOnly activityId={activityId} metrics={model.serverMetrics?.metrics ?? null}
        invalidated={model.activePowerOverride != null || model.analysisTabProps?.suppressServerPowerMetrics === true}
        suppressHeartRate={model.analysisTabProps?.suppressServerHeartRateMetrics} suppressCadence={model.analysisTabProps?.suppressServerCadenceMetrics}
        locationUnavailable={!!model.streams && selectedPeak != null && !peakLocation}
        locating={model.loadingStreams && peakSelection.activityId === activityId && peakSelection.peak != null}
        onLocate={showingSaved ? undefined : peak => {
          setPeakSelection({ activityId, peak });
          if (peak && !model.streams && !model.loadingStreams) model.requestStreams();
        }} />
      {!showingSaved && (model.sport === "run" || model.sport === "ride") && <ActivityDetailedCharts key={activityId} model={model} highlightedPeak={selectedPeak} onClearHighlightedPeak={() => setPeakSelection({ activityId, peak: null })} />}
      {model.analysisTabProps && (model.sport === "run" || hasStoredAnalysis || (!model.loadingStreams && !model.showStreamSpinner)) ? <AnalysisTab {...model.analysisTabProps} />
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
      {model.activity?.id === activityId && (model.sport === "ride" || model.sport === "run") && <AiRideAnalysisCard
        activityId={activityId} enabled sport={model.sport} isActivityOwner={model.isActivityOwner}
        summaryPreview={model.activity?.aiSummaryPreview} summaryPreviewEn={model.activity?.aiSummaryPreview_en} />}

    </main>
  );
}
