import { activityVisibilityKeys, isActivityVisibility } from "../utils/activityVisibility";
import ActivityVisibilityBadge from "../components/activity/ActivityVisibilityBadge";
import { capDecimals } from "../utils/numberDisplay";
import { resolveProfilePhotoUrl } from "@shared/profileAvatar";
import { useActivityPhotoLocation } from "../hooks/useActivityPhotoLocation";
import { usePageDataTiming } from "../hooks/usePageDataTiming";
import { OwnerDetailReadFallback } from "../features/activity/detail/OwnerDetailReadFallback";
import { useSavedActivityAnalysisSelection } from "../hooks/useSavedActivityAnalysisSelection";
import { useSignInResolve } from "../hooks/useSignInResolve";
import { ActivityReanalysisControl } from "../features/activity/detail/ActivityReanalysisControl";
import type { JourneyOutcome } from "../services/journeyMeasurement";
import { useJourneyReadiness, ownerAnalysisOutcome } from "../hooks/useJourneyReadiness";
import { activityIndependentRoute } from "../features/activity/detail/activityIndependentRoute";
import { createPublicActivityClient, type PublicActivityDetail } from "../services/publicActivityDetail";
import type { PublicActivityReceipt } from "../services/publicActivityDetailCache";
import ActivityDetailLoading from "../features/activity/detail/ActivityDetailLoading";
import { useAuthorizedActivityComments } from "../features/activity/detail/useAuthorizedActivityComments";
import { ActivityPublicAccess, type ActivityPublicAccessState } from "../features/activity/detail/ActivityPublicAccess";
import { usePublicActivityPhotoInventory } from "../features/activity/detail/usePublicActivityPhotoInventory";
import type { PublicActivitySessionOptions } from "../hooks/usePublicActivitySession";
import ActivityMapThumbnailReplaceControl from "../components/activity/ActivityMapThumbnailReplaceControl";
import { useCoRiderActivities } from "../hooks/useCoRiderActivities";
import RouteInventoryReturn from "../features/activity/detail/RouteInventoryReturn";
import { announceActivityContentChange } from "../services/activityContentChanged";
import { uploadNativeActivityPhoto } from "../services/nativeActivityPhoto";
import { expireCachedNativeActivityPhotos, revokeCachedNativeActivityPhoto } from "../services/nativeActivityPhotoCache";
import { hiddenProviderPhotoIds, stravaOverviewPhotoTotal, withoutHiddenProviderPhotos, withoutHiddenStreamPhotos } from "../features/activity/detail/providerPhotoVisibility";
import { useProviderPhotoHiding } from "../features/activity/detail/useProviderPhotoHiding";
import { NativeActivityMemoEditorView, useNativeMemoEditor } from "../components/activity/NativeActivityMemoEditor";
import { canEditActivityMemo } from "../components/activity/activityMemoEditable";
import { stravaRecordOf } from "@shared/analysis/stravaRecord";
import { useActivityAuthor } from "../hooks/useActivityAuthor";
import { useMobile } from "../hooks/useMobile";
import { ChevronDown, Menu, RefreshCw, Trophy } from "lucide-react";
import SportIcon from "../components/common/SportIcon";
import { getRuntimeConfig } from "../services/runtimeConfig";
import { useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from "react";
import { useParams, useSearchParams, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { elapsedRangeFromChartSelection, visualRouteSelection } from "../features/activity/detail/activityRangeSelection";
import { canonicalActivityChartMetrics, withStoredAnalysisChartSummary, withCanonicalChartSummary, getPerformanceOverlays } from "../features/activity/detail/activityPerformancePresentation";
import { ActivityGrowthPanel } from "../features/activity/detail/ActivityGrowthPanel";
import { ActivityAnalysisSummary } from "../features/activity/detail/ActivityAnalysisSummary";
import { ActivityPersonalBenchmark } from "../features/activity/detail/ActivityPersonalBenchmark";
import ActivityPeakEffortInspector from "../features/activity/detail/ActivityPeakEffortInspector";
import { resolvePeakEffortLocation, twentyMinuteEffort, visiblePeakEfforts } from "../features/activity/detail/activityPeakEfforts";
import type { RidePeakEffort } from "@shared/types/activity-metrics";
import ActivityRangeAnalysisPanel, { ActivityRangeControls, ActivityChartAxisControls } from "../features/activity/detail/ActivityRangeAnalysisPanel";
import { useActivityRangeSelection } from "../hooks/useActivityRangeSelection";
import ActivityPerformanceCharts from "../features/activity/detail/ActivityPerformanceCharts";
import { recordedLapElapsedRange, resolveRecordedLapRange, type RecordedLap } from "../features/activity/detail/recordedLapRange";
import { normalizeEpochMilliseconds } from "../utils/timestampUnit";
import { useRunSplitLocation } from "../features/activity/detail/useRunSplitLocation";
import { resolveObservedDistanceKm } from "@shared/training/activityDistanceEvidence";
import Avatar from "../components/Avatar";
import "./activity/activity-detail-page.css";
import AnalysisTab, { AnalysisLapTable } from "../components/AnalysisTab";
import ActivityAnalysisBody from "../features/activity/detail/ActivityAnalysisBody";
import ActivityOverviewEvidence from "../features/activity/detail/ActivityOverviewEvidence";
import { activityOverviewMedia } from "../features/activity/detail/activityOverviewMedia";
import ActivityOverviewSocial, { type OverviewAchievement, type OverviewPhoto } from "../features/activity/detail/ActivityOverviewSocial";
import { activityFeedSourceRevision, boundedFeedContent, resolveActivityMemo } from "../services/activityFeedContent";
import ActivityOverviewSummary from "../features/activity/detail/ActivityOverviewSummary";
import LapTable from "../components/LapTable";
import Modal from "../components/Modal";
import ActivityManagementModal from "../components/activity/ActivityManagementModal";
import ExportTab from "../components/ExportTab";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { useDialog } from "../contexts/DialogContext";
import { useLocale } from "../contexts/LocaleContext";
import { formatDistance, formatSpeed } from "../utils/units";
import { resolveDuration, resolveAvgSpeedKph } from "../utils/activityTime";
import {
  doc, updateDoc,
  collection, query, where, orderBy, onSnapshot,
} from "firebase/firestore";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { activitySocialErrorMessageKey, activitySocialMutations } from "../services/activitySocialMutations";
import { track, trackActivationStep } from "../services/analytics";
import type { Activity, Visibility } from "@shared/types";
import { getSportLabelKey } from "../utils/sportType";
import { isIndoorActivity, isVirtualActivityType } from "../utils/indoorActivity";
import { getDiscipline } from "../utils/disciplineFilter";
import { isImplausibleAvgSpeed, isImplausibleMaxSpeed } from "../utils/activitySanity";
import { readSavedActivityAnalysisSummary, savedActivitySummary, withCorrectedCyclingAverages } from "../services/savedActivityMetrics";
import { getStravaActivityId } from "../utils/stravaActivity";
import { useFitnessTimeseries } from "../hooks/useFitnessTimeseries";
import { usePdc } from "../hooks/usePdc";
import { runningCadenceSpm } from "../utils/runningCadence";
import { RunLeftCards, RunRightCards } from "../components/activity/RunDetailCards";
import { SwimLeftCards, SwimRightCards } from "../components/activity/SwimDetailCards";
import KudosCommentsCard, { type CommentItem } from "../components/activity/KudosCommentsCard";
import AiRideAnalysisCard from "../components/activity/AiRideAnalysisCard";
import StravaSummaryPublishing from "../components/activity/StravaSummaryPublishing";
import SegmentEffortsCard from "../components/activity/SegmentEffortsCard";
import { segmentHistoryPath } from "../features/segments/segmentHistoryNavigation";
import { logClientError } from "../services/errorLogger";
import { Button, Card, IconButton, Text, ToggleButton, ToggleControls, buttonClass } from "../theme/components";
import { ActivityRouteReadiness } from "../features/activity/detail/ActivityAnalysisReadiness";
import { ErrorState } from "../components/redesign";
import { formatDuration, formatTime, type SegmentEffortData } from "../features/activity/detail/activityDetailUtils";
import { ActivityStatsGrid, hasSecondaryActivityStats } from "../features/activity/detail/ActivityStatsGrid";
import { resolveSummaryStripStats } from "../features/activity/detail/summaryStripStats";
import { useRunActivityDetail, RunActivityIntro } from "../features/activity/detail/runActivityDetail";
import { ActivityMediaPanel } from "../features/activity/detail/ActivityMediaPanel";
import { ActivityProcessingState, DeletedActivityState, ActivityAnalysisSignInCard, StreamUnavailableCard } from "../features/activity/detail/ActivityDetailStates";
import { buildChartOverlays, buildSampledData, buildSummaryStats, getChartHighlightRange, getSegmentEfforts, getStreamPhotos, selectChartOverlay } from "../features/activity/detail/activityDetailDerived";
import { normalizePhotoLocation, resolveUploadPhotoLocation } from "../features/activity/detail/photoPlacement";
import { useSegmentMapMedals } from "../features/activity/detail/useSegmentMapMedals";
import { resizeImageToWebp } from "../features/activity/detail/imageResize";
import { useActivityUnitFormatters, useFormatFullDate, useTimeAgo, type UploadedPhoto } from "../features/activity/detail/activityDisplay";
import { RideActivityRouteButton } from "../features/activity/detail/RideActivityRouteButton";
import { isPermissionDeniedError } from "../utils/firebaseErrors";
import { ActivityShareButton } from "../features/activity/share/ActivityShareButton";
import type { ActivityShareMetric } from "../features/activity/share/activityShareCard";
import { SummarySensorFallbackCard, type SummarySensorMetric } from "../features/activity/detail/ActivityInsightCards";
import { EquipmentSignalCard } from "../features/activity/detail/EquipmentSignalCard";
import { useActivityAnalysisModel } from "../hooks/useActivityAnalysisModel";
import { ActivityFtpDecisionCard } from "../features/activity/detail/ActivityFtpDecisionCard";
import { fitnessDateKeyFor } from "@shared/training/dateKey";
import { ICON_SIZE } from "../theme/tokens/icon";
/** 숨김 목록이 없을 때 매 렌더 같은 배열을 쓰도록 둔다(임시 값 비교가 참조로 흔들리지 않게). */
const NO_HIDDEN_PROVIDER_IDS: string[] = [];
export default function ActivityPage({ publicAccess, initialOwnerActivity, initialOwnerActivityVerifiedAt, ownerReceipt, detailMeasurement, detailRetry }: { publicAccess?: PublicActivitySessionOptions; initialOwnerActivity?: PublicActivityDetail["activity"]; initialOwnerActivityVerifiedAt?: number; ownerReceipt?: PublicActivityReceipt; detailMeasurement?: (outcome: JourneyOutcome) => void; detailRetry?: () => void } = {}) {
  return publicAccess ? <ActivityPublicAccess {...publicAccess}>{access => <ActivityPageContent publicAccess={access} detailMeasurement={access.session.detailMeasurement} />}</ActivityPublicAccess> : <ActivityPageContent initialOwnerActivity={initialOwnerActivity} initialOwnerActivityVerifiedAt={initialOwnerActivityVerifiedAt} ownerReceipt={ownerReceipt} detailMeasurement={detailMeasurement} detailRetry={detailRetry} />;
}
function ActivityPageContent({ publicAccess, initialOwnerActivity, initialOwnerActivityVerifiedAt, ownerReceipt, detailMeasurement, detailRetry }: { publicAccess?: ActivityPublicAccessState; initialOwnerActivity?: PublicActivityDetail["activity"]; initialOwnerActivityVerifiedAt?: number; ownerReceipt?: PublicActivityReceipt; detailMeasurement?: (outcome: JourneyOutcome) => void; detailRetry?: () => void }) {
  const { firestore } = useFirebaseServices();
  const { t, i18n } = useTranslation("activity");
  const { t: tCommon } = useTranslation("common");
  const timeAgo = useTimeAgo();
  const formatFullDate = useFormatFullDate();
  const { activityId: routeActivityId } = useParams<{ activityId: string }>();
  const activityId = publicAccess?.model.activity?.id ?? routeActivityId;
  // 공개 분리 경로는 축소된 좌표이므로 원본 스트림의 인덱스와 일치하지 않는다.
  const hasPublicRouteParts = !!publicAccess?.routeParts?.length;
  const { user, profile, loading: authLoading, signIn } = useAuth();
  const signInResolve = useSignInResolve();
  const { units, locale } = useLocale();
  const { distVal, distUnit, speedVal, speedUnit, elevVal, elevUnit } = useActivityUnitFormatters(units);
  const { showToast } = useToast();
  const dialog = useDialog();
  const [explorationMounted, setExplorationMounted] = useState(false);
  const [analysisExploreOpen, setAnalysisExploreOpen] = useState(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [liked, setLiked] = useState(false);
  const [kudosList, setKudosList] = useState<{ userId: string; nickname: string; profileImage?: string | null }[]>([]);
  const [kudosLoaded, setKudosLoaded] = useState(false);
  const [kudosTouched, setKudosTouched] = useState(false);
  const [commentsList, setCommentsList] = useState<CommentItem[]>([]);
  const [hiddenComments, setHiddenComments] = useState<CommentItem[]>([]);
  const [moderationBusy, setModerationBusy] = useState(false);
  const moderationScope = `${activityId}:${user?.uid}`;
  const moderationContext = useRef(moderationScope); moderationContext.current = moderationScope;
  const [commentText, setCommentText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [showAllResults, setShowAllResults] = useState(false);
  const [hoveredSegment, setHoveredSegment] = useState<SegmentEffortData | null>(null);
  const [segmentMapSelection, setSegmentMapSelection] = useState<{ scope: string; effort: SegmentEffortData; requestId?: number } | null>(null);
  const segmentMapTrigger = useRef<HTMLButtonElement | null>(null);
  const [showAllSegments, setShowAllSegments] = useState(false);
  const [activeOverlays, setActiveOverlays] = useState<Set<string> | null>(null);
  const [focusedOverlayKey, setFocusedOverlayKey] = useState<string | null>(null);
  const [nativeMemoOverride, setNativeMemoOverride] = useState<{ activityId: string; memo: string } | null>(null);
  const { selected: selectedAnalysis, select: selectSavedAnalysis } = useSavedActivityAnalysisSelection(activityId);
  const analysisModel = useActivityAnalysisModel(activityId, publicAccess?.model, selectedAnalysis);
  const authorizedComments = useAuthorizedActivityComments(publicAccess);
  const {
    activity,
    setActivity,
    loadingActivity,
    activityLoadError,
    activityProcessing,
    retryActivity,
    streams,
    effectiveStreams,
    showStreamSpinner,
    streamsError,
    streamsSignInRequired,
    loadingStreams,
    retryStreams,
    requestStreams,
    serverMetrics: rawServerMetrics,
    overview,
    isActivityOwner,
    sport,
    streamSensorSummary,
    displayedSummary: selectedSummary,
    avgPowerValue,
    hasStreamPowerCandidate,
    normalizedPowerValue,
    hasAnalysisStreams,
    sensorSelectionContext,
    analysisTabProps,
    canRecalculateVirtualPowerPreview,
    recalculateVirtualPowerPreview,
    revertVirtualPowerPreview,
    activePowerOverride,
  } = analysisModel;
  const correctedAverages = sport === "ride" ? readSavedActivityAnalysisSummary(rawServerMetrics.metrics)?.correctedAverages : undefined;
  const powerPreview = activePowerOverride != null;
  const serverMetrics = useMemo(() => withCorrectedCyclingAverages(rawServerMetrics, correctedAverages, powerPreview),
    [rawServerMetrics, correctedAverages, powerPreview]);
  const visibleCoRiders = useCoRiderActivities(activity, isActivityOwner);
  const stravaSummaryLang = i18n.language?.startsWith("en") ? "en" : "ko";
  const shareDiscipline = getDiscipline(activity?.type);
  // 미지 종목(요가·근력 등)은 종목별 피트니스 시계열이 없다 — uid 를 주지 않아 조회를
  // 건너뛴다. 예전엔 사이클로 폴백해 **엉뚱한 종목의 곡선**을 이 활동 화면에 붙였다.
  const { timeseries: fitnessTimeseries } = useFitnessTimeseries(
    isActivityOwner && shareDiscipline ? user?.uid : undefined,
    shareDiscipline ?? "bike",
  );
  const bikePdcState = usePdc(isActivityOwner && shareDiscipline === "bike" ? user?.uid : null);
  const bikePdc = bikePdcState.pdc;
  // Inline description editing
  // Photo upload/delete
  const photoServices = useFirebaseServices();
  const uploadedPhotoIdentity = `${activityId ?? ""}:${user?.uid ?? "guest"}`;
  const publicPhotoInventory = usePublicActivityPhotoInventory(publicAccess);
  const [uploadedPhotoState, setUploadedPhotoState] = useState<{ identity: string; photos: UploadedPhoto[] } | null>(null);
  const uploadedPhotos = uploadedPhotoState?.identity === uploadedPhotoIdentity ? uploadedPhotoState.photos : [];
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const { flyToPosition, locate: locatePhoto } = useActivityPhotoLocation(uploadedPhotoIdentity, photoServices, photoServices.auth);
  const activityNavigationRef = useRef<HTMLDivElement>(null);
  const mobileReading = useMobile();
  const [wideStats, setWideStats] = useState(false);
  const [secondaryStatsOpen, setSecondaryStatsOpen] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 64rem)");
    const update = () => setWideStats(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  // 탭 네비게이션
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const [showExport, setShowExport] = useState(searchParams.get("tab") === "export");
  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionText, setDescriptionText] = useState("");
  const [openManagementScope, setOpenManagementScope] = useState<string | null>(null);
  const managementScope = JSON.stringify([activityId, user?.uid]);
  useEffect(() => setOpenManagementScope(null), [activityId, user?.uid]);
  const requestedTab = searchParams.get("tab") ?? "overview";
  const activeTab = requestedTab === "insights" ? "analysis" : requestedTab === "splits" || requestedTab === "laps" ? "segments"
    : ["overview", "analysis", "segments"].includes(requestedTab) || (requestedTab === "compare" && isActivityOwner) ? requestedTab : "overview";
  const restartAnalysisMeasurement = useJourneyReadiness("analysis_ready", "web_owner_activity", "activity_analysis",
    !publicAccess && !!user && !user.isAnonymous && activeTab === "analysis", activityId ?? "", user,
    ownerAnalysisOutcome({ activityLoading: loadingActivity || authLoading, activityReady: !!activity && activity.id === activityId && isActivityOwner,
      error: !!activityLoadError || !!streamsError || overview.error, processing: !!activityProcessing,
      metricsStatus: serverMetrics.status, inputPending: serverMetrics.metrics?.inputPending, inputCoverage: serverMetrics.metrics?.inputCoverage,
      overviewLoading: overview.loading, overviewStatus: overview.response?.status,
      streamsLoading: loadingStreams, streamsResolved: !!streams,
      noSensor: !!streamSensorSummary && !streamSensorSummary.hasPowerStream && !streamSensorSummary.hasHeartRateStream && !streamSensorSummary.hasCadenceStream && streamSensorSummary.rejections.length === 0,
    }));
  useEffect(() => { if (activity && (activeTab !== "analysis" || sport !== "ride" || analysisExploreOpen)) setExplorationMounted(true); }, [activity, activeTab, sport, analysisExploreOpen]);
  useLayoutEffect(() => {
    const list = activityNavigationRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!list) return;
    const reveal = () => {
      const selected = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!selected) return;
      const listRect = list.getBoundingClientRect(), selectedRect = selected.getBoundingClientRect();
      if (selectedRect.left < listRect.left) list.scrollLeft -= listRect.left - selectedRect.left;
      else if (selectedRect.right > listRect.right) list.scrollLeft += selectedRect.right - listRect.right;
    };
    reveal();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reveal);
    observer?.observe(list);
    return () => observer?.disconnect();
  }, [activeTab, i18n.language, isActivityOwner, loadingActivity]);
  const setActiveTab = useCallback((tab: string) => setSearchParams(previous => {
    const next = new URLSearchParams(previous); next.set("tab", tab); return next;
  }, { state: location.state }), [setSearchParams, location.state]);
  useEffect(() => {
    if (requestedTab !== "insights") return;
    setSearchParams(previous => {
      const next = new URLSearchParams(previous); next.set("tab", "analysis"); return next;
    }, { replace: true, state: location.state });
  }, [requestedTab, setSearchParams, location.state]);
  useEffect(() => {
    if (requestedTab === "export") setShowExport(true);
  }, [requestedTab]);
  useEffect(() => {
    if (["segments", "splits", "laps", "export"].includes(requestedTab) && activity && !streams && !streamsSignInRequired) requestStreams();
  }, [requestedTab, activity, streams, streamsSignInRequired, requestStreams]);
  const analysisStreamsRequested = useRef<typeof requestStreams | null>(null);
  useEffect(() => {
    if (activeTab !== "analysis" || !activity || activity.id !== activityId || streams
      || streamsSignInRequired || loadingStreams || streamsError || analysisStreamsRequested.current === requestStreams) return;
    analysisStreamsRequested.current = requestStreams;
    requestStreams();
  }, [activeTab, activity, activityId, user?.uid, streams, streamsSignInRequired, loadingStreams, streamsError, requestStreams]);
  const [peakSelection, setPeakSelection] = useState<{ activityId: string | undefined; peak: RidePeakEffort | null }>({ activityId, peak: null });
  const pendingPeakLocation = useRef<{ activityId: string | undefined; uid: string | undefined; peak: RidePeakEffort } | null>(null);
  useEffect(() => {
    pendingPeakLocation.current = null;
    setPeakSelection({ activityId, peak: null });
  }, [activityId, user?.uid, isActivityOwner, serverMetrics.metrics?.computedAt, activePowerOverride]);
  const selectedPeak = peakSelection.activityId === activityId
    && visiblePeakEfforts(serverMetrics.metrics, activePowerOverride != null || analysisTabProps?.suppressServerPowerMetrics === true)
      .some(peak => peak.durationSec === peakSelection.peak?.durationSec && peak.startOffsetSec === peakSelection.peak?.startOffsetSec && peak.avgPowerW === peakSelection.peak?.avgPowerW)
    ? peakSelection.peak : null;
  const runLocationAnchor = useRef<HTMLDivElement>(null);
  const [mapOpenRequest, setMapOpenRequest] = useState<{ scope: string; request: number } | null>(null);
  const analysisRangeAnchor = useRef<HTMLDivElement>(null);
  const segmentMapScope = `${activityId}:${user?.uid}`;
  const selectedMapSegment = segmentMapSelection?.scope === segmentMapScope ? segmentMapSelection.effort : null;
  useEffect(() => {
    setHoveredSegment(null);
    setSegmentMapSelection(null);
    segmentMapTrigger.current = null;
  }, [activityId, user?.uid, activeTab, hasPublicRouteParts]);
  const viewSegmentOnMap = useCallback((effort: SegmentEffortData, trigger: HTMLButtonElement) => {
    if (hasPublicRouteParts) return;
    segmentMapTrigger.current = trigger;
    setHoveredSegment(null);
    setSegmentMapSelection(previous => ({ scope: segmentMapScope, effort, requestId: (previous?.requestId ?? 0) + 1 }));
    requestAnimationFrame(() => {
      const stickyNavigation = Array.from(document.querySelectorAll("nav")).filter(nav => {
        const style = getComputedStyle(nav), top = Number.parseFloat(style.top);
        return ["sticky", "fixed"].includes(style.position) && Number.isFinite(top) && nav.getBoundingClientRect().top <= top + 1;
      });
      const clearance = Math.max(0, ...stickyNavigation.map(nav => nav.getBoundingClientRect().bottom))
        + (activityNavigationRef.current?.getBoundingClientRect().height ?? 0);
      runLocationAnchor.current?.style.setProperty("--activity-sticky-clearance", `${Math.ceil(clearance)}px`);
      runLocationAnchor.current?.focus({ preventScroll: true });
      runLocationAnchor.current?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
    });
  }, [segmentMapScope, hasPublicRouteParts]);
  const returnToSegment = useCallback(() => {
    segmentMapTrigger.current?.focus({ preventScroll: true });
    segmentMapTrigger.current?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
  }, []);
  const viewMapLocation = useCallback(() => {
    setMapOpenRequest(previous => ({ scope: moderationScope, request: (previous?.request ?? 0) + 1 }));
    setActiveTab("overview");
    runLocationAnchor.current?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  }, [setActiveTab, moderationScope]);
  const viewRunSplitLocation = useCallback(() => {
    setMapOpenRequest(previous => ({ scope: moderationScope, request: (previous?.request ?? 0) + 1 }));
    setActiveTab("analysis");
    runLocationAnchor.current?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  }, [setActiveTab, moderationScope]);
  useEffect(() => {
    // 분석 데이터는 useActivityAnalysisModel 이 초기화한다. 페이지 전용 소셜 상태는
    // route id 변경 즉시 별도로 비워 이전 활동 정보가 잠시 노출되지 않게 한다.
    setKudosList([]);
    setKudosLoaded(false);
    setKudosTouched(false);
    setLiked(false);
  }, [activityId]);
  // 첫 활동 상세 진입 마일스톤 — 로그인 사용자가 activity 로드 완료 후 1회.
  // deps 를 primitive identity 로 좁혀 setActivity 가 같은 doc 으로 재할당되어도 useEffect 가 안 돎.
  useEffect(() => {
    if (!user || !activity) return;
    trackActivationStep(user.uid, "first_activity_open", { activity_id: activity.id });
  }, [user?.uid, activity?.id]);

  // Real-time kudos subscription
  useEffect(() => {
    if (publicAccess || authLoading) return;
    if (!user || !activityId) {
      setKudosList([]);
      setKudosLoaded(false);
      setKudosTouched(false);
      setLiked(false);
      return;
    }
    setKudosLoaded(false);
    setKudosTouched(false);
    const kudosRef = collection(firestore, "activities", activityId, "kudos");
    return onSnapshot(kudosRef, (snap) => {
      const list = snap.docs.map((d) => ({ userId: d.id, ...d.data() } as { userId: string; nickname: string; profileImage?: string | null }));
      setKudosList(list);
      setKudosLoaded(true);
      setLiked(list.some((k) => k.userId === user.uid));
    }, (err) => {
      setKudosLoaded(false);
      logClientError("ActivityPage.kudos", err, { path: `activities/${activityId}/kudos` });
    });
  }, [activityId, authLoading, user, publicAccess]);

  // Real-time comments subscription (exclude soft-deleted)
  useEffect(() => {
    if (publicAccess || authLoading) return;
    if (!user || !activityId) {
      setCommentsList([]);
      return;
    }
    const commentsRef = query(
      collection(firestore, "activities", activityId, "comments"),
      where("deletedAt", "==", null),
      orderBy("createdAt", "asc"),
    );
    return onSnapshot(commentsRef, (snap) => {
      setCommentsList(
        snap.docs.map((d) => ({ id: d.id, ...d.data() } as CommentItem)).filter(comment => comment.hiddenByOwner !== true && comment.deletedAt == null),
      );
    }, (err) => {
      logClientError("ActivityPage.comments", err, { path: `activities/${activityId}/comments` });
    });

  }, [activityId, authLoading, user, publicAccess]);

  useEffect(() => {
    setHiddenComments([]);
    if (authLoading || !user || !activityId || !isActivityOwner) return;
    return onSnapshot(query(collection(firestore, "activities", activityId, "comments"), where("hiddenByOwner", "==", true)), snap => {
      setHiddenComments(snap.docs.map(d => ({ id: d.id, ...d.data() } as CommentItem)));
    }, error => logClientError("ActivityPage.hiddenComments", error, {}));
  }, [activityId, authLoading, user?.uid, isActivityOwner]);

  async function handleReportComment(commentId: string) {
    const comment = (publicAccess ? authorizedComments.rows : commentsList).find(comment => comment.id === commentId);
    if (!user || !activityId || !comment || comment.userId === user.uid || moderationBusy) return;
    const note = await dialog.prompt(t("kudosCard.reportReason"), { multiline: true });
    if (!note?.trim() || moderationContext.current !== moderationScope) return;
    setModerationBusy(true);
    try { await activitySocialMutations.reportComment(activityId, commentId, note.trim()); if (moderationContext.current === moderationScope) showToast(t("kudosCard.reported")); }
    catch (error) { showToast(t(activitySocialErrorMessageKey(error)), "error"); }
    finally { setModerationBusy(false); }
  }
  async function handleSetCommentHidden(commentId: string, hidden: boolean) {
    if (!user || !activityId || !isActivityOwner || moderationBusy) return;
    if (!await dialog.confirm(t(hidden ? "kudosCard.hideConfirm" : "kudosCard.restoreConfirm")) || moderationContext.current !== moderationScope) return;
    setModerationBusy(true);
    try { await activitySocialMutations.setCommentHidden(activityId, commentId, hidden); if (moderationContext.current === moderationScope) showToast(t(hidden ? "kudosCard.hidden" : "kudosCard.restored")); }
    catch (error) { showToast(t(activitySocialErrorMessageKey(error)), "error"); }
    finally { setModerationBusy(false); }
  }

  const handleToggleKudos = async () => {
    if (publicAccess) { await publicAccess.session.mutate("kudos"); return; }
    if (!user || !activityId || !profile) return;
    const fallbackLiked = !kudosTouched
      && (!kudosLoaded || kudosList.length === 0)
      && !!activity?.recentKudos?.some((k) => k.userId === user.uid);
    const wasLiked = liked || fallbackLiked;
    const currentProfileImage = resolveProfilePhotoUrl(profile?.photoURL, user.photoURL);
    const previous = { liked, kudosList, kudosTouched };
    setKudosTouched(true);
    if (wasLiked) {
      setLiked(false);
      setKudosList((list) => list.filter((k) => k.userId !== user.uid));
    } else {
      setLiked(true);
      setKudosList((list) => [
        { userId: user.uid, nickname: profile.nickname ?? user.displayName ?? "User", profileImage: currentProfileImage },
        ...list.filter((k) => k.userId !== user.uid),
      ]);
    }
    try {
      await activitySocialMutations.setKudos(activityId, !wasLiked);
      if (!wasLiked) showToast(t("card.kudosToast"));
    } catch (err) {
      setLiked(previous.liked);
      setKudosList(previous.kudosList);
      setKudosTouched(previous.kudosTouched);
      showToast(t(activitySocialErrorMessageKey(err)), "error");
      logClientError("ActivityPage.kudosMutation", err, { activityId, enabled: !wasLiked });
    }
  };

  const submittingRef = useRef(false);
  const handleSubmitComment = async () => {
    if (publicAccess) { await publicAccess.session.mutate("comment"); return; }
    if (!user || !activityId || !profile || !commentText.trim() || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await activitySocialMutations.postComment(activityId, commentText.trim());
      track("activity_comment_send", {
        activity_id: activityId,
        text_len: commentText.trim().length,
        activity_sport: activity ? getDiscipline(activity.type) : "unknown",
        distance_km: activity ? Math.round(activity.summary.distance / 100) / 10 : 0,
        is_own_activity: activity?.userId === user.uid ? "true" : "false",
        activity_source: (activity as Activity & { source?: string } | null)?.source ?? "unknown",
      });
      setCommentText("");
    } catch (err) {
      showToast(t(activitySocialErrorMessageKey(err)), "error");
      logClientError("ActivityPage.commentCreate", err, { activityId });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (publicAccess) { await authorizedComments.mutate("delete", commentId); return; }
    if (!activityId) return;
    const previous = commentsList;
    setCommentsList((list) => list.filter((comment) => comment.id !== commentId));
    try {
      await activitySocialMutations.deleteComment(activityId, commentId);
    } catch (err) {
      setCommentsList(previous);
      showToast(t(activitySocialErrorMessageKey(err)), "error");
      logClientError("ActivityPage.commentDelete", err, { activityId, commentId });
    }
  };

  const handleSaveEditComment = async () => {
    if (publicAccess && editingCommentId) { await authorizedComments.mutate("edit", editingCommentId, editingText.trim()); setEditingCommentId(null); return; }
    if (!activityId || !editingCommentId || !editingText.trim()) return;
    const commentId = editingCommentId;
    const text = editingText.trim();
    const previous = commentsList;
    setCommentsList((list) => list.map((comment) => comment.id === commentId ? { ...comment, text } : comment));
    try {
      await activitySocialMutations.editComment(activityId, commentId, text);
      setEditingCommentId(null);
      setEditingText("");
    } catch (err) {
      setCommentsList(previous);
      showToast(t(activitySocialErrorMessageKey(err)), "error");
      logClientError("ActivityPage.commentEdit", err, { activityId, commentId });
    }
  };

  const handleDeleteActivity = async () => {
    if (!activityId || !user || !isActivityOwner) return;
    if (!(await dialog.confirm(t("page.deleteConfirm"), { destructive: true }))) return;
    const deletedAt = Date.now();
    await updateDoc(doc(firestore, "activities", activityId), { deletedAt });
    revokeCachedNativeActivityPhoto(photoServices, activityId);
    announceActivityContentChange(activityId, { membershipMayChange: true, groupRideId: activity?.groupRideId });
    setActivity({ ...activity, deletedAt } as Activity);
    showToast(t("page.deleteToast"), "info");
  };

  const handleRestoreActivity = async () => {
    if (!activityId || !user || !isActivityOwner) return;
    await updateDoc(doc(firestore, "activities", activityId), { deletedAt: null });
    expireCachedNativeActivityPhotos(photoServices, activityId);
    announceActivityContentChange(activityId, { membershipMayChange: true, groupRideId: activity?.groupRideId });
    setActivity({ ...activity, deletedAt: null } as Activity);
    showToast(t("page.restoreToast"));
  };

  const handleVisibilityChange = async (visibility: Visibility) => {
    if (!activity || !user || !isActivityOwner || !isActivityVisibility(visibility) || activity.visibility === visibility) return;
    setActivity({ ...activity, visibility });
    try {
      await updateDoc(doc(firestore, "activities", activity.id), { visibility });
      expireCachedNativeActivityPhotos(photoServices, activity.id);
      announceActivityContentChange(activity.id, { membershipMayChange: true, groupRideId: activity.groupRideId });
      showToast(tCommon("activityVisibility.applied", { name: tCommon(activityVisibilityKeys(visibility).name) }));
    } catch (err) {
      setActivity(current => current?.id === activity.id && current.visibility === visibility ? { ...current, visibility: activity.visibility } : current);
      showToast(tCommon("activityVisibility.restored"), "error");
      logClientError("ActivityPage.visibility", err, { activityId: activity.id, visibility });
    }
  };

  useEffect(() => {
    if (!activityId || publicAccess) return;
    let active = true;
    const identity = uploadedPhotoIdentity;
    const photosRef = query(
      collection(firestore, "activity_photos", activityId, "photos"),
      where("deletedAt", "==", null),
      orderBy("createdAt", "asc"),
    );
    const unsubscribe = onSnapshot(photosRef, (snap) => {
      if (active) setUploadedPhotoState({ identity, photos: snap.docs.map((d) => ({ ...d.data(), id: d.id, url: "", nativePhoto: { activityId, photoId: d.id }, location: normalizePhotoLocation(d.data().location) } as UploadedPhoto)) });
    }, (err) => {
      if (!active) return;
      setUploadedPhotoState(null);
      logClientError("ActivityPage.photos", err, { path: `activity_photos/${activityId}/photos` });
    });
    return () => { active = false; unsubscribe(); };
  }, [activityId, uploadedPhotoIdentity]);

  // Save description
  const handleSaveDescription = async () => {
    if (!activityId || !activity) return;
    const trimmed = descriptionText.trim();
    if (!trimmed) {
      setDescriptionText(activity.description || tCommon(getSportLabelKey(activity.type)));
      setEditingDescription(false);
      return;
    }
    setEditingDescription(false);
    setActivity({ ...activity, description: trimmed });
    await updateDoc(doc(firestore, "activities", activityId), { description: trimmed });
  };
  // Upload activity photo
  const MAX_PHOTOS = 10;
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user || !activityId || !activity) return;
    if (!file.type.startsWith("image/")) {
      showToast(t("page.photoToast.imageOnly"));
      return;
    }
    if (uploadedPhotos.length >= MAX_PHOTOS) {
      showToast(t("page.photoToast.maxLimit", { count: MAX_PHOTOS }));
      return;
    }
    setPhotoUploading(true);
    try {
      const blob = await resizeImageToWebp(file);
      if (blob.size > 5 * 1024 * 1024) {
        showToast(t("page.photoToast.tooLarge"));
        return;
      }
      const photoId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await uploadNativeActivityPhoto(photoServices, { activityId, photoId }, blob, await resolveUploadPhotoLocation(file, activity.startTime, streams));
      showToast(t("page.photoToast.uploaded"));
    } catch {
      showToast(t("page.photoToast.uploadFailed"));
    } finally {
      setPhotoUploading(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  };
  // Soft-delete uploaded photo (Storage file retained)
  const handleDeletePhoto = async (photo: UploadedPhoto) => {
    if (!activityId) return;
    if (!(await dialog.confirm(t("page.photoToast.deleteConfirm"), { destructive: true }))) return;
    await updateDoc(doc(firestore, "activity_photos", activityId, "photos", photo.id), { deletedAt: Date.now() });
    revokeCachedNativeActivityPhoto(photoServices, activityId, photo.id);
    showToast(t("page.photoToast.deleted"));
  };
  // Strava 사진 숨기기·다시 보이기(주인). Strava 원본은 건드리지 않는다.
  // 문서는 한 번만 읽으므로, 주인이 다른 탭에서 바꾼 숨김 목록은 탭이 다시 보일 때 새로 읽는다(refreshEnabled).
  const providerPhotos = useProviderPhotoHiding({
    activityId, uid: user?.uid, services: photoServices, firestore,
    documentFeedRevision: (activity?.feedContentV1 as { revision?: string } | undefined)?.revision ?? null,
    refreshEnabled: activity?.source === "strava" && !!user?.uid && activity.userId === user.uid,
    documentHiddenIds: activity?.source === "strava" ? hiddenProviderPhotoIds(activity as typeof activity & { hiddenProviderPhotosV1?: unknown }) : NO_HIDDEN_PROVIDER_IDS,
    onDone: hidden => showToast(t(hidden ? "page.photoToast.providerHidden" : "page.photoToast.providerRestored")),
    onError: (error, context) => { logClientError("ActivityPage.providerPhotosHidden", error, context); showToast(t("page.photoToast.providerHideFailed"), "error"); },
  });
  const handleElevHover = useCallback((index: number | null) => setHoverIndex(index), []);
  const toggleOverlay = (key: string) => {
    setActiveOverlays((prev) => {
      const next = selectChartOverlay(prev ?? new Set(availableOverlays.map(item => item.key)), key);
      setFocusedOverlayKey(next.focusedOverlayKey);
      return next.activeOverlays;
    });
  };
  // 지도·세그먼트·개요 차트용 파생값은 분석 모델 경계 밖에서 계산한다.
  const sampledData = useMemo(
    () => buildSampledData(effectiveStreams, sensorSelectionContext),
    [effectiveStreams, sensorSelectionContext],
  );
  const sourceIndices = useMemo(() => sampledData.map(point => point.sourceIndex ?? -1), [sampledData]);
  const rangeSelection = useActivityRangeSelection(analysisModel, sampledData);
  // 시각적 탐색은 소유자 전용 서버 구간 분석과 독립적이다.
  const [visualState, setVisualState] = useState<{ identity: string; axis: "distance" | "elapsed"; range: [number, number] | null }>({ identity: "", axis: "distance", range: null });
  const visualSource = useRef({ streams, generation: 0 });
  if (visualSource.current.streams !== streams) visualSource.current = { streams, generation: visualSource.current.generation + 1 };
  const visualIdentity = `${rangeSelection.identity}:${visualSource.current.generation}`;
  const visualAxis = !rangeSelection.distanceAvailable && rangeSelection.sampledAxis ? "elapsed" : visualState.identity === visualIdentity && rangeSelection.sampledAxis ? visualState.axis : "distance";
  const visualRange = visualState.identity === visualIdentity ? visualState.range : null;
  useLayoutEffect(() => { setHoverIndex(null); }, [visualIdentity, visualAxis]);
  // 구간 분석 버튼 없이, 소유자가 그래프에서 고른 범위가 곧 서버 구간 분석 범위다.
  // 시간 입력·랩으로 범위를 바꾸면 확대 범위도 그 범위로 맞춘다.
  const selectionStart = rangeSelection.enabled ? rangeSelection.chartRange?.[0] : undefined;
  const selectionEnd = rangeSelection.enabled ? rangeSelection.chartRange?.[1] : undefined;
  const hadSelection = useRef(false);
  const rangeEnabled = rangeSelection.enabled, toggleRange = rangeSelection.toggle;
  useLayoutEffect(() => {
    const had = hadSelection.current;
    hadSelection.current = selectionStart !== undefined && selectionEnd !== undefined;
    // 범위를 지우면(시간 입력의 지우기 등) 확대도 함께 푼다.
    if (selectionStart === undefined || selectionEnd === undefined) {
      // 지운 뒤에도 구간 모드에 갇히지 않게 구간 분석도 끝낸다 — 다시 드래그하면 새로 열린다.
      if (had) { setVisualState(previous => previous.range ? { ...previous, range: null } : previous); if (rangeEnabled) toggleRange(); }
      return;
    }
    setVisualState(previous => previous.identity === visualIdentity && previous.range?.[0] === selectionStart && previous.range?.[1] === selectionEnd
      ? previous : { identity: visualIdentity, axis: visualAxis, range: [selectionStart, selectionEnd] });
  }, [selectionStart, selectionEnd, visualIdentity, visualAxis, rangeEnabled, toggleRange]);
  // 드래그로 만든 구간 선택인지 기억한다. 최고 노력·스플릿 위치를 새로 고르면 그 하이라이트가
  // 이전 드래그 범위에 가려지지 않게 드래그 선택을 푼다(#1302 이전 동작). 랩·시간 입력 선택은 유지한다.
  const dragSelection = useRef<{ startOffsetSec: number; endOffsetSec: number } | null>(null);
  const setVisualRange = (range: [number, number] | null) => {
    if (range && (!Number.isInteger(range[0]) || !Number.isInteger(range[1]) || range[0] < 0 || range[1] <= range[0] || range[1] >= sampledData.length)) return;
    setVisualState({ identity: visualIdentity, axis: visualAxis, range });
    setHoverIndex(range?.[1] ?? null);
    dragSelection.current = null;
    if (!rangeSelection.ownerUid) return;
    const elapsed = range && rangeSelection.axis ? elapsedRangeFromChartSelection(rangeSelection.axis, sourceIndices, range) : null;
    if (elapsed) { rangeSelection.selectAndEnable(elapsed); dragSelection.current = elapsed; }
    else if (!range && rangeSelection.enabled) rangeSelection.toggle();
  };
  const releaseDragSelection = useRef(() => {});
  releaseDragSelection.current = () => {
    const dragged = dragSelection.current, current = rangeSelection.selection;
    if (visualRange && dragged && current && current.startOffsetSec === dragged.startOffsetSec && current.endOffsetSec === dragged.endOffsetSec) setVisualRange(null);
  };
  const visualRouteRange = useMemo(() => visualRouteSelection(visualRange, sampledData, streams?.latlng, rangeSelection.routeRange),
    [visualRange, sampledData, streams, rangeSelection.routeRange]);
  const recordedRunCadenceUnit = serverMetrics.metrics?.cadenceUnit ?? (activity?.source === "strava" ? "strides_per_minute" : activity?.source === "orider" ? "spm" : null);
  const availableOverlays = useMemo(() => getPerformanceOverlays(
    sampledData, sport, units, recordedRunCadenceUnit, t("analysis.run.cadenceUnit"),
  ), [sampledData, sport, units, recordedRunCadenceUnit, t]);
  const canonicalSummaryMetrics = selectedAnalysis ? null : canonicalActivityChartMetrics(activity, serverMetrics.metrics, !!activePowerOverride);
  const { suppressServerPowerMetrics, suppressServerHeartRateMetrics, suppressServerCadenceMetrics } = analysisTabProps ?? {};
  const summaryStats = useMemo(() => {
    const observed = buildSummaryStats(effectiveStreams, streamSensorSummary, { distanceM: activity?.summary?.distance,
      movingTimeSec: serverMetrics.metrics?.movingTimeSec ?? activity?.summary?.movingTimeSec
        ?? (activity?.source === "strava" ? activity.summary.ridingTimeMillis / 1000 : null) });
    if (!stravaRecordOf(activity)) return withCanonicalChartSummary(observed, canonicalSummaryMetrics);
    const metrics = serverMetrics.metrics;
    return withStoredAnalysisChartSummary(observed, {
      avgSpeedKph: sport === "ride" && isImplausibleAvgSpeed(metrics?.avgSpeedKph) ? null : metrics?.avgSpeedKph,
      maxSpeedKph: sport === "ride" && isImplausibleMaxSpeed(metrics?.maxSpeedKph) ? null : metrics?.maxSpeedKph,
      avgPower: suppressServerPowerMetrics ? null : metrics?.avgPower, maxPower: suppressServerPowerMetrics ? null : metrics?.maxPower,
      avgHr: suppressServerHeartRateMetrics ? null : metrics?.avgHr, maxHr: suppressServerHeartRateMetrics ? null : metrics?.maxHr,
      avgCadence: suppressServerCadenceMetrics ? null : metrics?.avgCadence, maxCadence: suppressServerCadenceMetrics ? null : metrics?.maxCadence,
    }, !!activePowerOverride);
  }, [effectiveStreams, streamSensorSummary, canonicalSummaryMetrics, activity, activePowerOverride, serverMetrics.metrics, sport,
    suppressServerPowerMetrics, suppressServerHeartRateMetrics, suppressServerCadenceMetrics]);
  const { location: runSplitLocation, onSelectSplit: selectRunSplit } = useRunSplitLocation(activityId, activity?.id, sport === "run", streams, sampledData, resolveObservedDistanceKm(serverMetrics.metrics ?? {}, activity?.summary?.distance));
  // 스플릿 선택은 프로필이 마운트·탭 전환 때도 자동으로 부르므로 드래그를 풀지 않는다.
  // 사용자가 "구간 위치 보기"를 눌렀을 때만 이전 드래그 범위를 풀어 스플릿 하이라이트를 보인다.
  const onViewRunSplitLocation = useCallback(() => { if (hasPublicRouteParts) return; releaseDragSelection.current(); viewRunSplitLocation(); }, [viewRunSplitLocation, hasPublicRouteParts]);
  const peakLocation = useMemo(() => resolvePeakEffortLocation(selectedPeak, serverMetrics.metrics?.peakEfforts?.indexAxis, streams, sampledData),
    [selectedPeak, serverMetrics.metrics, streams, sampledData]);
  const locatePeak = useCallback((peak: RidePeakEffort | null) => {
    pendingPeakLocation.current = null;
    setPeakSelection({ activityId, peak });
    if (!peak || selectedAnalysis || hasPublicRouteParts) return;
    releaseDragSelection.current();
    setAnalysisExploreOpen(true);
    if (!streams) {
      pendingPeakLocation.current = { activityId, uid: user?.uid, peak };
      requestStreams();
    }
    else if (resolvePeakEffortLocation(peak, serverMetrics.metrics?.peakEfforts?.indexAxis, streams, sampledData)) viewMapLocation();
  }, [activityId, user?.uid, streams, requestStreams, viewMapLocation, serverMetrics.metrics, sampledData, hasPublicRouteParts]);
  useEffect(() => {
    const pending = pendingPeakLocation.current;
    if (!pending) return;
    if (hasPublicRouteParts || pending.activityId !== activityId || pending.uid !== user?.uid
      || pending.peak !== selectedPeak || streamsError) {
      pendingPeakLocation.current = null;
      return;
    }
    if (!streams || loadingStreams) return;
    // 준비된 위치를 한 번만 보여 준다. 이후 사용자의 탭 선택은 바꾸지 않는다.
    pendingPeakLocation.current = null;
    if (peakLocation) viewMapLocation();
  }, [activityId, user?.uid, selectedPeak, streams, streamsError, loadingStreams, peakLocation, viewMapLocation, hasPublicRouteParts]);
  const lapContext = { source: activity?.source, activityStartMs: normalizeEpochMilliseconds(activity?.startTime) ?? 0, durationSec: rangeSelection.durationSec };
  const [unlinkedLapIdentity, setUnlinkedLapIdentity] = useState<string | null>(null);
  const pendingLap = useRef<{ identity: string; lap: RecordedLap } | null>(null);
  if (pendingLap.current?.identity !== rangeSelection.identity) pendingLap.current = null;
  const canSelectLap = (lap: RecordedLap) => !hasPublicRouteParts && !selectedAnalysis && !!rangeSelection.ownerUid && activity?.id === activityId
    && !rangeSelection.sourceLocked && (!loadingStreams || !streams) && (streams
      ? !!resolveRecordedLapRange(lap, lapContext, streams.time, streams.laps)
      : !!recordedLapElapsedRange(lap, lapContext));
  const selectLap = (lap: RecordedLap) => {
    if (!canSelectLap(lap) || pendingLap.current) return;
    setUnlinkedLapIdentity(null);
    if (!streams) {
      pendingLap.current = { identity: rangeSelection.identity, lap };
      requestStreams();
      return;
    }
    const range = resolveRecordedLapRange(lap, lapContext, streams.time, streams.laps);
    if (range) { rangeSelection.selectAndEnable(range); if (!hasPublicRouteParts) viewMapLocation(); }
  };
  useEffect(() => {
    const pending = pendingLap.current;
    if (!pending) return;
    if (pending.identity !== rangeSelection.identity || !rangeSelection.ownerUid || rangeSelection.sourceLocked || streamsError) {
      pendingLap.current = null;
      return;
    }
    if (!streams || loadingStreams) return;
    pendingLap.current = null;
    const range = resolveRecordedLapRange(pending.lap, { source: activity?.source,
      activityStartMs: normalizeEpochMilliseconds(activity?.startTime) ?? 0, durationSec: rangeSelection.durationSec }, streams.time, streams.laps);
    if (range) { rangeSelection.selectAndEnable(range); if (!hasPublicRouteParts) viewMapLocation(); }
    else setUnlinkedLapIdentity(rangeSelection.identity);
  }, [rangeSelection, streams, loadingStreams, streamsError, activity?.source, activity?.startTime, viewMapLocation, hasPublicRouteParts]);
  const markerPosition = useMemo(() => {
    if (selectedMapSegment) return streams?.latlng?.[selectedMapSegment.endIndex] ?? null;
    if (hoverIndex == null || !sampledData[hoverIndex]) {
      if (rangeSelection.selection) return rangeSelection.routeRange ? streams?.latlng?.[rangeSelection.routeRange.endIndex] ?? null : null;
      return runSplitLocation?.markerPosition ?? peakLocation?.markerPosition ?? null;
    }
    return sampledData[hoverIndex].latlng;
  }, [hoverIndex, sampledData, runSplitLocation, peakLocation, rangeSelection.selection, rangeSelection.routeRange, streams, selectedMapSegment]);
  const segmentEfforts = useMemo(() => getSegmentEfforts(streams), [streams]);
  const chartSegments = useMemo(() => segmentEfforts.flatMap(effort => {
    if (!Number.isInteger(effort.startIndex) || !Number.isInteger(effort.endIndex) || effort.startIndex < 0 || effort.endIndex <= effort.startIndex || effort.endIndex >= (streams?.distance?.length ?? 0)) return [];
    const startIndex = sampledData.findIndex(point => (point.routeSourceIndex === null ? -1 : point.routeSourceIndex ?? point.sourceIndex ?? -1) >= effort.startIndex);
    let endIndex = sampledData.length - 1;
    while (endIndex >= 0 && (sampledData[endIndex]?.routeSourceIndex === null ? Infinity : sampledData[endIndex]?.routeSourceIndex ?? sampledData[endIndex]?.sourceIndex ?? Infinity) > effort.endIndex) endIndex--;
    return startIndex >= 0 && endIndex > startIndex ? [{ id: String(effort.id), name: effort.name, startIndex, endIndex,
      summary: [Number.isFinite(effort.distance) && effort.distance > 0 ? formatDistance(effort.distance, units) : null,
        Number.isFinite(effort.elapsedTime) && effort.elapsedTime > 0 ? formatTime(effort.elapsedTime) : null].filter(Boolean).join(" · "),
      href: effort.segment?.id ? `/${locale}${segmentHistoryPath(effort.segment.id, effort.id, activity?.id)}` : undefined,
    }] : [];
  }), [segmentEfforts, sampledData, units, locale, activity?.id, streams]);
  const canViewSegmentOnMap = (effort: SegmentEffortData) => {
    const points = streams?.latlng;
    return !hasPublicRouteParts && !!points && Number.isInteger(effort.startIndex) && Number.isInteger(effort.endIndex)
      && effort.startIndex >= 0 && effort.endIndex > effort.startIndex && effort.endIndex < points.length
      && points.slice(effort.startIndex, effort.endIndex + 1).every(point => point?.length === 2 && point.every(Number.isFinite) && Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180);
  };
  const highlightedSegment = selectedMapSegment ?? hoveredSegment;
  const chartHighlightRange = useMemo(
    () => rangeSelection.selection ? rangeSelection.chartRange
      : getChartHighlightRange(highlightedSegment, streams) ?? runSplitLocation?.chartRange ?? peakLocation?.chartRange,
    [highlightedSegment, streams, runSplitLocation, peakLocation, rangeSelection.selection, rangeSelection.chartRange],
  );
  const photos = useMemo(() => getStreamPhotos(streams), [streams]);
  const medalLayer = useSegmentMapMedals(!hasPublicRouteParts, segmentEfforts, streams?.latlng, selectedMapSegment, effort => {
    segmentMapTrigger.current = null;
    setHoveredSegment(null);
    setSegmentMapSelection(previous => previous?.scope === segmentMapScope && previous.effort.id === effort.id ? null : { scope: segmentMapScope, effort });
  }, formatTime, !!publicAccess);
  const author = useActivityAuthor(publicAccess ? { userId: "", nickname: activity?.nickname, profileImage: activity?.profileImage } : activity ?? { userId: "" });
  const sourceRevision = activity ? activityFeedSourceRevision(activity) : null;
  // 숨기기·다시 보이기 뒤 새로 읽은 문서의 피드 본문이 있으면 그것을 쓴다(복원한 사진이 옛 본문에는 없다).
  // 현재 활동 리비전과 맞는 본문만 쓴다. 새로 읽은 본문이 맞지 않으면 화면 문서의 본문으로 돌아간다.
  const refreshedFeedContent = boundedFeedContent(providerPhotos.feedContentV1);
  const documentFeedContent = boundedFeedContent(activity?.feedContentV1);
  const publishedContent = refreshedFeedContent?.sourceRevision === sourceRevision ? refreshedFeedContent
    : documentFeedContent?.sourceRevision === sourceRevision ? documentFeedContent : null;
  const resolvedMemo = activity ? resolveActivityMemo(activity, stravaSummaryLang) : null;
  const freshDefaultMemo = overview.response?.status === "available" && overview.response.activityId === activity?.id
    ? overview.response.defaultMemo ?? null : null;
  const providerRecord = activity?.source === "strava" ? stravaRecordOf(activity) : null;
  const overviewMemo = providerRecord && !resolvedMemo?.authored
    ? freshDefaultMemo ?? resolvedMemo?.memo ?? publishedContent?.memo ?? null
    : resolvedMemo?.memo ?? freshDefaultMemo ?? publishedContent?.memo ?? null;
  // 화면에 보이는 메모 = 연필 편집 초안의 시작값(보이는 것과 다른 메모를 고치지 않게).
  const shownMemo = activity && nativeMemoOverride?.activityId === activity.id ? nativeMemoOverride.memo : overviewMemo;
  const canEditMemo = !!activity && isActivityOwner && canEditActivityMemo(activity.source) && getRuntimeConfig().publicActivityDetailEnabled === true;
  // 자동 요약이 보일 때만 false — 작성 메모가 없다는 근거로 쓴다(그 외는 보수적으로 작성 메모 취급).
  const shownMemoGenerated = !!activity && nativeMemoOverride?.activityId !== activity.id && shownMemo != null
    && ((resolvedMemo?.authored === false && shownMemo === resolvedMemo.memo) || shownMemo === freshDefaultMemo);
  // 편집 상태는 페이지에 둔다: ActivityOverviewSocial 은 sourceRevision 으로 다시 마운트되므로 그 안에 두면 초안이 사라진다.
  const memoEditor = useNativeMemoEditor({ activityId: activity?.id ?? activityId ?? "", currentMemo: shownMemo, currentMemoAuthored: !shownMemoGenerated,
    onSaved: memo => { if (activity) setNativeMemoOverride({ activityId: activity.id, memo }); } });

  const hasStreams = sampledData.length > 0;
  const runDetail = useRunActivityDetail(activity, profile, serverMetrics.metrics, publicAccess ? null : user?.uid, activityId, user?.isAnonymous === true);
  const runGapSecPerKm = serverMetrics.metrics?.runMetrics?.splitTimeStatus === "native_timer_mismatch"
    ? null : serverMetrics.metrics?.runMetrics?.gapAvgSec ?? null;

  // Detail readiness means committed primary activity content, not lazy analysis/media completion.
  usePageDataTiming("activity", `${activityId}:${user?.uid ?? "guest"}`, loadingActivity || authLoading || overview.loading,
    !!activity && activity.id === activityId, !!activityLoadError || !!overview.error);
  const detailOutcome: JourneyOutcome | null = loadingActivity ? null : activityLoadError ? "error"
    : activityProcessing ? "pending" : !activity?.summary ? "unavailable"
    : activity.deletedAt ? "access_denied" : publicAccess && !publicAccess.session.mapFresh ? null : "success";
  useEffect(() => {
    if (!detailMeasurement || !detailOutcome) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      if (document.visibilityState !== "hidden") detailMeasurement(detailOutcome);
    }); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [detailMeasurement, detailOutcome]);

  if (loadingActivity) {
    // Display only: owner actions require the canonical activity read.
    return <ActivityDetailLoading activity={!authLoading && initialOwnerActivity && initialOwnerActivity.id === activityId
      && initialOwnerActivity.userId === user?.uid ? initialOwnerActivity : undefined} verifiedAt={initialOwnerActivityVerifiedAt} />;
  }

  if (activityLoadError) {
    const isPermissionError = isPermissionDeniedError(activityLoadError);
    const errorView = (
      <div className="max-w-xl mx-auto py-16">
        <ErrorState
          title={isPermissionError ? tCommon("error.permission") : tCommon("error.title")}
          description={isPermissionError ? t("card.noActivity") : tCommon("error.description")}
          // 권한 거부는 로그인하지 않은 사람만 해소할 수 있다(로그인). 로그인한 사람에겐 글자 그대로.
          resolve={isPermissionError && (!user || user.isAnonymous) ? signInResolve : undefined}
          onRetry={() => { restartAnalysisMeasurement(); if (detailRetry) detailRetry(); else retryActivity(); }}
        />
      </div>
    );
    if (publicAccess || !activityId) return errorView;
    return <OwnerDetailReadFallback activityId={activityId} error={activityLoadError} fallback={errorView}>
      {initialDetail => <ActivityPage publicAccess={{ activityId, retryKey: 0, initialDetail, onReady: () => {}, onError: () => {} }} />}
    </OwnerDetailReadFallback>;
  }

  if (activityProcessing) {
    return (
      <ActivityProcessingState
        title={t("card.processingActivity")}
        description={t("card.processingActivityDesc")}
        retryLabel={t("page.retry")}
        onRetry={() => { restartAnalysisMeasurement(); if (detailRetry) detailRetry(); else retryActivity(); }}
      />
    );
  }

  if (!activity?.summary) {
    return (
      <div className="text-center py-16" style={{ color: 'var(--ink-2)' }}>
        <div className="text-[48px] mb-4">🔍</div>
        <p className="text-[length:var(--fs-lg)]">{t("card.noActivity")}</p>
        <Link to="/" className="text-[length:var(--fs-sm)] mt-2 inline-block hover:underline" style={{ color: 'var(--lime)' }}>{t("card.backHome")}</Link>
      </div>
    );
  }

  if ((activity as Activity & { deletedAt?: number | null }).deletedAt) {
    return (
      <DeletedActivityState
        canRestore={isActivityOwner}
        deletedLabel={t("card.deletedActivity")}
        restoreLabel={t("page.restore")}
        backHomeLabel={t("card.backHome")}
        onRestore={handleRestoreActivity}
      />
    );
  }

  const s = activity.summary;
  const latestMetrics = serverMetrics.status === "ready" || serverMetrics.status === "stale" ? serverMetrics.metrics : null;
  const hasCanonicalSensorPresentation = canonicalSummaryMetrics != null;
  const cyclingAnalysis = activeTab === "analysis" && sport === "ride";
  const elevationSuspect = cyclingAnalysis && overview.response?.status === "available"
    && overview.response.presentation.routeLoad?.elevationSuspect === true;
  const powerNeedsPreview = activePowerOverride != null || hasStreamPowerCandidate && !hasCanonicalSensorPresentation;
  const displayedSummary = { ...(hasCanonicalSensorPresentation ? s : selectedSummary ?? s),
    ...(!selectedAnalysis && activity.source === "strava" ? { tss: null, normalizedPower: null, swolf: null } : {}),
    ...(activity.source !== "strava" && latestMetrics && !powerNeedsPreview && latestMetrics.tss !== undefined ? { tss: latestMetrics.tss } : {}) };
  const activityDate = Number.isFinite(activity.startTime) && Number.isFinite(new Date(activity.startTime).getTime())
    ? fitnessDateKeyFor(activity.startTime, fitnessTimeseries?.loadSnapshot?.dateKeyBasis)
    : null;
  const fitnessAtActivity = fitnessTimeseries?.points
    ?.slice()
    .reverse()
    .find((point) => activityDate != null && point.date <= activityDate) ?? null;
  const shareMetric = (label: string, value: number | null | undefined, unit?: string, signed = false): ActivityShareMetric | null => {
    if (value == null || !Number.isFinite(value)) return null;
    const rounded = Math.round(value);
    return { label, value: `${signed && rounded > 0 ? "+" : ""}${rounded}`, unit };
  };
  // Until streams and activity_metrics share a revision fingerprint, any raw power candidate
  // makes saved/server NP and TSS provenance unprovable. Keep trusted stream avg/max only.
  const activityTss = sport === "run" ? serverMetrics.metrics?.streamTrimpTss ?? null : powerNeedsPreview
    ? null
    : serverMetrics.metrics?.tss ?? (providerRecord ? null : s.tss);
  const activityNp = sport !== "ride" || powerNeedsPreview
    ? null
    : serverMetrics.metrics?.np ?? (providerRecord ? null : normalizedPowerValue);

  const sharePerformanceMetrics = [
    shareMetric(`${activity.source === "strava" ? "Orider " : ""}${t(sport === "run" ? "analysis.run.hrLoad" : "page.share.tss")}`, activityTss),
    shareMetric(`${activity.source === "strava" ? "Orider " : ""}${t(activityNp != null ? "page.share.normalizedPower" : sport === "run" ? "stat.runningPower" : "stat.avgPower")}`, activityNp ?? (!powerNeedsPreview && (providerRecord || correctedAverages) ? latestMetrics?.avgPower : avgPowerValue), "W"),
    shareMetric("CTL", fitnessAtActivity?.ctl),
    shareMetric("ATL", fitnessAtActivity?.atl),
    shareMetric("TSB", fitnessAtActivity?.tsb, undefined, true),
    sport === "ride" ? shareMetric(t("page.share.vo2max"), bikePdc?.vo2maxEst) : null,
  ].filter((metric): metric is ActivityShareMetric => metric != null);
  const isStrava = (activity as Activity & { source?: string }).source === "strava";
  const stravaActivityId = getStravaActivityId(activity);
  const stravaActivityUrl = stravaActivityId ? `https://www.strava.com/activities/${stravaActivityId}` : null;
  const activityNickname = author.nickname?.trim() || (isActivityOwner ? profile?.nickname?.trim() || user?.displayName?.trim() : null) || tCommon("label.rider");
  const activityProfileImage = author.profileImage || (user?.uid === activity.userId ? resolveProfilePhotoUrl(profile?.photoURL, user?.photoURL) : null);
  const hasAnalysisRoute = !!streams?.latlng?.length;
  const hasTrack = !!(publicAccess?.routeParts?.length || activity.thumbnailTrack || hasAnalysisRoute || activityIndependentRoute(streams));
  const canCreateFromOwnRoute = isActivityOwner && hasAnalysisRoute && sport !== "swim";
  const canRegisterPublicRoute = !!user && !isActivityOwner && activity.visibility === "everyone" && hasTrack && sport !== "swim";
  const canRideActivityRoute = (isActivityOwner || activity.visibility === "everyone") && sport === "ride" && hasTrack;
  const canShowAiAnalysis = sport === "ride" || sport === "run";
  const showElevation = sport === "ride" || sport === "run";
  const altitude = effectiveStreams?.altitude;
  const hasElevationSamples = Array.isArray(altitude) && altitude.some(value => value != null && Number.isFinite(value));

  // activitySanity 가드 — 비현실 속도 노출 차단용. sport "ride" → discipline "bike".
  const discipline = sport === "ride" ? "bike" : sport === "run" ? "run" : "swim";
  const avgSpeedImplausible = isImplausibleAvgSpeed(providerRecord ? (providerRecord.average_speed ?? NaN) * 3.6 : s.averageSpeed, discipline);
  const maxSpeedImplausible = isImplausibleMaxSpeed(providerRecord ? (providerRecord.max_speed ?? NaN) * 3.6 : s.maxSpeed, discipline);
  // 서버 activity_metrics 가 이동/정지 시간의 정본. 활동 문서의 movingTimeSec/pauseTimeSec 는
  // 같은 문서를 비정규화한 미러라 폴백으로 안전하다. Strava 의 ridingTimeMillis 는 이동시간
  // 성격이므로 총 경과시간은 start/end 차이로 확정한다.
  const movingTimeSec = providerRecord ? providerRecord.moving_time : serverMetrics.metrics?.movingTimeSec ?? s.movingTimeSec;
  const pauseTimeSec = providerRecord ? (providerRecord.elapsed_time != null && providerRecord.moving_time != null
    ? Math.max(0, providerRecord.elapsed_time - providerRecord.moving_time) : null) : serverMetrics.metrics?.pauseTimeSec ?? s.pauseTimeSec;
  const speedDur = resolveDuration({
    stravaRecord: providerRecord,
    ridingTimeMillis: s.ridingTimeMillis,
    elapsedTimeMillis: s.elapsedTimeMillis,
    startTime: activity.startTime,
    endTime: activity.endTime,
    movingTimeSec,
    pauseTimeSec,
  });
  const fallbackAvgKph = resolveAvgSpeedKph(s.distance, speedDur, s.averageSpeed, providerRecord);
  // 요약 스트립도 AnalysisTab 과 같은 서버 정본을 쓴다 — 한 화면에서 값이 갈리지 않도록 (#885 §2).
  const rawStripStats = resolveSummaryStripStats(serverMetrics, {
    summary: displayedSummary,
    stravaRecord: providerRecord,
    avgPowerValue,
    avgSpeedFallbackKph: fallbackAvgKph,
    normalizedPowerValue,
    hasStreamPowerCandidate: powerNeedsPreview,
  });
  const runCadenceUnit = recordedRunCadenceUnit;
  // 역치 페이스는 이 활동을 계산할 때의 스냅샷이 정본이다 — 소유자·뷰어 모두 같은 값을 본다 (P1).
  // 옛 문서에 스냅샷이 없을 때만 소유자는 자기 프로필로 폴백한다(뷰어 프로필은 이 활동과 무관하다).
  const activityThresholdPace = serverMetrics.metrics?.contextSnapshot?.thresholdPace
    ?? serverMetrics.metrics?.runMetrics?.paceZoneAnalysis?.thresholdPaceSecPerKm
    ?? (isActivityOwner ? profile?.thresholdPace ?? null : null);
  const stripStats = sport === "run" ? {
    ...rawStripStats,
    avgCadence: { ...rawStripStats.avgCadence, value: runningCadenceSpm(rawStripStats.avgCadence.value, providerRecord ? "strides_per_minute" : runCadenceUnit) },
  } : rawStripStats;
  const displayAvgKph = stripStats.avgSpeedKph.value ?? fallbackAvgKph;
  const displayAvgImplausible = isImplausibleAvgSpeed(displayAvgKph, discipline);

  // Elevation data from streams
  const elevData = hasStreams
    ? sampledData.map((d) => ({ distance: d.distance, elevation: d.altitude }))
    : [];

  // Build chart overlays from active toggles
  const chartOverlays = buildChartOverlays(availableOverlays, activeOverlays ?? new Set(availableOverlays.map(item => item.key)), sampledData, (label) => t(`overlay.${label}`));

  const hoverPoint = hoverIndex != null ? sampledData[hoverIndex] ?? null : null;

  const activityComments = publicAccess ? authorizedComments.rows : commentsList;
  const fallbackKudos = activity.recentKudos ?? [];
  const shouldUseFallbackKudos = !kudosTouched && (!kudosLoaded || (kudosList.length === 0 && fallbackKudos.length > 0));
  const activityKudos = shouldUseFallbackKudos ? fallbackKudos : kudosList;
  const displayLiked = publicAccess ? publicAccess.session.detail?.viewerHasKudos === true : shouldUseFallbackKudos
    ? !!user && fallbackKudos.some((k) => k.userId === user.uid)
    : liked;

  // Top results: efforts with PR or KOM achievements
  const topResults = segmentEfforts.filter(
    (e) => (e.prRank != null && e.prRank >= 1 && e.prRank <= 3) || (e.komRank != null && e.komRank >= 1 && e.komRank <= 10),
  ).sort((a, b) => (a.prRank ?? 100) - (b.prRank ?? 100));
  const streamUnavailableMessage = loadingStreams || showStreamSpinner
    ? t("page.loadingGps")
    : streamsError ?? t("page.streamsMissing");

  // 스트립과 같은 서버 정본을 쓰고, 서버 문서를 아직 못 읽었으면 "기기 요약" 표식을 붙인다.
  const sensorSub = (base: string | undefined, stat: { provisional: boolean }) => (
    stat.provisional ? [base, t("stat.deviceSummary")].filter(Boolean).join(" · ") : base
  );
  const summarySensorMetrics = ([
    stripStats.avgHr.value != null
      ? {
          label: t("stat.avgHr"),
          value: String(Math.round(stripStats.avgHr.value)),
          unit: "bpm",
          sub: sensorSub(
            stripStats.maxHr.value != null ? `${t("page.max")} ${Math.round(stripStats.maxHr.value)} bpm` : undefined,
            stripStats.avgHr,
          ),
        }
      : null,
    stripStats.avgPower.value != null && (sport === "ride" || sport === "run")
      ? {
          label: t(sport === "run" ? "stat.runningPower" : "stat.avgPower"),
          value: String(Math.round(stripStats.avgPower.value)),
          unit: "W",
          // NP 는 서버 metrics.np 단일 출처 (#885 §3) — 같은 페이지에서 두 출처가 갈리지 않도록.
          sub: sensorSub(
            sport === "ride" && stripStats.np.value != null ? `NP ${Math.round(stripStats.np.value)} W` : undefined,
            stripStats.avgPower,
          ),
        }
      : null,
    stripStats.maxPower.value != null && (sport === "ride" || sport === "run")
      ? {
          label: t("stat.maxPower"),
          value: String(Math.round(stripStats.maxPower.value)),
          unit: "W",
          sub: sensorSub(undefined, stripStats.maxPower),
        }
      : null,
    stripStats.avgCadence.value != null
      ? {
          label: sport === "swim" ? t("stat.avgStroke") : t("stat.avgCadence"),
          value: String(Math.round(stripStats.avgCadence.value)),
          unit: sport === "run" || sport === "swim" ? "spm" : "rpm",
          sub: sensorSub(undefined, stripStats.avgCadence),
        }
      : null,
    stripStats.caloriesKcal.value != null
      ? {
          label: t("stat.calories"),
          value: Math.round(stripStats.caloriesKcal.value).toLocaleString(),
          unit: "kcal",
          sub: sensorSub(undefined, stripStats.caloriesKcal),
        }
      : null,
  ] as (SummarySensorMetric | null)[]).filter((metric): metric is SummarySensorMetric => metric != null);

  const acceptedLoad = overview.response?.status === "available" ? overview.response.presentation.session.load : null;
  const storedAnalysisSummary = latestMetrics ? savedActivitySummary(latestMetrics) : null;
  const storedAverageSpeed = storedAnalysisSummary ? storedAnalysisSummary.averageSpeed : providerRecord
    ? providerRecord.average_speed == null ? null : providerRecord.average_speed * 3.6
    : s.averageSpeed;
  const analysisLoad = serverMetrics.metrics?.tss;
  // 두 화면에 표시하는 정밀도가 다른 경우도 사용자가 보는 차이를 안내한다.
  const differentLoadValues = !activePowerOverride && !analysisTabProps?.suppressServerPowerMetrics
    && (serverMetrics.status === "ready" || serverMetrics.status === "stale") && acceptedLoad != null && Number.isFinite(acceptedLoad)
    && analysisLoad != null && Number.isFinite(analysisLoad) && Math.round(acceptedLoad * 10) / 10 !== Math.round(analysisLoad);

  const secondaryStatsAvailable = hasSecondaryActivityStats({ summary: displayedSummary, stats: stripStats, sport,
    showElevation, runTrainingLoad: providerRecord ? null : serverMetrics.metrics?.streamTrimpTss ?? null });

  const keyStatsStrip = (section: "primary" | "secondary") => (
      <ActivityStatsGrid
        section={section}
        runTrainingLoad={providerRecord ? null : serverMetrics.metrics?.streamTrimpTss ?? null}
        summary={displayedSummary}
        stravaRecord={providerRecord}
        stats={stripStats}
        sport={sport}
        interpretationContext={runDetail.interpretationContext}
        movingTimeSec={movingTimeSec}
        pauseTimeSec={pauseTimeSec}
        elapsedTimeMillis={speedDur.elapsedMs}
        displayAvgKph={displayAvgKph}
        displayAvgImplausible={displayAvgImplausible}
        avgSpeedImplausible={avgSpeedImplausible}
        maxSpeedImplausible={maxSpeedImplausible}
        showElevation={showElevation}
        distVal={m => distVal(m, providerRecord ? 2 : 1)}
        distUnit={distUnit}
        speedVal={speedVal}
        speedUnit={speedUnit}
        elevVal={elevVal}
        elevUnit={elevUnit}
        t={t}
      />
  );

  const summarySection = (
        <div className="activity-detail-summary" hidden={activeTab === "analysis"}>
          {providerRecord && <Text as="p" variant="caption" tone="secondary">{t("sourceMetrics.sourceNotice")}</Text>}
          <Card padding="none" className="activity-detail-primary-stats">{keyStatsStrip("primary")}</Card>
          {secondaryStatsAvailable && <details className="activity-detail-secondary-stats" open={wideStats || secondaryStatsOpen} onToggle={(event) => {
            if (!wideStats) setSecondaryStatsOpen(event.currentTarget.open);
          }}>
            <summary>{t("detail.additionalStats")}<ChevronDown size={ICON_SIZE.md} className="activity-detail-disclosure-chevron" aria-hidden="true" /></summary>
            {keyStatsStrip("secondary")}
          </details>}
        </div>
  );

  const hiddenProviderIds = activity.source === "strava" ? providerPhotos.hiddenIds : NO_HIDDEN_PROVIDER_IDS;
  // 서버가 합친 피드 총수는 숨김 목록과 같은 트랜잭션에서 바뀐다 — 저장 직후 임시 목록을 쓰는 동안은
  // 그 총수가 아직 옛 값이므로 쓰지 않는다.
  const publishedTotalCurrent = !providerPhotos.overriding;
  // 지도 마커·팝업도 숨긴 Strava 사진을 빼고 그린다.
  const mapPhotos = withoutHiddenStreamPhotos(photos, hiddenProviderIds);
  const overviewPhotoCandidates: OverviewPhoto[] = [
    ...(isActivityOwner && activity.source === "orider" && uploadedPhotoState?.identity === uploadedPhotoIdentity ? [] : withoutHiddenProviderPhotos(activityOverviewMedia(photos, publicPhotoInventory.photos ?? publishedContent?.photos), hiddenProviderIds)),
    ...uploadedPhotos.map(photo => ({ ...photo, id: `upload-${photo.id}`, uploadId: photo.id, ownerId: photo.userId })),
  ];
  // Owner uploads carry deletion/location controls; prefer them over the same published preview.
  const overviewPhotos = [...new Map(overviewPhotoCandidates.map(photo => [
    photo.nativePhoto ? `native:${photo.nativePhoto.activityId}:${photo.nativePhoto.photoId}` : photo.id, photo,
  ])).values()];
  // The server stamps ownership on the selection; deleted/foreign photos cannot become the cover.
  const coverSelection = (activity as typeof activity & { nativeCoverPhotoV1?: { userId?: string; photoId?: string | null } }).nativeCoverPhotoV1;
  const coverPhotoId = coverSelection?.userId === activity.userId ? coverSelection.photoId : null;
  const overviewAchievements: OverviewAchievement[] = topResults.length ? topResults.map(effort => ({
    id: String(effort.id), segmentId: String(effort.segment.id), effortId: effort.id,
    name: effort.name, badge: effort.prRank ? effort.prRank === 1 ? "PR" : effort.prRank === 2 ? "2nd" : "3rd" : `KOM ${effort.komRank}`,
    time: formatTime(effort.elapsedTime),
  })) : (activity.topAchievements ?? []).map((result, index) => ({ id: `published-${index}`, segmentId: result.segmentId, name: result.segmentName, badge: result.type, time: result.time }));

  const analysisPresentation = overview.enabled && !overview.loading && overview.response?.status === "available"
    ? overview.response.presentation : undefined;

  return (
    <div className="site-shell activity-detail">
      <RouteInventoryReturn ownerUid={activity.userId} />
      {/* 1. Header (제목) */}
      <Card className="activity-detail-header">
        <div className="activity-detail-identity">
          <Avatar
            name={activityNickname}
            imageUrl={activityProfileImage}
            size={40}
            userId={activity.userId}
          />
          <div className="flex-1 min-w-0">
            <div className="activity-detail-header__name-row flex items-center flex-wrap gap-2 mb-1.5">
              <Link
                to={`/athlete/${activity.userId}`}
                className="font-semibold text-[length:var(--fs-sm)] hover:underline min-w-0 break-words"
                style={{ color: 'var(--ink-1)' }}
              >
                {activityNickname}
              </Link>
              {isStrava ? (
                <svg className="w-4 h-4 text-[#FC4C02]" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" />
                </svg>
              ) : (
                <img src="/favicon.svg?v=20261215" alt="Orider" className="w-4 h-4" />
              )}
              <span
                className="inline-flex items-center gap-1 text-[length:var(--fs-sm)] px-1.5 py-0.5 rounded-[var(--r-sm)] font-medium"
                style={{ background: 'var(--surface-2)', color: 'var(--ink-1)' }}
                title={tCommon(getSportLabelKey(activity.type))}
              >
                {sport !== "other" && <SportIcon sport={sport === "ride" ? "bike" : sport} size={ICON_SIZE.sm} />}{tCommon(getSportLabelKey(activity.type))}
                {/* Virtual* 종목은 라벨이 이미 "가상 …" 이라 실내 표기를 덧붙이지 않는다. */}
                {isIndoorActivity(activity) && !isVirtualActivityType(activity.type) && (
                  <span style={{ color: 'var(--ink-3)' }}>· {tCommon("sport.indoor")}</span>
                )}
              </span>
              <ActivityVisibilityBadge value={activity.visibility} />
              {hasAnalysisRoute && (
                <span className="text-[length:var(--fs-xs)] px-1.5 py-0.5 rounded-[var(--r-sm)] font-medium" style={{ background: 'color-mix(in srgb, var(--lime) 15%, transparent)', color: 'var(--lime)' }}>GPS</span>
              )}
              {(avgSpeedImplausible || displayAvgImplausible || maxSpeedImplausible) && (
                <span
                  className="text-[length:var(--fs-xs)] px-1.5 py-0.5 rounded-[var(--r-sm)] font-medium border"
                  style={{ background: 'var(--bg-3)', color: 'var(--amber)', borderColor: 'var(--amber)' }}
                  title={t("stat.dataWarningTooltip")}
                >
                  {t("stat.dataWarning")}
                </span>
              )}
            </div>
            {editingDescription ? (
              <input type="text" value={descriptionText} onChange={e => setDescriptionText(e.target.value)}
                onBlur={handleSaveDescription}
                onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); handleSaveDescription(); } if (e.key === "Escape") setEditingDescription(false); }}
                autoFocus className="ds-text ds-text--title bg-transparent outline-none w-full" style={{ borderBottom: "2px solid var(--lime)" }} />
            ) : isActivityOwner ? (
              <button type="button" className="group block max-w-full text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lime)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-0)]"
                onClick={() => { setDescriptionText(activity.description || ""); setEditingDescription(true); }} aria-label={t("page.editTitleAria")}>
                <Text as="h1" variant="title">{activity.description || tCommon(getSportLabelKey(activity.type))}
                  <svg className="inline-block w-4 h-4 ml-1.5 text-[var(--ink-3)] group-hover:text-[var(--lime)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                </Text>
              </button>
            ) : <Text data-testid="D1-0" as="h1" variant="title">{activity.description || tCommon(getSportLabelKey(activity.type))}</Text>}
            <div className="flex flex-col items-start gap-2 mt-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <span className="text-[length:var(--fs-sm)]" style={{ color: 'var(--ink-2)', wordBreak: "keep-all", lineHeight: 1.5 }}>{formatFullDate(activity.startTime)}</span>
            </div>

          </div>
        </div>
        <IconButton
          className="activity-detail-header__menu"
          aria-label={t("page.management.title")}
          title={t("page.management.title")}
          aria-haspopup="dialog"
          aria-expanded={openManagementScope === managementScope}
          onClick={() => setOpenManagementScope(managementScope)}
          icon={<Menu size={ICON_SIZE.lg} aria-hidden="true" />}
        />
      </Card>

      <ActivityManagementModal key={managementScope}
        open={openManagementScope === managementScope} activityId={activity.id} visibility={activity.visibility}
        canManage={isActivityOwner}
        stravaActivityUrl={isStrava ? stravaActivityUrl : null}
        shareAction={
          <div data-testid="D1-7">
            <ActivityShareButton
              menuItem
              card={{
                title: activity.description || tCommon(getSportLabelKey(activity.type)),
                athlete: activityNickname,
                sport: tCommon(getSportLabelKey(activity.type)),
                date: formatFullDate(activity.startTime),
                distance: stripStats.distanceM.value != null ? `${distVal(stripStats.distanceM.value, providerRecord ? 2 : 1)} ${distUnit}` : "—",
                duration: Number.isFinite(speedDur.displayMs) ? formatDuration(speedDur.displayMs) : "—",
                elevation: stripStats.elevationGainM.value != null ? `${elevVal(stripStats.elevationGainM.value)} ${elevUnit}` : "—",
                distanceLabel: t("stat.distance"),
                durationLabel: t(speedDur.usingMoving ? "stat.movingTime" : "stat.elapsedTime"),
                elevationLabel: t("stat.elev"),
                elevationProfileLabel: t("page.share.elevationProfile"),
                performanceLabel: t("page.share.performanceLabel"),
                footer: t("page.share.footer"),
                backgroundImageUrl: undefined,
                includeRouteImage: false,
                performanceMetrics: sharePerformanceMetrics,
                elevationProfile: streams?.altitude?.length && streams.altitude.length >= 2 ? elevData : [],
                weather: activity.weather,
              }}
              filename={`orider-activity-${activity.id}.png`}
              url={window.location.href}
              activityId={activity.id}
              visibility={activity.visibility}
              shareContext={user} shareRevision={sourceRevision ?? undefined}
              resolvePublicMap={async () => {
                const viewer = user;
                if (photoServices.auth.currentUser !== viewer) throw new Error("account_changed");
                const client = publicAccess?.session.client ?? createPublicActivityClient(photoServices);
                const fresh = await client.load(activity.id);
                const map = fresh.activity.visibility === "everyone" ? fresh.mapPreview : null;
                return { encodedPolyline: map?.encodedPolyline ?? null, imageUrl: map?.imageUrl ?? null,
                  revision: JSON.stringify([fresh.activity.activityRevision, fresh.activity.visibility, map]) };
              }}
              onFeedback={showToast}
            />
            {activity.visibility !== "everyone" && (
              <span className="ml-2 text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>
                {t("page.share.routeHidden")}
              </span>
            )}
          </div>
        }
        onClose={() => setOpenManagementScope(null)}
        onExport={() => { setOpenManagementScope(null); setShowExport(true); if (!streamsSignInRequired) requestStreams(); }}
        onDelete={() => { setOpenManagementScope(null); void handleDeleteActivity(); }}
        onVisibilityChange={handleVisibilityChange}
      />

      {/* ── 탭 네비게이션 ── */}
      <div className="activity-detail-navigation" ref={activityNavigationRef}>
        {/* HIG 세그먼트 컨트롤 — 검은 알약 대신 회색 바탕 위 흰 선택 항목. */}
        <ToggleControls variant="axis" className="activity-detail-tabs" role="tablist" aria-label={t("detail.navigation")} onKeyDown={(event) => {
          const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const index = tabs.indexOf(event.target as HTMLButtonElement);
          if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
          tabs[next]?.focus({ preventScroll: true });
          tabs[next]?.click();
        }}>
          {[
            { id: "overview" },
            { id: "analysis" },
            { id: "segments" },
            ...(isActivityOwner ? [{ id: "compare" }] : []),
          ].map(({ id }) => <ToggleButton key={id} id={`activity-tab-${id}`} data-testid="D1-T" role="tab"
            selected={activeTab === id} aria-controls="activity-tab-panel" tabIndex={activeTab === id ? 0 : -1}
            onClick={() => { pendingPeakLocation.current = null; pendingLap.current = null; setActiveTab(id); }}>
            {t(`tab.${id}`)}
            {id === "segments" && (segmentEfforts.length || activity.segmentEffortCount) > 0 && <span className="activity-detail-tab-count" aria-hidden="true">{segmentEfforts.length || activity.segmentEffortCount}</span>}
          </ToggleButton>)}
        </ToggleControls>
      </div>
      {mobileReading && activeTab === "overview" && <section className="activity-mobile-records" aria-label={t("detail.keyRecords")}>
        <Text as="h2" variant="subtitle">{t("detail.keyRecords")}</Text>{summarySection}
      </section>}
      {activeTab === "overview" && <ActivityOverviewSocial key={`${activity.id}:${user?.uid ?? "guest"}:${sourceRevision}`} activityId={activity.id} prioritizeResults={mobileReading}
        memo={shownMemo}
        renderMemo={canEditMemo ? view => <NativeActivityMemoEditorView editor={memoEditor}>{view}</NativeActivityMemoEditorView> : undefined} memoGeneratedAt={nativeMemoOverride?.activityId !== activity.id && !providerRecord && resolvedMemo?.authored === false ? activity.defaultSummaryV1?.generatedAt : undefined} memoMono={nativeMemoOverride?.activityId !== activity.id && resolvedMemo?.authored === false} memoLoading={!overviewMemo && overview.loading} memoError={!overviewMemo && overview.error}
        photosKnown={!!streams || !!publishedContent || typeof activity.photoCount === "number"} memoTruncated={publishedContent?.memoTruncated} photos={overviewPhotos}
        totalPhotos={activity.source === "orider"
          ? Math.max(overviewPhotos.length, publishedContent?.totalPhotoCount ?? activity.photoCount ?? 0)
          : stravaOverviewPhotoTotal({ overviewCount: overviewPhotos.length, streamPhotoIds: photos.map(photo => String(photo.id)),
            stravaPhotoCount: activity.photoCount, hiddenIds: hiddenProviderIds, uploadedCount: uploadedPhotoState?.identity === uploadedPhotoIdentity ? uploadedPhotos.length : null,
            publishedTotal: publishedTotalCurrent ? publishedContent?.totalPhotoCount : undefined })}
        onHideProviderPhoto={isActivityOwner && activity.source === "strava" ? id => { void providerPhotos.change([id], true); } : undefined}
        hiddenProviderCount={isActivityOwner ? hiddenProviderIds.length : 0} providerPhotoBusy={providerPhotos.busy}
        onRestoreProviderPhotos={isActivityOwner && hiddenProviderIds.length ? () => { void providerPhotos.change(hiddenProviderIds.slice(0, 50), false); } : undefined}
        companions={visibleCoRiders} achievements={overviewAchievements}
        coverPhotoId={activity.source === "orider" ? coverPhotoId : null} coverReceipt={ownerReceipt} canChooseCover={activity.source === "orider"} owner={isActivityOwner} viewerId={user?.uid} uploading={photoUploading} canUpload={uploadedPhotos.length < MAX_PHOTOS}
        loadingPhotos={publicAccess ? publicPhotoInventory.busy : loadingStreams || showStreamSpinner} photoError={publicAccess ? publicPhotoInventory.failed ? t("publicDetail.photosFailed") : null : (activity.photoCount ?? 0) > overviewPhotos.length ? streamsError : null} canLoadPhotos={publicAccess ? publicPhotoInventory.canLoad : !streamsSignInRequired}
        onSignIn={streamsSignInRequired ? () => { void signIn(); } : undefined} onLoadPhotos={() => { if (publicAccess) { void publicPhotoInventory.load(); return; } if (streamsError) void retryStreams(); else requestStreams(); }} onUpload={() => photoInputRef.current?.click()}
        onDelete={id => { const photo = uploadedPhotos.find(item => item.id === id); if (photo) void handleDeletePhoto(photo); }}
        onLocate={location => { locatePhoto(location); document.getElementById("activity-route-map")?.scrollIntoView({ behavior: "smooth" }); }}
        onShowResults={() => setActiveTab("segments")} />}
      {activeTab === "analysis" && <header className="activity-analysis-intro">
        <div><Text as="h2" variant="title">{t("detail.analysis.title")}</Text><Text as="p" variant="bodySmall" tone="secondary">{t("analysisReading.intro")}</Text></div>
        {/* 저장된 분석·새 분석 — 제목 줄 오른쪽 아이콘, 누르면 제목 바로 아래 패널 */}
        <ActivityReanalysisControl canReanalyze={isActivityOwner || (!!publicAccess && !!user && !user.isAnonymous && user.uid === activity.userId)} onAccessRevoked={publicAccess?.model.onAccessRevoked} activityId={activity.id} selectedRevision={selectedAnalysis?.revisionId} onSelect={selectSavedAnalysis} collapsible />
        <nav aria-label={t("analysisReading.navigation")} className="activity-analysis-navigation">
          <a href="#activity-tab-panel">{t("detail.analysisTopics.training")}</a>
          {sport === "ride" && overview.response?.status === "available" && <>
            {!!overview.response.presentation.zones?.length && <a href="#analysis-topic-intensity">{t("analysisReading.intensity")}</a>}
            {!!overview.response.presentation.powerFingerprint?.length && <a href="#analysis-topic-records">{t("analysisReading.power")}</a>}
          </>}
          <a href="#activity-route-map" onClick={() => setAnalysisExploreOpen(true)}>{t("analysisReading.explore")}</a>
        </nav>
      </header>}
      {activeTab === "analysis" && sport === "ride" && <ActivityAnalysisSummary
        presentation={analysisPresentation} isOwner={isActivityOwner}
        serverMetrics={powerPreview ? undefined : serverMetrics}
        averageHeartRate={suppressServerHeartRateMetrics ? null : storedAnalysisSummary ? storedAnalysisSummary.averageHeartRate : providerRecord ? providerRecord.average_heartrate : s.averageHeartRate}
        averageCadence={suppressServerCadenceMetrics ? null : storedAnalysisSummary ? storedAnalysisSummary.averageCadence : providerRecord ? providerRecord.average_cadence : s.averageCadence}
        averageSpeed={storedAverageSpeed != null && Number.isFinite(storedAverageSpeed) && !isImplausibleAvgSpeed(storedAverageSpeed, discipline) ? speedVal(storedAverageSpeed) : undefined} speedUnit={speedUnit}
        distance={analysisPresentation?.session.distanceKm != null ? distVal(analysisPresentation.session.distanceKm * 1000) : undefined} distanceUnit={distUnit}
        workKj={activePowerOverride || suppressServerPowerMetrics ? null : latestMetrics?.workKj}
      />}
      {activeTab === "analysis" && sport === "ride" && <div className="activity-analysis-exploration-toggle" data-testid="K22-8">
        <Button variant="outline" aria-expanded={analysisExploreOpen} aria-controls="activity-analysis-exploration" onClick={() => setAnalysisExploreOpen(value => !value)}>{t("analysisReading.exploration")}<ChevronDown size={ICON_SIZE.md} aria-hidden="true" /></Button>
        <Text as="p" variant="caption" tone="tertiary">{t("analysisReading.explorationHint")}</Text>
        {!selectedAnalysis && <ActivityRouteReadiness state={serverMetrics} owner={isActivityOwner} hasRoute={publicAccess ? !!(publicAccess.routeParts?.length || activity.thumbnailTrack) : hasTrack} />}
      </div>}
      {elevationSuspect && (!analysisExploreOpen || !hasElevationSamples || elevData.length === 0) && <Text as="p" variant="caption" tone="secondary" className="activity-analysis-exploration-toggle">{t("analysisChart.elevationSuspect")}</Text>}
      <div id="activity-analysis-exploration" hidden={cyclingAnalysis && !analysisExploreOpen} className="activity-detail-hero" data-analysis={activeTab === "analysis"} data-reading-width={cyclingAnalysis || undefined} data-testid="activity-detail-hero">
      <div id="activity-route-map" className="activity-detail-map relative" data-testid="D1-1" ref={runLocationAnchor} tabIndex={hasTrack ? -1 : undefined} role={hasTrack ? "region" : undefined} aria-label={hasTrack ? t("segments.mapRegion") : undefined}>
      {selectedMapSegment && <div className="activity-detail-segment-map-selection">
        <p role="status">{t("segments.selectedOnMap", { name: selectedMapSegment.name })}</p>
        {segmentMapSelection?.requestId !== undefined && <Button variant="outline" size="sm" onClick={returnToSegment}>{t("segments.returnToSegment")}</Button>}
      </div>}
      {(activeTab !== "analysis" || sport !== "ride" || analysisExploreOpen || explorationMounted) && <ActivityMediaPanel key={moderationScope}
        routeVisible={cyclingAnalysis ? analysisExploreOpen : undefined}
        allowOwnerPreview={!publicAccess}
        publicRouteParts={publicAccess?.routeParts}
        activity={activity}
        streams={streams}
        sport={sport}
        hasTrack={hasTrack}
        routeLookup={activeTab === "overview" && !hasTrack && !streams && !selectedAnalysis && !streamsSignInRequired && sport !== "swim" && !isIndoorActivity(activity)
          ? { state: loadingStreams || showStreamSpinner ? "loading" : streamsError ? "error" : "idle",
            onLoad: () => { if (streamsError) void retryStreams(); else requestStreams(); } } : undefined}
        summary={s}
        markerPosition={markerPosition}
        hoveredSegment={activeTab === "analysis" && visualRange ? null : highlightedSegment}
        selectedSegmentRange={selectedMapSegment && segmentMapSelection?.requestId !== undefined ? { ...selectedMapSegment, requestId: segmentMapSelection.requestId } : null}
        selectedRunRange={activeTab === "analysis" && visualRange ? visualRouteRange ?? undefined : rangeSelection.selection ? rangeSelection.routeRange : runSplitLocation?.routeRange ?? peakLocation?.routeRange}
        photos={mapPhotos}
        uploadedPhotos={uploadedPhotos}
        medalLayer={medalLayer}
        openMapRequest={mapOpenRequest?.scope === moderationScope ? mapOpenRequest.request : undefined}
        requestMedalStreams={activeTab === "overview" && (isActivityOwner || publicAccess) && hasTrack && !selectedAnalysis && (activity.segmentEffortCount ?? 0) > 0
          && !(streams || loadingStreams || streamsError || streamsSignInRequired) ? requestStreams : undefined}
        flyToPosition={flyToPosition}
        t={t}
      />}
      {isActivityOwner && activeTab === "overview" && activity.thumbnailTrack && activity.mapImageUrl && <Card>
        <ActivityMapThumbnailReplaceControl key={moderationScope} activityId={activity.id} polyline={activity.thumbnailTrack}
          segmentEffortCount={activity.segmentEffortCount} contentRevision={activity.contentRevision} contentSelectedRevision={activity.contentSelectedRevision} />
      </Card>}
      </div>

      {activeTab === "analysis" && <div className="activity-detail-chart-workspace" aria-label={t("detail.chartsTitle")}>
      {streamsSignInRequired && !streams && <ActivityAnalysisSignInCard onSignIn={() => { void signIn(); }} />}
      {streams && !streamsSignInRequired && !streamsError && !loadingStreams && !showStreamSpinner && (!showElevation || elevData.length === 0) && (
        <Card><Text as="p" variant="bodyMedium" tone="secondary">{t("page.chartsUnavailable")}</Text></Card>
      )}

      {/* 분석 (고도 & 성능 차트) — 수영/기타는 고도 차트 숨김 */}
      {(showStreamSpinner || loadingStreams) && (
        <Card padding="none" style={{ padding: 'var(--space-5)' }}>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("detail.chartsTitle")}</h3>
          <div className="activity-detail-loading" role="status" aria-live="polite">
            <div className="flex items-center gap-2 text-[length:var(--fs-sm)]" style={{ color: 'var(--ink-3)' }}>
              <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              {t("detail.loadingData")}
            </div>
          </div>
        </Card>
      )}
      {showElevation && elevData.length > 0 && (
        <div ref={analysisRangeAnchor} tabIndex={-1} role="region" aria-label={t("detail.chartsTitle")}><ActivityPerformanceCharts embedded analysisStyle canonicalSummary={!!providerRecord || hasCanonicalSensorPresentation} elevationSuspect={elevationSuspect} powerPreview={activePowerOverride != null}
          chartIdentity={visualIdentity} rawStreams={effectiveStreams} sensorSelectionContext={sensorSelectionContext}
          selectedElapsedRange={rangeSelection.selection} rawElapsedAxis={rangeSelection.axis} sourceIndices={sourceIndices}
          visualRange={visualRange} onVisualRangeChange={setVisualRange} hoverIndex={hoverIndex} segments={chartSegments}
          hasElevation={hasElevationSamples}
          elevData={elevData} availableOverlays={availableOverlays} activeOverlays={activeOverlays ?? new Set(availableOverlays.map(item => item.key))}
          focusedOverlayKey={focusedOverlayKey} toggleOverlay={toggleOverlay} chartOverlays={chartOverlays}
          hoverPoint={hoverPoint} summaryStats={summaryStats} sport={sport} recordedRunCadenceUnit={recordedRunCadenceUnit}
          elapsedAxisSec={rangeSelection.sampledAxis ?? undefined} xAxis={visualAxis}
          axisControls={<ActivityChartAxisControls compact axis={visualAxis} distanceAvailable={rangeSelection.distanceAvailable} elapsedAvailable={!!rangeSelection.sampledAxis} onChange={axis => {
            setVisualState({ identity: visualIdentity, axis, range: visualRange }); setHoverIndex(null);
          }} />}
          rangeAnalysis={activity?.id ? <>{/* 그래프가 있는 분석 탭은 구간 시작·끝을 그래프에만 표시한다 — 시간 입력 칸은 두지 않는다(드래그로 선택). */}<ActivityRangeAnalysisPanel callableEnabled={getRuntimeConfig().activityAnalysisExpansionEnabled === true} activityId={rangeSelection.analysisActivityId ?? activity.id} sport={sport} selection={rangeSelection} previewActive={activePowerOverride != null} /></> : null}
          range={rangeSelection.selection ? rangeSelection.chartRange : [0, sampledData.length - 1]}
          onRangeChange={rangeSelection.enabled && rangeSelection.sampledAxis && rangeSelection.selection && !visualRange ? rangeSelection.selectChart : undefined}
          onHoverIndex={handleElevHover} chartHighlightRange={chartHighlightRange}
          metrics={serverMetrics.metrics} powerSource={streamSensorSummary?.powerSource} recording={cyclingAnalysis && !selectedAnalysis ? { activity, state: serverMetrics } : undefined}
        /></div>
      )}

      {/* Streams error */}
      {!streamsSignInRequired && !hasStreams && !loadingStreams && !showStreamSpinner && streamsError && (
        <Card padding="none" style={{ padding: 'var(--space-5)' }}>
          <div className="text-center text-[length:var(--fs-sm)]" style={{ color: 'var(--ink-2)' }}>
            <p>{streamsError}</p>
            <button
              onClick={() => { restartAnalysisMeasurement(); void retryStreams(); }}
              className="mt-2 font-medium hover:underline" style={{ color: 'var(--lime)' }}
            >
              {t("page.retry")}
            </button>
          </div>
        </Card>
      )}
      </div>}

        {!mobileReading || activeTab !== "overview" ? summarySection : null}

      </div>
      <div id="activity-tab-panel" role="tabpanel" aria-labelledby={`activity-tab-${activeTab}`} tabIndex={0} className="activity-detail-panel">
      {activeTab !== "overview" && activeTab !== "analysis" && <div className="activity-detail-section-heading">
        <div><Text as="h2" variant="title">{t(`detail.${activeTab}.title`)}</Text>
          <Text as="p" variant="bodyMedium" tone="secondary">{t(`detail.${activeTab}.description`)}</Text></div>
      </div>}

      {unlinkedLapIdentity === rangeSelection.identity && rangeSelection.ownerUid && <Text as="p" variant="bodyMedium" tone="secondary" role="status">{t("analysis.lap.locationUnavailable")}</Text>}

      {/* ── 스플릿 탭 (러닝 전용) ── */}
      {activeTab === "segments" && sport === "run" && streams && (
        <RunLeftCards cadenceUnit={runCadenceUnit} streams={streams} thresholdPaceSecPerKm={activityThresholdPace} hrZoneSec={serverMetrics.metrics?.hrZoneSec} />
      )}

      {/* ── 랩 탭 ── */}
      {activeTab === "segments" && ((analysisTabProps?.analysisSummary?.laps ?? streams?.laps)?.length ?? 0) > 0 && (
        <Card padding="none" style={{ padding: 'var(--space-5)' }}>
          {!analysisTabProps?.analysisSummary && sport !== "run" && <h3 className="text-[length:var(--fs-md)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>
            {sport === "swim" ? t("page.swim.setAnalysis") : t("page.lapAnalysis")}
          </h3>}
          {analysisTabProps?.analysisSummary ? (
            <AnalysisLapTable laps={analysisTabProps.analysisSummary.laps} ftp={serverMetrics.metrics?.contextSnapshot?.ftp ?? null} sport={sport} onSelectLap={!selectedAnalysis && !hasPublicRouteParts && rangeSelection.ownerUid ? selectLap : undefined} canSelectLap={canSelectLap} />
          ) : streams?.laps ? sport === "run" ? <AnalysisLapTable laps={streams.laps} ftp={null} sport={sport} onSelectLap={!selectedAnalysis && !hasPublicRouteParts && rangeSelection.ownerUid ? selectLap : undefined} canSelectLap={canSelectLap} /> : <LapTable laps={streams.laps} onSelectLap={!selectedAnalysis && !hasPublicRouteParts && rangeSelection.ownerUid ? selectLap : undefined} canSelectLap={canSelectLap} /> : null}
        </Card>
      )}

      <Modal open={showExport} onClose={() => setShowExport(false)} title={t("tab.export")} maxWidth="max-w-3xl">
        <div>
        {streams ? <ExportTab activity={activity} streams={streams} resolveCurrentStreams={publicAccess ? async () => {
          const result = await publicAccess.session.client.streams(activity.id);
          if (result.state !== "available" || !result.streams) throw new Error("STREAMS_MISSING");
          return result.streams;
        } : undefined} /> : streamsSignInRequired ? <ActivityAnalysisSignInCard onSignIn={() => { void signIn(); }} /> : <StreamUnavailableCard title={t("page.exportUnavailableTitle")} message={streamUnavailableMessage} onRetry={() => { void retryStreams(); }} retryLabel={t("page.retry")} />}
        </div>
      </Modal>
      <input ref={photoInputRef} type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
      {activeTab === "compare" && isActivityOwner && <ActivityGrowthPanel activity={activity} metrics={rawServerMetrics.metrics} currentMetricsStatus={rawServerMetrics.status} isOwner={isActivityOwner} comparisonOnly />}

      {activeTab === "overview" && <div data-testid="D1-2" className="space-y-4">

      {/* ── 6. 좋아요 & 댓글 ── */}
      <section data-testid="D1-6">{publicAccess?.session.mutationError && <Text role="alert">{t("publicDetail.commentsFailed")}</Text>}<KudosCommentsCard
        user={user}
        profile={profile}
        liked={displayLiked}
        kudos={activityKudos}
        kudosCount={publicAccess ? activity.kudosCount : user ? activityKudos.length : activity.kudosCount}
        comments={activityComments}
        commentCount={publicAccess ? activity.commentCount : user ? activityComments.length : activity.commentCount}
        commentText={publicAccess ? publicAccess.session.text : commentText}
        setCommentText={publicAccess ? publicAccess.session.setText : setCommentText}
        kudosBusy={publicAccess?.session.busy ?? false}
        submitting={publicAccess ? publicAccess.session.busy : submitting}
        editingCommentId={editingCommentId}
        setEditingCommentId={setEditingCommentId}
        editingText={editingText}
        setEditingText={setEditingText}
        onToggleKudos={handleToggleKudos}
        onSubmitComment={handleSubmitComment}
        onDeleteComment={handleDeleteComment}
        onSaveEditComment={handleSaveEditComment}
        onSignIn={() => { void signIn(); }}
        activityOwnerId={activity.userId}
        hiddenComments={hiddenComments}
        moderationBusy={moderationBusy}
        onReportComment={handleReportComment}
        onSetCommentHidden={handleSetCommentHidden}
        formatTimeAgo={timeAgo}
      />{publicAccess && (authorizedComments.canLoad || authorizedComments.failed) && <Button disabled={authorizedComments.busy} onClick={() => { void authorizedComments.load(); }}>{t(authorizedComments.failed ? "page.retry" : "publicDetail.moreComments")}</Button>}</section>

      {/* AI 활동 분석 — 실외는 경로, 실내/가상은 파워·심박·거리 스트림으로 분석 가능. */}
      {canShowAiAnalysis && (
        <AiRideAnalysisCard
          activityId={activityId ?? null}
          enabled={canShowAiAnalysis}
          sport={sport}
          isActivityOwner={isActivityOwner}
          summaryPreview={activity.aiSummaryPreview}
          summaryPreviewEn={activity.aiSummaryPreview_en}
        />
      )}

      </div>}

      <div className="activity-detail-analysis-content space-y-6" data-testid="activity-analysis-content" hidden={activeTab !== "analysis"}>
      {activeTab === "analysis" && <>

      {/* 러닝 인트로 — 기록 갱신 축하 + 쉬운 말 해석 요약 (§3.4a, §1) */}
      <RunActivityIntro detail={runDetail} activityId={activityId} gapSecPerKm={runGapSecPerKm} />

      {sport === "ride" ? <ActivityAnalysisBody intensityRoute={{ id: activity.id, userId: activity.userId, thumbnailTrack: activity.thumbnailTrack, parts: publicAccess?.routeParts }}
        summaryOutside showAveragePower={correctedAverages?.averagePower != null} overview={overview} isOwner={isActivityOwner} preview={activePowerOverride != null}
        ftpW={serverMetrics.metrics?.contextSnapshot?.ftp ?? null} totalCalories={providerRecord ? latestMetrics?.caloriesKcal ?? null : stripStats.caloriesKcal.value}
        storedLoad={!activePowerOverride && !analysisTabProps?.suppressServerPowerMetrics && (serverMetrics.status === "ready" || serverMetrics.status === "stale") ? serverMetrics.metrics?.tss ?? null : null}
        sharedStats={providerRecord ? { averagePower: latestMetrics?.avgPower ?? null, averageCadence: latestMetrics?.avgCadence ?? null, averageHeartRate: latestMetrics?.avgHr ?? null, maxHeartRate: latestMetrics?.maxHr ?? null } : { averagePower: stripStats.avgPower.value, averageCadence: stripStats.avgCadence.value, averageHeartRate: stripStats.avgHr.value, maxHeartRate: stripStats.maxHr.value }}
        serverMetrics={serverMetrics}
        analysisProps={analysisTabProps ? { ...analysisTabProps, onSignIn: () => { void signIn(); } } : null}
        timeline={null}
        provenance={differentLoadValues ? <Text as="p" variant="caption" tone="secondary">{t("detail.loadValuesDescription")}{serverMetrics.status === "stale" ? ` · ${t("detail.previousAnalysisValue")}` : ""}</Text> : null}
        benchmark={isActivityOwner && shareDiscipline === "bike" ? <>
      {activeTab === "analysis" && activity?.id && <ActivityPersonalBenchmark activityId={activity.id}
        ownerUid={isActivityOwner ? user?.uid : null} sport={shareDiscipline ?? "other"}
        metrics={activePowerOverride || analysisTabProps?.suppressServerPowerMetrics ? null : serverMetrics.metrics}
        suppliedPdcState={bikePdcState} embedded /> }        </> : null}
        peakInspector={<>

      {(visiblePeakEfforts(serverMetrics.metrics, activePowerOverride != null || analysisTabProps?.suppressServerPowerMetrics === true).length > 0 || twentyMinuteEffort(serverMetrics.metrics, activePowerOverride != null || analysisTabProps?.suppressServerPowerMetrics === true)) && sport === "ride" && activity?.id && <ActivityPeakEffortInspector
        activityId={activity.id} metrics={serverMetrics.metrics}
        invalidated={activePowerOverride != null || analysisTabProps?.suppressServerPowerMetrics === true}
        suppressHeartRate={analysisTabProps?.suppressServerHeartRateMetrics} suppressCadence={analysisTabProps?.suppressServerCadenceMetrics}
        onSelectTwentyMinute={selectedAnalysis ? undefined : range => {
          if (!rangeSelection.ownerUid || rangeSelection.sourceLocked) return;
          setPeakSelection({ activityId, peak: null });
          setAnalysisExploreOpen(true);
          rangeSelection.selectAndEnable(range);
          setVisualState({ identity: visualIdentity, axis: "elapsed", range: null });
          requestAnimationFrame(() => {
            analysisRangeAnchor.current?.focus({ preventScroll: true });
            analysisRangeAnchor.current?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
          });
          if (!streams) requestStreams();
        }}
        onLocate={selectedAnalysis || hasPublicRouteParts ? undefined : locatePeak} locating={loadingStreams && selectedPeak != null}
        locationUnavailable={!!streams && selectedPeak != null && !peakLocation} /> }        </>}
        powerControls={isActivityOwner && (canRecalculateVirtualPowerPreview || activePowerOverride) ? <div className="activity-analysis-power-controls">
          {/* 제목 옆 작은 재계산 아이콘, 되돌리기는 미리보기가 적용됐을 때만 */}
          <Text as="h3" variant="bodyMedium" weight={600}>{t("page.vp.heading")}</Text>
          {canRecalculateVirtualPowerPreview && <IconButton variant="ghost" size="sm" icon={<RefreshCw size={ICON_SIZE.sm} />} aria-label={t("page.vp.recalcBtn")} title={t("page.vp.recalcBtn")} onClick={recalculateVirtualPowerPreview} />}
          {activePowerOverride && <Button variant="ghost" size="sm" onClick={revertVirtualPowerPreview}>{t("page.vp.revertBtn")}</Button>}
        </div> : null}
        sensorFallback={<>
      {activeTab === "analysis" && summarySensorMetrics.length > 0 && !hasAnalysisStreams && (
        <div className="space-y-4">
          <SummarySensorFallbackCard
            title={t(providerRecord ? "sourceMetrics.sensorSummary" : "page.summarySensorTitle")}
            description={t(streamsSignInRequired ? "page.summarySensorSignInDesc" : "page.summarySensorDesc")}
            metrics={summarySensorMetrics}
          />
        </div>
      )}
        </>}
      /> : <>
      <ActivityOverviewSummary integrated overview={overview} preview={activePowerOverride != null} isOwner={isActivityOwner} ftpW={serverMetrics.metrics?.contextSnapshot?.ftp ?? null} />

      {activeTab === "analysis" && differentLoadValues && <Card data-testid="activity-load-provenance" role="note" aria-label={t("detail.loadValuesTitle")}>
        <Text as="h3" variant="bodyMedium" weight={600}>{t("detail.loadValuesTitle")}</Text>
        <Text as="p" variant="bodyMedium" mono style={{ marginTop: "var(--space-2)" }}>{t("detail.loadValues", { accepted: Math.round(acceptedLoad! * 10) / 10, analysis: Math.round(analysisLoad!) })}</Text>
        <Text as="p" variant="bodySmall" tone="secondary" style={{ marginTop: "var(--space-2)" }}>{t("detail.loadValuesDescription")}</Text>
        {serverMetrics.status === "stale" && <Text as="p" variant="bodySmall" tone="warning" style={{ marginTop: "var(--space-2)" }}>{t("detail.previousAnalysisValue")}</Text>}
      </Card>}

      {/* 러닝/수영 전용 상세 — 기존 공개·센서 조건 유지 */}
      {sport === "run" && streams && <RunLeftCards cadenceUnit={runCadenceUnit} streams={streams} thresholdPaceSecPerKm={activityThresholdPace} hrZoneSec={serverMetrics.metrics?.hrZoneSec} />}
      {sport === "swim" && streams && <SwimLeftCards streams={streams} />}

      {(sport === "run" || sport === "swim") && (
      <div className="space-y-4">
      {sport === "run" && (
        <RunRightCards
          avgSpeedKph={stripStats.avgSpeedKph.value}
          hrLoad={serverMetrics.metrics?.streamTrimpTss ?? null}
          gapSecPerKm={runGapSecPerKm}
          summary={displayedSummary}
          activity={activity}
          metricsWeather={serverMetrics.metrics?.weather}
          metricsStatus={serverMetrics.status}
        />
      )}
      {sport === "swim" && <SwimRightCards summary={displayedSummary} streams={streams} />}
      </div>
      )}

      {(sport === "run" || !!analysisTabProps
        || overview.enabled && (isActivityOwner || overview.response?.status === "available")
        || isActivityOwner && shareDiscipline === "bike"
        || !hasAnalysisStreams && summarySensorMetrics.length > 0) && <Card className="activity-detail-analysis-details">
      <Text as="h2" variant="subtitle" weight={600}>{t("detail.technicalDetails.title")}</Text>
      {activeTab === "analysis" && <section data-testid="D1-3" className="activity-detail-analysis">

      {activeTab === "analysis" && sport !== "run" && !hasAnalysisStreams && (
        <div className="space-y-4">
          <SummarySensorFallbackCard
            title={t(providerRecord ? "sourceMetrics.sensorSummary" : "page.summarySensorTitle")}
            description={t(streamsSignInRequired ? "page.summarySensorSignInDesc" : "page.summarySensorDesc")}
            metrics={summarySensorMetrics}
          />
        </div>
      )}
      <div className="activity-analysis-peak-tools">
      {activeTab === "analysis" && activity?.id && <ActivityPersonalBenchmark activityId={activity.id}
        ownerUid={isActivityOwner ? user?.uid : null} sport={shareDiscipline ?? "other"}
        metrics={activePowerOverride || analysisTabProps?.suppressServerPowerMetrics ? null : serverMetrics.metrics}
        suppliedPdcState={bikePdcState} defaultExpanded /> }

      </div>
      {activeTab === "analysis" && sport !== "run" && analysisTabProps && (
        <div>
          {/* 가상 파워 보정 컨트롤 — 소유자만 노출.
              훅이 소유권과 활성 자전거를 함께 검증해 비소유자의 프로필로 활동 스트림을
              다시 추정하지 않도록 한다. */}
          <AnalysisTab {...analysisTabProps} onSignIn={() => { void signIn(); }} integratedPresentation={overview.enabled && !overview.loading && overview.response?.status === "available" ? overview.response.presentation : undefined} />
        </div>
      )}
      {activeTab === "analysis" && sport === "run" && <AnalysisTab
        key={activityId}
        {...analysisTabProps}
        activityId={activityId}
        isOwner={isActivityOwner}
        sport="run"
        streamsSignInRequired={streamsSignInRequired}
        showStreamSignInPrompt={false}
        onSignIn={() => { void signIn(); }}
        streams={streams ?? { userId: activity.userId, time: [], distance: [] }}
        summary={displayedSummary}
       
        onSelectRunEffort={!selectedAnalysis && getRuntimeConfig().appEnvironment === "stage" && getRuntimeConfig().activityAnalysisExpansionEnabled === true && rangeSelection.enabled && !rangeSelection.sourceLocked ? rangeSelection.select : undefined}
        onSelectLap={!selectedAnalysis && !hasPublicRouteParts && rangeSelection.ownerUid ? selectLap : undefined}
        canSelectLap={canSelectLap}
        onSelectRunSplit={selectedAnalysis ? undefined : selectRunSplit}
        onViewRunSplitLocation={selectedAnalysis || hasPublicRouteParts ? undefined : onViewRunSplitLocation}
        canViewRunSplitLocation={!hasPublicRouteParts && !!runSplitLocation?.routeRange && !!runSplitLocation.chartRange}
      />}
      {activeTab === "analysis" && !selectedAnalysis && sport === "run" && !!rangeSelection.ownerUid && activity?.id && !(showElevation && elevData.length > 0) && <div className="space-y-4">
        {/* 차트가 없는 달리기(거리 스트림 없음)는 드래그할 그래프가 없어 시작 버튼으로만 구간 분석을 연다. */}
        <ActivityRangeControls selection={rangeSelection} showToggle />
        <ActivityRangeAnalysisPanel callableEnabled={getRuntimeConfig().activityAnalysisExpansionEnabled === true} activityId={rangeSelection.analysisActivityId ?? activity.id} sport={sport} selection={rangeSelection} previewActive={activePowerOverride != null} />
      </div>}
      {activeTab === "analysis" && <ActivityOverviewEvidence overview={overview} preview={activePowerOverride != null} isOwner={isActivityOwner} supplemental />}

      </section>}
      </Card>}
      </>}

      <EquipmentSignalCard
        key={activity.id}
        activityId={activity.id}
        ownerId={activity.userId}
        viewerId={user?.uid ?? null}
      />

      <ActivityFtpDecisionCard
        uid={user?.uid ?? null}
        activityId={activity.id}
        enabled={isActivityOwner && shareDiscipline === "bike"}
      />

      </>}
      {isActivityOwner && activityId && <section aria-labelledby="activity-summary-sharing" className="space-y-4">
        <Text as="h2" variant="subtitle" weight={600} style={{ paddingInline: "var(--dim-card-padding)" }} id="activity-summary-sharing">{t("detail.summarySharing")}</Text>
        <StravaSummaryPublishing
          key={`${activityId}:${stravaSummaryLang}:${user?.uid ?? "anonymous"}`}
          activityId={activityId}
          lang={stravaSummaryLang}
        />

      </section>}
      </div>

      {activeTab === "segments" && <>
      {/* Co-riders (함께 탄 라이더) */}
      {visibleCoRiders.length > 0 && (
        <Card padding="none" style={{ padding: 'var(--space-5)' }}>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3 flex items-center gap-2" style={{ color: 'var(--ink-1)' }}>
            <svg className="w-4.5 h-4.5" viewBox="0 0 24 24" fill="none">
              <circle cx="9" cy="7" r="3.5" fill="#F97316" opacity="0.15" stroke="#F97316" strokeWidth="1.2" />
              <path d="M2 19.5v-1a5 5 0 0110 0v1" stroke="#F97316" strokeWidth="1.3" strokeLinecap="round" />
              <circle cx="16" cy="8" r="2.5" fill="#F97316" opacity="0.1" stroke="#F97316" strokeWidth="1.2" />
              <path d="M14 19.5v-.5a4 4 0 018 0v.5" stroke="#F97316" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
            {t("page.coRiders", { count: visibleCoRiders.length })}
          </h3>
          <div className="space-y-2">
            {visibleCoRiders.map((r) => (
              <Link
                key={r.id}
                to={`/activity/${r.id}`}
                className="flex items-center gap-3 p-2 rounded-[var(--r-lg)] transition-colors hover:bg-[var(--bg-2)]"
              >
                <Avatar
                  name={r.nickname}
                  imageUrl={r.profileImage}
                  size="sm"
                  userId={r.userId}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[length:var(--fs-sm)] font-medium truncate" style={{ color: 'var(--ink-0)' }}>{r.nickname}</div>
                  <div className="text-[length:var(--fs-xs)] flex items-center gap-2" style={{ color: 'var(--ink-2)' }}>
                    <span>{formatDistance(r.summary.distance, units)}</span>
                    <span>{formatSpeed(r.summary.averageSpeed / 3.6, units, 'bike')}</span>
                    {r.summary.averageHeartRate != null && <span>{capDecimals(r.summary.averageHeartRate)} bpm</span>}
                    {(r.summary.averagePower ?? r.avgPower) != null && <span>{Math.round((r.summary.averagePower ?? r.avgPower)!)} W</span>}
                  </div>
                </div>
                <div className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>
                  {formatDuration(r.summary.ridingTimeMillis)}
                </div>
              </Link>
            ))}
          </div>
        </Card>
      )}

      </>}

      {/* 공개 경로 등록·전송과 본인 스트림 기반 구간 편집의 권한을 구분한다.
          다른 탭에서는 그룹만 숨겨 진행 중인 생성·전송을 중단하지 않는다. */}
      {(canCreateFromOwnRoute || canRegisterPublicRoute || canRideActivityRoute) && (
        <div className="activity-detail-segment-actions flex gap-2" hidden={activeTab !== "segments"}>
          {canCreateFromOwnRoute && <>
          <Link
            to={`/segment/create?activityId=${activityId}`}
            className={buttonClass({ className: "flex-1 gap-2" })}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none">
              <path d="M2 20L8.5 8l4 6 3.5-5L22 20H2z" fill="currentColor" opacity="0.15" />
              <path d="M2 20L8.5 8l4 6 3.5-5L22 20" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M12 4v4m-2-2h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            {t("page.createSegment")}
          </Link>
          <Link
            to={`/course/create?activityId=${activityId}`}
            className={buttonClass({ variant: "outline", className: "flex-1 gap-2" })}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l5.447 2.724A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
            </svg>
            {t("page.registerRoute")}
          </Link>
          </>}
          {canRegisterPublicRoute && <RideActivityRouteButton activityId={activityId} activity={activity} hasRoute={hasTrack} sport={sport} action="register" />}
          <RideActivityRouteButton activityId={activityId} activity={activity} hasRoute={hasTrack} sport={sport} />
        </div>
      )}

      {/* ── 세그먼트 탭 — 주요성과 + 세그먼트/코스 등록 ── */}
      {activeTab === "segments" && !streams && (
        loadingStreams || showStreamSpinner ? <Card className="activity-detail-loading" role="status" aria-live="polite"><span className="activity-detail-spinner" aria-hidden="true" />{t("detail.loadingData")}</Card> : streamsSignInRequired ? <ActivityAnalysisSignInCard onSignIn={() => { void signIn(); }} /> : <StreamUnavailableCard title={t("page.segmentsUnavailableTitle")} message={streamUnavailableMessage} onRetry={() => { void retryStreams(); }} retryLabel={t("page.retry")} />
      )}
      {activeTab === "segments" && streams && (
      <div data-testid="D1-4" className="space-y-4">

      {/* 주요 성과 */}
      {topResults.length > 0 && (
        <Card padding="none" style={{ padding: 'var(--space-5)' }}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Trophy size={ICON_SIZE.lg} aria-hidden="true" style={{ color: "var(--amber)" }} />
              <h3 className="text-[length:var(--fs-sm)] font-bold" style={{ color: 'var(--ink-0)' }}>{t("page.topResults")}</h3>
              <span className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>{topResults.length}</span>
            </div>
            {topResults.length > 3 && (
              <button
                onClick={() => setShowAllResults(!showAllResults)}
                className="text-[length:var(--fs-xs)] font-medium hover:underline" style={{ color: 'var(--lime)' }}
              >
                {showAllResults ? t("page.collapse") : t("page.viewAll", { count: topResults.length })}
              </button>
            )}
          </div>
          <div className="space-y-1">
            {(showAllResults ? topResults : topResults.slice(0, 3)).map((effort) => {
              const isPR = effort.prRank != null && effort.prRank >= 1 && effort.prRank <= 3;
              const isKOM = effort.komRank != null && effort.komRank >= 1 && effort.komRank <= 10;
              const rank = isPR ? effort.prRank! : (effort.komRank ?? 0);

              let iconBg: string;
              let iconContent: React.ReactNode;
              let badgeText: string;
              let badgeBg: string;

              if (isKOM) {
                iconBg = "activity-detail-achievement-icon";
                iconContent = (
                  <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none">
                    <path d="M4 17h16l-2-10-4.5 4L12 5l-1.5 6L6 7l-2 10z" fill="currentColor" />
                    <path d="M4 17h16l-2-10-4.5 4L12 5l-1.5 6L6 7l-2 10z" fill="currentColor" opacity="0.15" />
                    <circle cx="6" cy="7" r="1.5" fill="currentColor" opacity="0.7" />
                    <circle cx="12" cy="4.5" r="1.5" fill="currentColor" opacity="0.7" />
                    <circle cx="18" cy="7" r="1.5" fill="currentColor" opacity="0.7" />
                    <rect x="4" y="18" width="16" height="2.5" rx="0.75" fill="currentColor" opacity="0.85" />
                  </svg>
                );
                badgeText = `KOM #${effort.komRank}`;
                badgeBg = "activity-detail-achievement-badge";
              } else if (rank === 1) {
                iconBg = "activity-detail-achievement-icon";
                iconContent = (
                  <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none">
                    <path d="M8 4h8v6.5a4 4 0 01-8 0V4z" fill="currentColor" opacity="0.25" />
                    <path d="M8 4h8v6.5a4 4 0 01-8 0V4z" fill="currentColor" opacity="0.7" />
                    <path d="M8 6H6.5a1.5 1.5 0 00-1.5 1.5v0A2.5 2.5 0 007.5 10H8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.8" />
                    <path d="M16 6h1.5A1.5 1.5 0 0119 7.5v0a2.5 2.5 0 01-2.5 2.5H16" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.8" />
                    <rect x="10.5" y="13" width="3" height="3" rx="0.5" fill="currentColor" opacity="0.7" />
                    <rect x="9" y="17" width="6" height="2" rx="1" fill="currentColor" opacity="0.85" />
                    <path d="M10.5 6.5v3" stroke="currentColor" strokeWidth="0.75" strokeLinecap="round" opacity="0.5" />
                  </svg>
                );
                badgeText = "PR";
                badgeBg = "activity-detail-achievement-badge";
              } else if (rank === 2) {
                iconBg = "activity-detail-achievement-icon";
                iconContent = (
                  <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none">
                    <path d="M10 3l-1 5h6l-1-5h-4z" fill="currentColor" opacity="0.5" />
                    <circle cx="12" cy="14" r="6" fill="currentColor" opacity="0.25" />
                    <circle cx="12" cy="14" r="6" stroke="currentColor" strokeWidth="1.5" opacity="0.8" />
                    <circle cx="12" cy="14" r="3.5" stroke="currentColor" strokeWidth="1" opacity="0.5" />
                    <text x="12" y="16" textAnchor="middle" fill="currentColor" fontSize="6" fontWeight="bold" opacity="0.85">2</text>
                  </svg>
                );
                badgeText = "2nd";
                badgeBg = "activity-detail-achievement-badge";
              } else {
                iconBg = "activity-detail-achievement-icon";
                iconContent = (
                  <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none">
                    <path d="M10 3l-1 5h6l-1-5h-4z" fill="currentColor" opacity="0.5" />
                    <circle cx="12" cy="14" r="6" fill="currentColor" opacity="0.25" />
                    <circle cx="12" cy="14" r="6" stroke="currentColor" strokeWidth="1.5" opacity="0.8" />
                    <circle cx="12" cy="14" r="3.5" stroke="currentColor" strokeWidth="1" opacity="0.5" />
                    <text x="12" y="16" textAnchor="middle" fill="currentColor" fontSize="6" fontWeight="bold" opacity="0.85">3</text>
                  </svg>
                );
                badgeText = "3rd";
                badgeBg = "activity-detail-achievement-badge";
              }

              return (
                <div
                  key={effort.id}
                  className="activity-detail-achievement-row"
                  onMouseEnter={() => setHoveredSegment(canViewSegmentOnMap(effort) ? effort : null)}
                  onMouseLeave={() => setHoveredSegment(null)}
                  onFocus={() => setHoveredSegment(canViewSegmentOnMap(effort) ? effort : null)}
                  onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setHoveredSegment(null); }}
                >
                <Link
                  to={segmentHistoryPath(effort.segment.id, effort.id, activityId)}
                  className="flex items-center gap-3 p-2 rounded-[var(--r-xl)] transition-colors hover:bg-[var(--bg-2)]"
                >
                  <div className={`w-8 h-8 rounded-[var(--r-lg)] ${iconBg} flex items-center justify-center flex-shrink-0`}>
                    {iconContent}
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-[length:var(--fs-sm)] font-medium transition-colors truncate block" style={{ color: 'var(--ink-0)' }}>
                      {effort.name}
                    </span>
                    <div className="text-[length:var(--fs-xs)] mt-0.5" style={{ color: 'var(--ink-3)' }}>
                      {formatDistance(effort.segment.distance, units)}
                      {effort.segment.averageGrade > 0 && ` · ${effort.segment.averageGrade.toFixed(1)}%`}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <span className={`text-[length:var(--fs-xs)] font-bold px-2 py-0.5 rounded-full ${badgeBg}`}>
                      {badgeText}
                    </span>
                    <div className="font-mono font-bold text-[length:var(--fs-xs)] tabular-nums mt-0.5" style={{ color: 'var(--ink-0)' }}>{formatTime(effort.elapsedTime)}</div>
                  </div>
                </Link>
                {canViewSegmentOnMap(effort) && <Button
                  variant="ghost" size="sm" className="activity-detail-segment-map-action"
                  aria-label={t("segments.viewOnMapNamed", { name: effort.name })}
                      aria-controls="activity-route-map"
                  aria-pressed={selectedMapSegment?.id === effort.id}
                  onClick={(event) => viewSegmentOnMap(effort, event.currentTarget)}
                >{t("segments.viewOnMap")}</Button>}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* 세그먼트 목록 (전체) */}
      {segmentEfforts.length > 0 && (
        <SegmentEffortsCard
          activityId={activityId}
          efforts={segmentEfforts}
          showAll={showAllSegments}
          setShowAll={setShowAllSegments}
          onHover={(effort) => setHoveredSegment(effort && canViewSegmentOnMap(effort) ? effort : null)}
          onViewOnMap={viewSegmentOnMap}
          canViewOnMap={canViewSegmentOnMap}
          selectedEffortId={selectedMapSegment?.id}
          formatTime={formatTime}
        />
      )}

      {segmentEfforts.length === 0 && topResults.length === 0 && (
        <StreamUnavailableCard title={t("page.noSegmentsTitle")} message={t("page.noSegmentsDesc")} />
      )}

      {/* 세그먼트 효과는 개요의 AI 라이딩 분석 카드(AiRideAnalysisCard)에 구간별로도 녹여 표시.
          매핑: analysis/ride-segments.ts */}

      </div>
      )}{/* end 세그먼트 탭 */}
      </div>
    </div>
  );
}
