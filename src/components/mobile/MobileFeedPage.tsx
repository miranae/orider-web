import { activitySummaryTitle, formatActivityDistance, formatActivityDuration, formatActivityElevation, formatActivityPace, formatActivitySpeed, formatSwimPace } from "../../utils/activitySummaryFormat";
import ActivityVisibilityBadge from "../activity/ActivityVisibilityBadge";
import { activityVisibilityKeys } from "../../utils/activityVisibility";
import type { DiscoveryActivity } from "../../services/activityDiscovery";
import { useJourneyReadiness } from "../../hooks/useJourneyReadiness";
import { useLocation } from "react-router-dom";
import { feedSessionKey } from "../../services/feedSessionKey";
import { useActivityListMemory } from "../../contexts/ActivityListMemory";
import { compareActivityFeedOrder } from "../../utils/activityFeedOrder";
import { NativeActivityPhotoImage } from "../activity/NativeActivityPhotoImage";
import { seoulYearStartMs } from "../../utils/seoulWeek";
import { withActivityPresentation } from "@shared/analysis/activityPresentation";
import { stravaRecordOf } from "@shared/analysis/stravaRecord";
import SportIcon from "../common/SportIcon";
import HomeActivitySportIcon from "../common/HomeActivitySportIcon";
import { getHomeActivitySport } from "../../utils/homeActivitySport";
import GlossaryText from "../common/GlossaryText";
import InfoTip from "../InfoTip";
import { ORIDER_APP_STORE_URL, ORIDER_PLAY_STORE_URL } from "../../constants/appStoreLinks";
import { useEffect, useState, useMemo, useRef, type ReactNode } from "react";
import { Camera, Medal } from "lucide-react";
import { useActivityAuthor } from "../../hooks/useActivityAuthor";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../LocalizedLink";
import type { Activity, ActivitySummary } from "@shared/types";
import type { ActivityFeedContent, ActivityFeedContentProjection } from "@shared/types/activity-feed-content";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { activityFeedContentPreviewUrl, activityFeedSourceRevision, boundedFeedContent, generatedMemoLead, resolveActivityMemo, loadLocalActivityFeedContent, loadActivityFeedComments } from "../../services/activityFeedContent";
import { logClientError } from "../../services/errorLogger";
import Avatar from "../Avatar";
import ActivityFeedVideo from "../activity/ActivityFeedVideo";
import ActivitySocialFooter from "../activity/ActivitySocialFooter";
import { activityTimestampParts, toLocalDate } from "../../utils/dateUtils";
import { getDiscipline, getDisciplineIcon, getDisciplineLabelKey } from "../../utils/disciplineFilter";
import { Button, Text, buttonClass } from "../../theme/components";
import { useAuth } from "../../contexts/AuthContext";
import { isTrivialActivity } from "../../utils/activityFilter";
import { resolveDuration, resolveAvgSpeedKph, durationLabelBasis, hasSavedMetrics } from "../../utils/activityTime";
import { isImplausibleAvgSpeed, isAbnormalActivity } from "../../utils/activitySanity";
import { useSearchResultsAnalytics } from "../../hooks/useSearchResultsAnalytics";
import type { ActivityFeedScope, useActivitySearch } from "../../hooks/useActivities";
import ActivityRouteThumbnail from "../activity/ActivityRouteThumbnail";
import type { DashboardDatePreset, DashboardSportFilter } from "../../hooks/useDashboardPreferences";
import { isImplausibleActivityHeartRate } from "../../utils/activitySanity";
import "./MobileFeedPage.css";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { Resolvable } from "../redesign/states/Resolvable";

const MOBILE_FEED_RENDER_STEP = 20;
const MOBILE_FEED_RENDER_INITIAL = 20;
type SportFilter = DashboardSportFilter;

interface MobileFeedPageProps {
  /** 비로그인 방문자에게만 피드 맨 위에 보이는 브랜드 소개. */
  anonIntro?: ReactNode;
  activities: Activity[];
  loading: boolean;
  error?: boolean;
  verificationBlocked?: boolean;
  unavailableMessage?: string;
  onRetry?: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  activitySearch?: ReturnType<typeof useActivitySearch>;
  feedNavigationKey?: string;
  currentUserId?: string | null;
  subscriptionIds?: readonly string[];
  feedScope: ActivityFeedScope;
  sportFilter?: SportFilter;
  datePreset?: DashboardDatePreset;
  /** 필터 결과가 비었을 때 필터 없이도 활동이 있는지(useActivities 의 확인 결과). false 일 때만 "아직 활동 없음". */
  hasUnfilteredActivity?: boolean | null;
}

function MobileFeedSkeleton() {
  return (
    <div aria-hidden="true" className="mobile-feed-skeleton">
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="mobile-feed-skeleton-card">
          <div className="mobile-feed-card-header">
            <div className="mobile-feed-skeleton-avatar" />
            <div className="mobile-feed-skeleton-identity">
              <div className="mobile-feed-skeleton-line mobile-feed-skeleton-line--author" />
              <div className="mobile-feed-skeleton-line mobile-feed-skeleton-line--muted mobile-feed-skeleton-line--meta" />
            </div>
            <div className="mobile-feed-skeleton-sport" />
            <div className="mobile-feed-skeleton-line mobile-feed-skeleton-line--title" />
          </div>
          <div className="mobile-feed-stats">
            {[0, 1, 2].map((i) => (
              <div key={i} className="mobile-feed-stat">
                <div className="mobile-feed-skeleton-line mobile-feed-skeleton-line--muted mobile-feed-skeleton-line--stat-label" />
                <div className="mobile-feed-skeleton-line mobile-feed-skeleton-line--stat-value" />
              </div>
            ))}
          </div>
          <div className="mobile-feed-route">
            <div className="mobile-feed-skeleton-thumb" />
          </div>
          <div className="mobile-feed-skeleton-social">
            <div className="mobile-feed-skeleton-action" />
            <div className="mobile-feed-skeleton-action" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MobileRouteThumbnail({ activity, priority = false, content }: { activity: Activity; priority?: boolean; content: ActivityFeedContentProjection | null }) {
  const { t } = useTranslation("activity");
  const [expandedOutlet, setExpandedOutlet] = useState<HTMLDivElement | null>(null);
  const [expandedVideoId, setExpandedVideoId] = useState<string | null>(null);
  const { feedMapPreviewApproval, squareMapImageUrl, encodedPolylineParts } = activity as DiscoveryActivity;
  const hasMap = !!(activity.thumbnailTrack || encodedPolylineParts?.length || activity.mapImageUrl || squareMapImageUrl);
  const photos = (content?.photos ?? []).slice(0, hasMap ? 5 : 4);
  const photoCount = Math.max(photos.length, content?.totalPhotoCount ?? activity.photoCount);
  const squareMap = hasMap && (photos.length === 1 || photos.length === 4);
  if (!hasMap && photoCount === 0) return null;
  const map = hasMap && <div className="mobile-feed-map">
    <ActivityRouteThumbnail activityId={activity.id} segmentEffortCount={activity.segmentEffortCount} userId={activity.userId} polyline={activity.thumbnailTrack} encodedPolylineParts={encodedPolylineParts}
      photoCount={photoCount}
      mapImageUrl={activity.mapImageUrl} squareImageUrl={squareMapImageUrl} visibility={activity.visibility} contentRevision={activity.contentRevision}
      contentSelectedRevision={activity.contentSelectedRevision} priority={priority} layout="mobile" mobileFullBleed={false}
      shape={squareMap ? "square" : "wide"} publishBothShapes
      feedPreviewApproval={feedMapPreviewApproval} />
  </div>;
  const photoTiles = photos.map((photo, index) => photo.kind === "video" && photo.videoUrl
    ? <ActivityFeedVideo key={photo.id} media={photo} expanded={expandedVideoId === photo.id} expandedOutlet={expandedOutlet} onExpansionChange={setExpandedVideoId} remainingCount={index === photos.length - 1 ? photoCount - photos.length : 0} />
    : <Link key={photo.id} to={`/activity/${activity.id}?tab=overview`} className="mobile-feed-photo" aria-label={content?.totalPhotoCountExact === false ? t("publicDetail.openPhotoPreview", { index: index + 1 }) : t("card.openPhoto", { index: index + 1, count: photoCount })}>
    {photo.nativePhoto ? <NativeActivityPhotoImage nativePhoto={photo.nativePhoto} alt={photo.caption ?? ""} loading="lazy" retainOnScroll /> : <img src={photo.url} alt={photo.caption ?? ""} loading="lazy" />}
    {index === photos.length - 1 && photoCount > photos.length && <span className="mobile-feed-photo-remaining">{content?.totalPhotoCountExact === false ? t("publicDetail.morePhotos") : `+${photoCount - photos.length}`}</span>}
  </Link>);
  return <div className={`mobile-feed-route${!hasMap ? " mobile-feed-route--photos-only" : ""}`}>
    {squareMap ? <div className={`mobile-feed-media mobile-feed-media--${photos.length}`}>{map}{photoTiles}</div> : <>
      {map}
      {photos.length > 0 && <div className={`mobile-feed-photos mobile-feed-photos--${photos.length}${!hasMap ? " mobile-feed-photos--no-map" : ""}`}>{photoTiles}</div>}
    </>}
    <div ref={setExpandedOutlet} className="mobile-feed-inline-video-slot" />
    {photoCount > 0 && photos.length === 0 && <div className="mobile-feed-photo-entry">
      <Link to={`/activity/${activity.id}?tab=overview`} className={buttonClass({ variant: "neutral", size: "sm" })}>
        <Camera size={ICON_SIZE.md} aria-hidden="true" /> {t("page.photos")} {photoCount}{content?.totalPhotoCountExact === false ? "+" : ""}
      </Link>
    </div>}
  </div>;
}

function ActivityMemo({ memo, memoTruncated = false, activityId, generated = false }: { memo: string; memoTruncated?: boolean; activityId: string; generated?: boolean }) {
  const { t } = useTranslation("activity");
  const [expanded, setExpanded] = useState(false);
  const paragraphRef = useRef<HTMLParagraphElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    if (expanded) return;
    const paragraph = paragraphRef.current;
    if (!paragraph) return;
    // 탭을 떠나 화면을 숨긴 동안(hidden)은 높이가 0 이라 넘침을 잴 수 없다 — 잰 값을 그대로 둔다.
    const measure = () => { if (!paragraph.closest("[hidden]")) setOverflowing(paragraph.scrollHeight > paragraph.clientHeight); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    return () => observer.disconnect();
  }, [expanded, memo]);
  if (!memo.trim()) return null;
  // 자동 분석문은 접힌 동안 머리글 대신 첫 내용 줄만 보인다. 직접 쓴 메모는 그대로 둔다.
  const lead = generated ? generatedMemoLead(memo) : null;
  const expandable = overflowing || (lead !== null && lead !== memo.trim());
  return <div className="mobile-feed-memo">
    <p ref={paragraphRef} className={[!expanded && "mobile-feed-memo-collapsed", generated && "mobile-feed-memo-generated"].filter(Boolean).join(" ") || undefined}>{expanded ? memo : lead ?? memo}</p>
    {/* "더 보기"는 본문과 같은 17 Regular 청록 글자 링크로 읽힌다. */}
    {expandable && <button type="button" className="mobile-feed-memo-more" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{t(expanded ? "card.memoLess" : "card.memoMore")}</button>}
    {memoTruncated && <Link to={`/activity/${activityId}`} className="mobile-feed-memo-more">{t("card.memoMore")}</Link>}
  </div>;
}

/** 시안과 일치하는 컴팩트 모바일 활동 카드 */
export function CompactActivityCard({ activity: rawActivity, priority = false, hidden = false, authorNickname, storedSummary }: {
  activity: Activity; priority?: boolean; hidden?: boolean; authorNickname?: string | null;
  /** 정본 지표 요약(#2458). 주면 지표 칸은 이 값만 쓰고 활동 문서·제공자 원본을 섞지 않는다. */
  storedSummary?: ActivitySummary;
}) {
  const activity = withActivityPresentation(rawActivity);
  const { t, i18n } = useTranslation("dashboard");
  const { t: tCommon } = useTranslation("common");
  const visibilityLabel = tCommon(activityVisibilityKeys(activity.visibility).name);
  const services = useFirebaseServices();
  const { user } = useAuth();
  const cardRef = useRef<HTMLElement>(null);
  const [localContent, setLocalContent] = useState<(ActivityFeedContent & { viewerId: string | null }) | null>(null);
  const [localFailure, setLocalFailure] = useState<{ viewerId: string | null; sourceRevision: string; kind: "content" | "comments" } | null>(null);
  const [contentRetry, setContentRetry] = useState(0);
  const [commentPreview, setCommentPreview] = useState<{ comments: ActivityFeedContent["comments"]; viewerId: string; sourceRevision: string } | null>(null);
  const sourceRevision = activityFeedSourceRevision(activity);
  const embedded = activity.feedContentV1?.sourceRevision === sourceRevision ? boundedFeedContent(activity.feedContentV1) : null;
  const localContentVisible = localContent?.viewerId === (user?.uid ?? null) && localContent?.sourceRevision === sourceRevision ? localContent : null;
  const content = localContentVisible ?? embedded;
  const resolvedMemo = resolveActivityMemo(activity, i18n.language.startsWith("en") ? "en" : "ko", content);
  const memo = resolvedMemo?.memo;

  useEffect(() => {
    setLocalContent(null);
    setLocalFailure(null);
    setCommentPreview(null);
    const localPreview = !!activityFeedContentPreviewUrl();
    const readComments = !localPreview && !!user && !user.isAnonymous && activity.commentCount > 0;
    if (!localPreview && !readComments) return;
    const controller = new AbortController();
    const commentsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ activityId?: string; commentsOnly?: boolean }>).detail;
      if (detail?.activityId !== activity.id || !detail.commentsOnly) return;
      setCommentPreview(null);
      setContentRetry(value => value + 1);
    };
    if (readComments) window.addEventListener("orider:activity-content-changed", commentsChanged);
    const load = () => {
      const request = localPreview
        ? loadLocalActivityFeedContent(services, activity.id, controller.signal).then(data => {
          if (!controller.signal.aborted) setLocalContent(data ? { ...data, viewerId: user?.uid ?? null } : null);
        })
        : loadActivityFeedComments(services, user!.uid, activity.id, controller.signal).then(comments => {
          if (!controller.signal.aborted) setCommentPreview({ comments, viewerId: user!.uid, sourceRevision });
        });
      void request.catch(error => {
        if (!controller.signal.aborted && !(error instanceof Error && error.message === "account_changed")) {
          setLocalFailure({ viewerId: user?.uid ?? null, sourceRevision, kind: localPreview ? "content" : "comments" });
          logClientError("MobileFeedPage.feedContent", error, { activityId: activity.id });
        }
      });
    };
    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver === "undefined") load();
    else {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); load(); }
      });
      if (cardRef.current) observer.observe(cardRef.current);
    }
    return () => {
      if (readComments) window.removeEventListener("orider:activity-content-changed", commentsChanged);
      observer?.disconnect();
      controller.abort();
    };
  }, [activity.id, activity.commentCount, services, user, sourceRevision, contentRetry]);
  const localDay = toLocalDate(Date.now());
  const timestamp = useMemo(() => activityTimestampParts(activity.startTime, i18n.language, new Date(`${localDay}T12:00:00`).getTime()), [activity.startTime, i18n.language, localDay]);
  const occurredAt = timestamp ? timestamp.day === "date" ? `${timestamp.date} ${timestamp.time}` : t(`mobileFeed.occurred.${timestamp.day}`, { time: timestamp.time }) : t("mobileFeed.occurred.unknown");
  const device = activity.sourceMeta?.deviceModel?.trim();
  const region = activity.regionName?.trim();
  const s = storedSummary ?? activity.summary;
  const sourceRecord = storedSummary ? null : stravaRecordOf(activity);
  // 저장 지표에는 시작·종료 시각으로 시간을 메우지 않는다.
  const span = storedSummary ? {} : { startTime: activity.startTime, endTime: activity.endTime };
  const { t: tActivity } = useTranslation("activity");
  const previewError = localFailure?.viewerId === (user?.uid ?? null) && localFailure.sourceRevision === sourceRevision
    ? <div className="mobile-feed-content-error" role="alert">
      <span>{tActivity(localFailure.kind === "content" ? "card.contentLoadError" : "card.commentsLoadError")}</span>
      <Button variant="ghost" size="sm" onClick={() => setContentRetry(value => value + 1)}>{tActivity("card.contentRetry")}</Button>
    </div> : null;

  const distanceM = sourceRecord ? sourceRecord.distance : s.distance;
  const knownDistance = Number.isFinite(distanceM) && distanceM != null && distanceM >= 0;
  const discipline = getDiscipline(activity.type);
  const distance = formatActivityDistance(distanceM, discipline);
  // 근력·요가처럼 거리를 재지 않는 종목은 0이거나 없는 거리·고도·속도를 뺀다(#2625). 종목이 비어 있으면 그대로 둔다.
  const showsMetric = (value: number | null | undefined) => !activity.type || discipline !== null || (value != null && value > 0);
  // #236: 정지 큰 활동은 이동시간 우선 (상세·데스크톱 카드와 동일 정책 — resolveDuration 공유).
  const sd = resolveDuration({ ...s, stravaRecord: sourceRecord, ...span });
  const knownDuration = Number.isFinite(sd.displayMs) && sd.displayMs >= 0;
  const dur = formatActivityDuration((sd.displayMs ?? NaN) / 1000);
  const elevationM = sourceRecord ? sourceRecord.total_elevation_gain : s.elevationGain;
  const elev = showsMetric(elevationM) ? formatActivityElevation(elevationM) : null;
  // 평균 속도도 시간 기준과 일치 — 전환 시 거리/이동시간, 아니면 거리/경과 (#236 후속).
  const elapsedSpd = knownDistance && Number.isFinite(s.ridingTimeMillis) && s.ridingTimeMillis > 0
    ? (s.distance / 1000) / (s.ridingTimeMillis / 3600000)
    : Number.NaN;
  // 저장 지표가 있으면 상세처럼 그 평균 속도를 쓴다.
  const savedSpeed = !sourceRecord && (storedSummary != null || hasSavedMetrics(activity));
  const spdNum = savedSpeed ? s.averageSpeed ?? Number.NaN
    : knownDistance && knownDuration
      ? distanceM === 0 && sd.displayMs > 0 ? 0 : resolveAvgSpeedKph(distanceM!, sd, elapsedSpd, sourceRecord)
      : Number.NaN;
  const author = useActivityAuthor(activity, authorNickname === undefined);
  const nickname = authorNickname?.trim() || author.nickname || t("mobileFeed.defaultRider");
  const activitySport = getHomeActivitySport(activity);
  const achievements = activity.topAchievements?.slice(0, 3) ?? [];
  const activitySportLabel = activitySport === "mtb" ? t("common:sport.mtb")
    : activitySport === "trekking" ? t("common:sport.hike")
    : activitySport === "indoor-bike" ? `${t("common:sport.indoor")} ${t(getDisciplineLabelKey("bike"))}`
    : t(getDisciplineLabelKey(discipline));
  // 비현실 속도(GPS noise/오등록) 가드 — 광고 유입자 첫인상 신뢰성 보호.
  const spdImplausible = isImplausibleAvgSpeed(spdNum, discipline ?? undefined);
  const spd = spdImplausible || !showsMetric(spdNum) ? null : formatActivitySpeed(spdNum);
  const pace = spdImplausible ? null
    : discipline === "swim" ? savedSpeed ? formatSwimPace(spdNum * 1000, 3600) : formatSwimPace(distanceM, sd.displayMs / 1000)
    : spdNum > 0 ? formatActivityPace(3600 / spdNum) : null;
  // 러닝·수영은 속도 대신 페이스를 주 지표로 보인다.
  const paceFirst = discipline === "run" || discipline === "swim";
  const title = activitySummaryTitle(activity, t);
  const heartRate = sourceRecord ? sourceRecord.average_heartrate : s.averageHeartRate;
  const power = sourceRecord ? sourceRecord.average_watts : s.averagePower ?? (storedSummary ? null : activity.avgPower);
  const hasHr = heartRate != null && heartRate > 0 && !isImplausibleActivityHeartRate(heartRate);
  const runningPower = power;
  const hasRunningPower = runningPower != null && Number.isFinite(runningPower) && runningPower > 0;
  const showDataWarning = isAbnormalActivity(rawActivity);

  return (
    <article ref={cardRef} hidden={hidden} data-scroll-anchor={hidden ? undefined : activity.id} data-testid="H1-2-1" className="mobile-feed-card">
      <Link
        to={`/activity/${activity.id}`}
        aria-label={title}
        title={visibilityLabel}
        className="absolute inset-0 rounded-[var(--r-md)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--lime)]"
        style={{ zIndex: 1 }}
      />
      {/* 작성자 아래에 종목과 제목을 배치해 활동의 맥락부터 읽는다. */}
      <div className="mobile-feed-card-header">
        <span className="mobile-feed-card-avatar"><Avatar userId={activity.userId} name={nickname} imageUrl={activity.profileImage} size={40} className="mobile-feed-author-avatar" /></span>
        <div className="mobile-feed-card-identity">
          <Text as="div" variant="subtitle" tone="primary" className="mobile-feed-author-name">{nickname}</Text>
          <Text as="div" variant="caption" tone="tertiary" className="mobile-feed-activity-metadata">
            <time dateTime={timestamp?.iso}>{occurredAt}</time>
            {device && <span>{`·\u00a0${device}`}</span>}
            {region && <span>{`·\u00a0${region}`}</span>}
            <ActivityVisibilityBadge value={activity.visibility} />
          </Text>
        </div>
        <span className="mobile-feed-card-sport" role="img" aria-label={activitySportLabel}>
          {activitySport ? <HomeActivitySportIcon sport={activitySport} size={ICON_SIZE.lg} /> : getDisciplineIcon(null)}
        </span>
        <Text as="h3" variant="title" weight={700} tone="primary" className="mobile-feed-activity-title">
          {title}
        </Text>
        {showDataWarning && (
          <span
            className="mobile-feed-card-warning text-[length:var(--fs-xs)]"
            style={{
              padding: "3px 6px", borderRadius: "var(--r-sm)",
              fontWeight: 600, color: "var(--ink-1)",
              background: "var(--bg-3)", border: "1px solid var(--amber)",
            }}
          >
            <InfoTip title={t("mobileFeed.dataWarningBadge")} content={t("mobileFeed.dataWarningTooltip")} label={t("mobileFeed.dataWarningBadge")}>{t("mobileFeed.dataWarningBadge")}</InfoTip>
          </span>
        )}
      </div>

      {localFailure?.kind === "content" && previewError}
      {memo && <ActivityMemo key={activity.id} memo={memo} memoTruncated={resolvedMemo?.truncated} generated={resolvedMemo?.authored === false} activityId={activity.id} />}

      {/* 핵심 세 지표는 가로로, 추가 측정값은 보조 행에 표시한다. */}
      <div className={`mobile-feed-stats${paceFirst ? " mobile-feed-stats--run" : ""}`} data-testid={paceFirst ? `${discipline}-card-primary` : undefined}>
        {[
          ...(showsMetric(distanceM) ? [{ metric: distance, label: t("mobileFeed.statDistance") }] : []),
          ...(paceFirst ? [{ metric: pace, label: tActivity("stat.avgPace") }] : elev ? [{ metric: elev, label: t("mobileFeed.statElev") }] : []),
        ].map(({ metric, label }) => <div key={label} className="mobile-feed-stat">
          <div className="mobile-feed-stat-label"><GlossaryText>{label}</GlossaryText></div>
          <div className="mobile-feed-stat-value">{metric ? <>{metric.value}{metric.separator}<span className="mobile-feed-stat-unit">{metric.unit}</span></> : "—"}</div>
        </div>)}
        <div className="mobile-feed-stat">
          <div className="mobile-feed-stat-label"><GlossaryText>{t(`homeMetrics.${durationLabelBasis({ ...s, ...span }, sd.usingMoving)}`)}</GlossaryText></div>
          <div className="mobile-feed-stat-value">{dur ?? "—"}</div>
        </div>
        {achievements.length > 0 && <Link to={`/activity/${activity.id}?tab=segments`} className="mobile-feed-achievement-count" aria-label={tActivity("card.achievementHighlights", { count: achievements.length })}>
          <span className="mobile-feed-achievement-label">{tActivity("card.achievementHighlightsLabel")}</span>
          <span className="mobile-feed-achievement-number"><Medal size={ICON_SIZE.md} aria-hidden="true" /><span>{achievements.length}</span></span>
        </Link>}
      </div>



      <div className="mobile-feed-secondary-stats" data-testid={discipline === "run" ? "run-card-secondary" : undefined}>
        {[
          ...(!paceFirst && spd ? [{ label: t("mobileFeed.statSpeed"), value: spd.value, unit: spd.unit }] : []),
          ...(hasHr ? [{ label: t("homeMetrics.avgHeartRate"), value: Math.round(heartRate), unit: "bpm" }] : []),
          ...(discipline === "run" && elev ? [{ label: t("mobileFeed.statElev"), value: elev.value, unit: elev.unit }] : []),
          ...(discipline === "run" && hasRunningPower
            ? [{ label: tActivity("stat.runningPower"), value: Math.round(runningPower!), unit: "W" }] : []),
        ].map(stat => <span key={stat.label} className="mobile-feed-secondary-stat">
          <span className="mobile-feed-secondary-label"><GlossaryText>{stat.label}</GlossaryText></span>
          <span aria-hidden="true">·</span>
          <span className="mobile-feed-secondary-value">{stat.value}</span>{" "}
          <span className="mobile-feed-secondary-unit"><GlossaryText>{stat.unit}</GlossaryText></span>
        </span>)}
      </div>

      {achievements.length > 0 && <div className="mobile-feed-achievements">
        {achievements.map((achievement, index) => <Link key={`${achievement.segmentId}-${index}`} to={`/activity/${activity.id}?tab=segments`} className="mobile-feed-achievement">
          <span className="mobile-feed-achievement-name">{achievement.segmentName}</span>{" "}
          <strong className="mobile-feed-achievement-type">{achievement.type}</strong>{" "}
          <span className="mobile-feed-achievement-time">({achievement.time})</span>
        </Link>)}
      </div>}

      {/* 원본 경로 전체를 유지한 가로형 지도. */}
      <MobileRouteThumbnail activity={activity} priority={priority} content={content} />

      {/* 좋아요의 실제 합계와 상호작용을 같은 행에 둔다. */}
      <div className="mobile-feed-social">
        <ActivitySocialFooter activity={activity} presentation="feed" commentsPreview={localContentVisible?.comments ?? (commentPreview?.viewerId === user?.uid && commentPreview?.sourceRevision === sourceRevision ? commentPreview.comments : undefined)} />
        {localFailure?.kind === "comments" && previewError}
      </div>
    </article>
  );
}

export default function MobileFeedPage({
  activities, loading, error = false, verificationBlocked = false, unavailableMessage, onRetry, hasMore, loadingMore, onLoadMore, currentUserId = null, subscriptionIds = [],
  activitySearch,
  feedNavigationKey,
  feedScope,
  sportFilter: controlledSportFilter,
  datePreset: controlledDatePreset,
  hasUnfilteredActivity = null,
  anonIntro,
}: MobileFeedPageProps) {
  const { t } = useTranslation("dashboard");
  const { user, loading: authLoading } = useAuth();
  const searchActive = activitySearch?.active ?? false;
  const sportFilter = controlledSportFilter ?? "all";
  const datePreset = controlledDatePreset ?? "all";
  const location = useLocation();
  const routeKey = `${location.key}:${location.search}`;
  const { memory } = useActivityListMemory();
  const depthScope = feedSessionKey(memory ?? user);
  const filterScope = `${sportFilter}:${datePreset}:${feedScope}`;
  const baseRenderKey = `${depthScope}:${feedNavigationKey ?? routeKey}::${filterScope}`;
  const renderKey = searchActive ? JSON.stringify([baseRenderKey, activitySearch!.searchedKeyword]) : baseRenderKey;
  const [depth, setDepth] = useState<{ key: string; limit: number }>();
  const renderLimit = depth?.key === renderKey ? depth.limit : memory?.renderLimit(renderKey) ?? MOBILE_FEED_RENDER_INITIAL;
  const extendRenderLimit = () => {
    const limit = renderLimit + MOBILE_FEED_RENDER_STEP;
    memory?.saveRenderLimit(renderKey, limit);
    setDepth({ key: renderKey, limit });
  };
  const subscriptionIdSet = useMemo(() => new Set(subscriptionIds), [subscriptionIds]);
  const signedIn = !!user && !user.isAnonymous;
  const effectiveFeedScope = signedIn ? feedScope : "all";
  // 측정 오류 trivial 활동(거리<100m 또는 시간<60s) 항상 숨김.
  const mergeSearchActivities = (results: Activity[], query: string) => {
    const keyword = query.toLowerCase();
    const merged = new Map(results.map((activity) => [activity.id, activity]));
    for (const activity of activities) {
      if (`${activity.description ?? ""} ${activity.nickname ?? ""} ${activity.type ?? ""}`.toLowerCase().includes(keyword)) {
        merged.set(activity.id, activity);
      }
    }
    return [...merged.values()].sort(compareActivityFeedOrder);
  };
  const sourceActivities = searchActive ? mergeSearchActivities(activitySearch!.allResults, activitySearch!.searchedKeyword) : activities;
  const cutoff = datePreset === "all"
    ? 0
    : datePreset === "year"
      ? seoulYearStartMs(Date.now())
      : Date.now() - (datePreset === "7d" ? 7 : datePreset === "30d" ? 30 : 90) * 86400000;
  const matchesFeed = (activity: Activity) => {
    if (isTrivialActivity(activity) || sportFilter !== "all" && getDiscipline(activity.type) !== sportFilter || cutoff > 0 && !(activity.startTime >= cutoff)) return false;
    if (effectiveFeedScope === "following") return activity.userId === currentUserId || subscriptionIdSet.has(activity.userId);
    if (effectiveFeedScope === "self") return currentUserId != null && activity.userId === currentUserId;
    return true;
  };
  // 종목·기간은 서버가 쿼리로 거른다. 위 판정은 이전 서버로 내려간 경우의 안전망이라 결과가 같다.
  // 빈 결과의 문구: 이미 받은 활동이 걸러졌거나, 필터 없이 활동이 있거나 있는지 모르면 "조건에 맞는 활동 없음".
  const feedFiltersActive = sportFilter !== "all" || datePreset !== "all";
  const showNoMatches = activities.length > 0 || feedFiltersActive && hasUnfilteredActivity !== false;
  // 빈 전체 피드에서는 추가 조회 없이 기존 기록을 가져오는 경로도 제공한다.
  const showImportActions = !showNoMatches || (effectiveFeedScope === "all" && hasUnfilteredActivity === null);
  const filteredActivities = sourceActivities.filter(matchesFeed);
  const firstSearchPage = activitySearch?.firstPage;
  const firstSearchCount = firstSearchPage && searchActive
    ? mergeSearchActivities(firstSearchPage.results, activitySearch!.searchedKeyword).filter(matchesFeed).length : 0;
  useSearchResultsAnalytics({
    category: "activity", query: activitySearch?.searchedKeyword ?? "",
    ready: searchActive && Boolean(firstSearchPage) && !authLoading && !activitySearch?.loading && !activitySearch?.error,
    count: Math.min(firstSearchCount, MOBILE_FEED_RENDER_INITIAL),
    hasMore: Boolean(firstSearchPage?.hasMore) || firstSearchCount > MOBILE_FEED_RENDER_INITIAL,
  });
  const moreCandidates = !searchActive && hasMore;
  const renderedActivities = filteredActivities.slice(0, renderLimit);
  const cardsLoading = searchActive ? activitySearch!.loading : loading;
  const visibleCards = cardsLoading ? [] : renderedActivities;
  const retainedBase = useRef<{ key: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!searchActive) retainedBase.current = { key: baseRenderKey, ids: new Set(visibleCards.map(activity => activity.id)) };
  }, [baseRenderKey, searchActive, visibleCards]);
  const visibleIds = new Set(visibleCards.map(activity => activity.id));
  // Keep previously mounted base cards on the same keyed list while searching.
  // A card that also matches the search keeps its comment and photo state.
  const retained = searchActive && retainedBase.current?.key === baseRenderKey ? retainedBase.current.ids : null;
  const hiddenBase = retained ? activities.filter(activity => retained.has(activity.id) && !visibleIds.has(activity.id) && matchesFeed(activity)) : [];
  const cards = [...visibleCards, ...hiddenBase].map((activity, index) => <CompactActivityCard key={`activity:${activity.id}`} activity={activity}
    hidden={index >= visibleCards.length} priority={index < Math.min(2, visibleCards.length)} />);
  const retryMeasurement = useJourneyReadiness("feed_first_content", "web_home_feed", "feed_initial", true,
    renderKey, user, authLoading || (searchActive ? activitySearch!.loading : loading) ? null
      : (searchActive ? activitySearch!.error : error) ? "error" : filteredActivities.length ? "success" : "empty");
  const hasHiddenLocalItems = filteredActivities.length > renderedActivities.length;
  // 경고 문구를 누르면 해소하는 곳으로 — 지금 주소의 다른 조건은 두고 해당 조건만 바꾼 주소로 간다.
  const feedHref = (changes: Record<string, string>) => {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(changes)) params.set(key, value);
    return `${location.pathname}?${params}`;
  };
  // 구독 범위를 아직 쓸 수 없다는 문구를 누르면 전체 범위로 바꾼다.
  if (unavailableMessage) return <div role="status" style={{ padding: "var(--space-6)" }}><Text as="p" variant="bodySmall" tone="secondary"><Resolvable resolve={{ to: feedHref({ scope: "all" }) }}>{unavailableMessage}</Resolvable></Text></div>;
  return (
    <div className="dashboard-home" data-testid="H1-2" style={{ overscrollBehavior: "contain" }}>
      <Text as="h1" className="sr-only">{t("mobileFeed.homeTitle")}</Text>
      <Text as="h2" className="sr-only">{t(signedIn ? "mobileFeed.feedTitle" : "mobileFeed.publicTitle")}</Text>
      {!authLoading && !signedIn && anonIntro}

      {/* 활동 피드 */}
      {(searchActive ? activitySearch!.loading : loading) && (
        <MobileFeedSkeleton />
      )}

      {!searchActive && !loading && error && (
        <div role="alert" className="mobile-feed-state">
          <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)", marginBottom: "var(--space-2)" }}>{t(activities.length > 0 ? "feed.partialError.title" : "feed.error.title")}</div>
          <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-2)", marginBottom: "var(--space-4)" }}>{t(verificationBlocked ? "feed.verificationBlocked" : activities.length > 0 ? "feed.partialError.description" : "feed.error.description")}</div>
          {onRetry && <Button variant="primary" size="sm" onClick={() => { retryMeasurement(); onRetry?.(); }}>{t(activities.length > 0 ? "feed.partialError.retry" : "feed.error.retry")}</Button>}
        </div>
      )}

      {searchActive && !activitySearch!.loading && activitySearch!.error && (
        <div role="alert" className="mobile-feed-state">
          <div style={{ fontSize: "var(--fs-sm)", marginBottom: "var(--space-4)" }}>{t(filteredActivities.length > 0 ? "feed.partialError.title" : "feed.error.title")}</div>
          <Button variant="primary" size="sm" onClick={() => { retryMeasurement(); activitySearch!.retry(); }}>{t("feed.error.retry")}</Button>
        </div>
      )}

      {!(searchActive ? activitySearch!.loading || activitySearch!.error : loading || error) && filteredActivities.length === 0 && (
        <div className="mobile-feed-state">
          <div aria-hidden="true" style={{ fontSize: "var(--fs-4xl)", marginBottom: 'var(--space-3)' }}>{sportFilter === "all" ? getDisciplineIcon(null) : <SportIcon sport={sportFilter} size={ICON_SIZE.xl} style={{ margin: "0 auto" }} />}</div>
          <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)", marginBottom: 'var(--space-2)' }}>{(searchActive && activitySearch!.hasMoreServerResults || moreCandidates) ? t("feed.search.morePossibleTitle") : searchActive ? t("feed.search.emptyTitle") : showNoMatches ? t("feed.noMatches.title") : t("mobileFeed.emptyTitle")}</div>
          <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-2)" }}>{(searchActive && activitySearch!.hasMoreServerResults || moreCandidates) ? t("feed.search.morePossibleDescription") : searchActive ? t("feed.search.emptyDescription")
            // 「필터나 기간을 바꿔…」 → 종목·기간을 전체로, 「Strava를 연동하거나…」 → 연결 화면.
            : showNoMatches ? <Resolvable resolve={feedFiltersActive ? { to: feedHref({ sport: "all", date: "all" }) } : undefined}>{t("feed.noMatches.description")}</Resolvable>
            : <Resolvable resolve={signedIn ? { to: "/settings/connections" } : undefined}>{t("mobileFeed.emptyDesc")}</Resolvable>}</div>
          {signedIn && !searchActive && !hasMore && activities.length === 0 && showImportActions && <div className="flex gap-3 mt-3"><a href={ORIDER_PLAY_STORE_URL}>Google Play</a><a href={ORIDER_APP_STORE_URL}>App Store</a><Link to="/athlete/me/activities?import=1">{t("todayStrip.importHistory")}</Link></div>}

        </div>
      )}
      <div>
        {cards}
      </div>

      {!(searchActive ? activitySearch!.loading || activitySearch!.error : loading || error) && (hasHiddenLocalItems || (searchActive ? activitySearch!.hasMoreServerResults : hasMore)) && (
        <div style={{ padding: "var(--space-3) var(--space-4)" }}>
          <Button data-testid="H1-2-3" variant="secondary" size="sm"
            onClick={() => {
              if (hasHiddenLocalItems) {
                extendRenderLimit();
              } else if (searchActive) {
                extendRenderLimit();
                activitySearch!.loadMoreServer();
              } else {
                onLoadMore();
              }
            }}
            disabled={searchActive ? activitySearch!.loadingMore : loadingMore}
          >
            {(searchActive ? activitySearch!.loadingMore : loadingMore) ? t("mobileFeed.loadingMore") : t("mobileFeed.loadMore")}
          </Button>
        </div>
      )}

    </div>
  );
}
