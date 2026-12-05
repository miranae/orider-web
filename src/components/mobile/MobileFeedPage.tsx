import ActivityVisibilityBadge from "../activity/ActivityVisibilityBadge";
import { activityVisibilityKeys } from "../../utils/activityVisibility";
import type { DiscoveryActivity } from "../../services/activityDiscovery";
import { useJourneyReadiness } from "../../hooks/useJourneyReadiness";
import { useLocation } from "react-router-dom";
import { feedSessionKey, readFeedDepth, saveFeedDepth } from "../../services/feedNavigationDepth";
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
import type { Activity } from "@shared/types";
import type { ActivityFeedContent, ActivityFeedContentProjection } from "@shared/types/activity-feed-content";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { activityFeedContentPreviewUrl, activityFeedSourceRevision, boundedFeedContent, resolveActivityMemo, loadLocalActivityFeedContent, loadActivityFeedComments } from "../../services/activityFeedContent";
import { logClientError } from "../../services/errorLogger";
import Avatar from "../Avatar";
import ActivityFeedVideo from "../activity/ActivityFeedVideo";
import ActivitySocialFooter from "../activity/ActivitySocialFooter";
import { activityTimestampParts, toLocalDate } from "../../utils/dateUtils";
import { getDiscipline, getDisciplineIcon, getDisciplineLabelKey } from "../../utils/disciplineFilter";
import { Button, Card, Text, buttonClass } from "../../theme/components";
import { useAuth } from "../../contexts/AuthContext";
import { isTrivialActivity } from "../../utils/activityFilter";
import { resolveDuration, resolveAvgSpeedKph, durationLabelBasis } from "../../utils/activityTime";
import { isImplausibleAvgSpeed, isImplausibleActivity } from "../../utils/activitySanity";
import type { ActivityFeedScope, useActivitySearch } from "../../hooks/useActivities";
import ActivityRouteThumbnail from "../activity/ActivityRouteThumbnail";
import type { DashboardDatePreset, DashboardSportFilter } from "../../hooks/useDashboardPreferences";
import { useLocale } from "../../contexts/LocaleContext";
import { formatDistance, formatElev, formatPace, formatSpeed } from "../../utils/units";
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
  unavailableMessage?: string;
  onRetry?: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  activitySearch?: ReturnType<typeof useActivitySearch>;
  feedNavigationKey?: string;
  showYearRecapBanner?: boolean;
  currentUserId?: string | null;
  friendIds?: string[];
  subscriptionIds?: readonly string[];
  feedScope: ActivityFeedScope;
  sportFilter?: SportFilter;
  datePreset?: DashboardDatePreset;
  runningJourney?: ReactNode;
  /** 필터 결과가 비었을 때 필터 없이도 활동이 있는지(useActivities 의 확인 결과). false 일 때만 "아직 활동 없음". */
  hasUnfilteredActivity?: boolean | null;
}

function formatDur(ms: number): string {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h\u00a0${m}m` : `${m}m`;
}

function MobileFeedSkeleton() {
  return (
    <div aria-hidden="true" className="mobile-feed-skeleton">
      {[0, 1, 2].map((idx) => (
        <div key={idx} style={{ borderBottom: "1px solid var(--line-soft)", padding: "14px 16px" }}>
          <div className="flex items-center gap-2.5" style={{ marginBottom: "var(--space-3)" }}>
            <div style={{ width: 34, height: 34, borderRadius: "50%", background: "var(--bg-3)" }} />
            <div style={{ flex: 1 }}>
              <div style={{ width: 92, height: 12, borderRadius: "var(--r-sm)", background: "var(--bg-3)", marginBottom: "var(--space-1-5)" }} />
              <div style={{ width: 54, height: 10, borderRadius: "var(--r-sm)", background: "var(--bg-2)" }} />
            </div>
            <div style={{ width: 52, height: 22, borderRadius: "var(--r-sm)", background: "var(--bg-2)" }} />
          </div>
          <div style={{ width: "68%", height: 16, borderRadius: "var(--r-sm)", background: "var(--bg-3)", marginBottom: "var(--space-3)" }} />
          <div style={{ aspectRatio: "var(--feed-thumb-aspect)", margin: "0 -16px 12px", background: "var(--bg-2)" }} />
          <div className="mobile-feed-stats">
            {[0, 1, 2, 3].map((i) => (
              <div key={i}>
                <div style={{ width: 36, height: 9, borderRadius: "var(--r-sm)", background: "var(--bg-2)", marginBottom: "var(--space-1-5)" }} />
                <div style={{ width: 44, height: 14, borderRadius: "var(--r-sm)", background: "var(--bg-3)" }} />
              </div>
            ))}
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
  return <div className="mobile-feed-memo">
    <p ref={paragraphRef} className={[!expanded && "mobile-feed-memo-collapsed", generated && "mobile-feed-memo-generated"].filter(Boolean).join(" ") || undefined}>{memo}</p>
    {/* "더 보기"는 본문과 같은 17 Regular 청록 글자 링크로 읽힌다. */}
    {overflowing && <button type="button" className="mobile-feed-memo-more" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{t(expanded ? "card.memoLess" : "card.memoMore")}</button>}
    {memoTruncated && <Link to={`/activity/${activityId}`} className="mobile-feed-memo-more">{t("card.memoMore")}</Link>}
  </div>;
}

/** 시안과 일치하는 컴팩트 모바일 활동 카드 */
export function CompactActivityCard({ activity: rawActivity, priority = false, hidden = false, authorNickname }: {
  activity: Activity; priority?: boolean; hidden?: boolean; authorNickname?: string | null;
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
    if (typeof IntersectionObserver === "undefined") load();
    else {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
      });
      if (cardRef.current) observer.observe(cardRef.current);
      return () => { observer.disconnect(); controller.abort(); };
    }
    return () => controller.abort();
  }, [activity.id, activity.commentCount, services, user, sourceRevision, contentRetry]);
  const localDay = toLocalDate(Date.now());
  const timestamp = useMemo(() => activityTimestampParts(activity.startTime, i18n.language, new Date(`${localDay}T12:00:00`).getTime()), [activity.startTime, i18n.language, localDay]);
  const occurredAt = timestamp ? timestamp.day === "date" ? `${timestamp.date} ${timestamp.time}` : t(`mobileFeed.occurred.${timestamp.day}`, { time: timestamp.time }) : t("mobileFeed.occurred.unknown");
  const device = activity.sourceMeta?.deviceModel?.trim();
  const region = activity.regionName?.trim();
  const s = activity.summary;
  const sourceRecord = stravaRecordOf(activity);
  const { units } = useLocale();
  const { t: tActivity } = useTranslation("activity");
  const previewError = localFailure?.viewerId === (user?.uid ?? null) && localFailure.sourceRevision === sourceRevision
    ? <div className="mobile-feed-content-error" role="alert">
      <span>{tActivity(localFailure.kind === "content" ? "card.contentLoadError" : "card.commentsLoadError")}</span>
      <Button variant="ghost" size="sm" onClick={() => setContentRetry(value => value + 1)}>{tActivity("card.contentRetry")}</Button>
    </div> : null;

  const distanceM = sourceRecord ? sourceRecord.distance : s.distance;
  const knownDistance = Number.isFinite(distanceM) && distanceM != null && distanceM >= 0;
  const distance = knownDistance ? formatDistance(distanceM!, units, sourceRecord ? 2 : 1) : "—";
  // #236: 정지 큰 활동은 이동시간 우선 (상세·데스크톱 카드와 동일 정책 — resolveDuration 공유).
  const sd = resolveDuration({ ...s, stravaRecord: sourceRecord, startTime: activity.startTime, endTime: activity.endTime });
  const knownDuration = Number.isFinite(sd.displayMs) && sd.displayMs >= 0;
  const dur = knownDuration ? formatDur(sd.displayMs) : "—";
  const elevationM = sourceRecord ? sourceRecord.total_elevation_gain : s.elevationGain;
  const elev = elevationM != null && Number.isFinite(elevationM) && elevationM >= 0 ? formatElev(elevationM, units) : "—";
  // 평균 속도도 시간 기준과 일치 — 전환 시 거리/이동시간, 아니면 거리/경과 (#236 후속).
  const elapsedSpd = knownDistance && Number.isFinite(s.ridingTimeMillis) && s.ridingTimeMillis > 0
    ? (s.distance / 1000) / (s.ridingTimeMillis / 3600000)
    : Number.NaN;
  const spdNum = knownDistance && knownDuration
    ? distanceM === 0 && sd.displayMs > 0 ? 0 : resolveAvgSpeedKph(distanceM!, sd, elapsedSpd, sourceRecord)
    : Number.NaN;
  const author = useActivityAuthor(activity, authorNickname === undefined);
  const nickname = authorNickname?.trim() || author.nickname || t("mobileFeed.defaultRider");
  const discipline = getDiscipline(activity.type);
  const activitySport = getHomeActivitySport(activity);
  const achievements = activity.topAchievements?.slice(0, 3) ?? [];
  const activitySportLabel = activitySport === "mtb" ? t("common:sport.mtb")
    : activitySport === "trekking" ? t("common:sport.hike")
    : activitySport === "indoor-bike" ? `${t("common:sport.indoor")} ${t(getDisciplineLabelKey("bike"))}`
    : t(getDisciplineLabelKey(discipline));
  // 비현실 속도(GPS noise/오등록) 가드 — 광고 유입자 첫인상 신뢰성 보호.
  const spdImplausible = isImplausibleAvgSpeed(spdNum, discipline ?? undefined);
  const spd = Number.isFinite(spdNum) && spdNum >= 0 && !spdImplausible ? formatSpeed(spdNum / 3.6, units, "bike") : "—";
  const pace = spdNum > 0 && !spdImplausible ? formatPace(3600 / spdNum, units) : "—";
  const heartRate = sourceRecord ? sourceRecord.average_heartrate : s.averageHeartRate;
  const power = sourceRecord ? sourceRecord.average_watts : s.averagePower ?? activity.avgPower;
  const hasHr = heartRate != null && heartRate > 0 && !isImplausibleActivityHeartRate(heartRate);
  const runningPower = power;
  const hasRunningPower = runningPower != null && Number.isFinite(runningPower) && runningPower > 0;
  const showDataWarning = isImplausibleActivity({
    distanceM: s.distance,
    durationMs: s.ridingTimeMillis,
    avgKph: spdNum,
    maxKph: s.maxSpeed,
    discipline: discipline ?? undefined,
  });

  return (
    <article ref={cardRef} hidden={hidden} data-scroll-anchor={hidden ? undefined : activity.id} data-testid="H1-2-1" className="mobile-feed-card">
      <Link
        to={`/activity/${activity.id}`}
        aria-label={activity.description || t("mobileFeed.defaultActivity")}
        title={visibilityLabel}
        className="absolute inset-0 rounded-[var(--r-md)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--lime)]"
        style={{ zIndex: 1 }}
      />
      {/* 작성자 아래에 종목과 제목을 배치해 활동의 맥락부터 읽는다. */}
      <div className="mobile-feed-card-header">
        <span className="mobile-feed-card-avatar"><Avatar userId={activity.userId} name={nickname} imageUrl={activity.profileImage} size={40} className="mobile-feed-author-avatar" /></span>
        <div className="mobile-feed-card-identity">
          <Text as="div" variant="bodySmall" size="md" weight={600} tone="primary" className="mobile-feed-author-name">{nickname}</Text>
          <Text as="div" variant="caption" size="sm" tone="tertiary" className="mobile-feed-activity-metadata">
            <time dateTime={timestamp?.iso}>{occurredAt}</time>
            {device && <span>{`·\u00a0${device}`}</span>}
            {region && <span>{`·\u00a0${region}`}</span>}
            <ActivityVisibilityBadge value={activity.visibility} />
          </Text>
        </div>
        <span className="mobile-feed-card-sport" role="img" aria-label={activitySportLabel}>
          {activitySport ? <HomeActivitySportIcon sport={activitySport} size={ICON_SIZE.lg} /> : getDisciplineIcon(null)}
        </span>
        <Text as="h3" variant="title" size="xl" weight={700} tone="primary" className="mobile-feed-activity-title">
          {activity.description || t("mobileFeed.defaultActivity")}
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
      <div className={`mobile-feed-stats${discipline === "run" ? " mobile-feed-stats--run" : ""}`} data-testid={discipline === "run" ? "run-card-primary" : undefined}>
        {(discipline === "run" ? [
          { v: distance, u: "", l: t("mobileFeed.statDistance") },
          { v: pace, u: "", l: tActivity("stat.avgPace") },
          { v: dur, u: "", time: true, l: t(`homeMetrics.${durationLabelBasis({ ...s, startTime: activity.startTime, endTime: activity.endTime }, sd.usingMoving)}`) },
        ] : [
          { v: distance, u: "", l: t("mobileFeed.statDistance") },
          { v: elev, u: "", l: t("mobileFeed.statElev") },
          { v: dur, u: "", time: true, l: t(`homeMetrics.${durationLabelBasis({ ...s, startTime: activity.startTime, endTime: activity.endTime }, sd.usingMoving)}`) },
        ]).map(stat => {
          const measurement = !stat.time && /^(.*?)(\/km|\/mi|km\/h|mph|km|mi|ft|m)$/.exec(stat.v);
          return <div key={stat.l} className="mobile-feed-stat">
            <div className="mobile-feed-stat-label"><GlossaryText>{stat.l}</GlossaryText></div>
            <div className="mobile-feed-stat-value">{measurement ? <>{measurement[1]}{"\u00a0"}<span className="mobile-feed-stat-unit">{measurement[2]}</span></> : stat.v}</div>
          </div>;
        })}
        {achievements.length > 0 && <Link to={`/activity/${activity.id}?tab=segments`} className="mobile-feed-achievement-count" aria-label={tActivity("card.achievementHighlights", { count: achievements.length })}>
          <span className="mobile-feed-achievement-label">{tActivity("card.achievementHighlightsLabel")}</span>
          <span className="mobile-feed-achievement-number"><Medal size={ICON_SIZE.md} aria-hidden="true" /><span>{achievements.length}</span></span>
        </Link>}
      </div>



      <div className="mobile-feed-secondary-stats" data-testid={discipline === "run" ? "run-card-secondary" : undefined}>
        {[
          ...(discipline !== "run" ? [{ label: t("mobileFeed.statSpeed"), value: spd }] : []),
          ...(hasHr ? [{ label: t("homeMetrics.avgHeartRate"), value: `${Math.round(heartRate)}bpm` }] : []),
          ...(discipline === "run" ? [{ label: t("mobileFeed.statElev"), value: elev }] : []),
          ...(discipline === "run" && hasRunningPower
            ? [{ label: tActivity("stat.runningPower"), value: `${Math.round(runningPower!)}W` }] : []),
        ].map(stat => {
          const measurement = /^(.*?)(km\/h|mph|bpm|ft|m|W)$/.exec(stat.value);
          return <span key={stat.label} className="mobile-feed-secondary-stat">
            <span className="mobile-feed-secondary-label"><GlossaryText>{stat.label}</GlossaryText></span>
            <span aria-hidden="true">·</span>
            <span className="mobile-feed-secondary-value">{measurement ? measurement[1] : stat.value}</span>
            {measurement && <> <span className="mobile-feed-secondary-unit"><GlossaryText>{measurement[2]}</GlossaryText></span></>}
          </span>;
        })}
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
  activities, loading, error = false, unavailableMessage, onRetry, hasMore, loadingMore, onLoadMore, showYearRecapBanner = false, currentUserId = null, friendIds = [], subscriptionIds = [],
  activitySearch,
  feedNavigationKey,
  feedScope,
  sportFilter: controlledSportFilter,
  datePreset: controlledDatePreset,
  runningJourney,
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
  const depthScope = `${feedSessionKey(user)}:render`;
  const filterScope = `${sportFilter}:${datePreset}:${feedScope}`;
  const baseRenderKey = `${depthScope}:${feedNavigationKey ?? routeKey}::${filterScope}`;
  const renderKey = searchActive ? `${depthScope}:${routeKey}:${activitySearch!.searchedKeyword}:${filterScope}` : baseRenderKey;
  const [depth, setDepth] = useState<{ key: string; limit: number }>();
  const renderLimit = depth?.key === renderKey ? depth.limit : readFeedDepth(renderKey, MOBILE_FEED_RENDER_INITIAL);
  const extendRenderLimit = () => {
    const limit = renderLimit + MOBILE_FEED_RENDER_STEP;
    saveFeedDepth(renderKey, limit);
    setDepth({ key: renderKey, limit });
  };
  const subscriptionIdSet = useMemo(() => new Set(subscriptionIds), [subscriptionIds]);
  const friendIdSet = useMemo(() => new Set(friendIds), [friendIds]);
  const signedIn = !!user && !user.isAnonymous;
  const effectiveFeedScope = signedIn ? feedScope : "all";
  // 측정 오류 trivial 활동(거리<100m 또는 시간<60s) 항상 숨김.
  const sourceActivities = searchActive ? (() => {
    const keyword = activitySearch!.searchedKeyword.toLowerCase();
    const merged = new Map(activitySearch!.allResults.map((activity) => [activity.id, activity]));
    for (const activity of activities) {
      if (`${activity.description ?? ""} ${activity.nickname ?? ""} ${activity.type ?? ""}`.toLowerCase().includes(keyword)) {
        merged.set(activity.id, activity);
      }
    }
    return [...merged.values()].sort(compareActivityFeedOrder);
  })() : activities;
  const cutoff = datePreset === "all"
    ? 0
    : datePreset === "year"
      ? seoulYearStartMs(Date.now())
      : Date.now() - (datePreset === "7d" ? 7 : datePreset === "30d" ? 30 : 90) * 86400000;
  const matchesFeed = (activity: Activity) => {
    if (isTrivialActivity(activity) || sportFilter !== "all" && getDiscipline(activity.type) !== sportFilter || cutoff > 0 && !(activity.startTime >= cutoff)) return false;
    if (effectiveFeedScope === "following") return activity.userId === currentUserId || subscriptionIdSet.has(activity.userId);
    if (effectiveFeedScope === "friends") return activity.userId === currentUserId || friendIdSet.has(activity.userId);
    if (effectiveFeedScope === "self") return currentUserId != null && activity.userId === currentUserId;
    return true;
  };
  // 종목·기간은 서버가 쿼리로 거른다. 위 판정은 이전 서버로 내려간 경우의 안전망이라 결과가 같다.
  // 빈 결과의 문구: 이미 받은 활동이 걸러졌거나, 필터 없이 활동이 있거나 있는지 모르면 "조건에 맞는 활동 없음".
  const feedFiltersActive = sportFilter !== "all" || datePreset !== "all";
  const showNoMatches = activities.length > 0 || feedFiltersActive && hasUnfilteredActivity !== false;
  const filteredActivities = sourceActivities.filter(matchesFeed);
  const moreCandidates = !searchActive && effectiveFeedScope === "following" && hasMore;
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
  const firstCardCount = visibleCards.length ? 1 : 0;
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
  const supportingCards = (
    <>
      {showYearRecapBanner && (
        <div style={{ padding: "var(--space-3) var(--space-4)", borderBottom: "1px solid var(--line-soft)" }}>
          <Card padding="none" style={{ padding: "var(--space-4)", borderColor: "var(--lime)" }}>
            <Text variant="eyebrow" tone="secondary">{t("yearRecap.eyebrow")}</Text>
            <Text as="h2" variant="subtitle" weight={700} style={{ display: "block", marginTop: "var(--space-1)", color: "var(--ink-0)" }}>{t("yearRecap.title")}</Text>
            <Text variant="bodySmall" tone="tertiary" style={{ display: "block", marginTop: "var(--space-1)", marginBottom: "var(--space-3)" }}><GlossaryText>{t("yearRecap.desc")}</GlossaryText></Text>
            <Link to="/athlete/me/records" className={buttonClass({ variant: "primary", size: "sm", block: true })} style={{ textDecoration: "none" }}>{t("yearRecap.cta")}</Link>
          </Card>
        </div>
      )}
    </>
  );

  // 구독 범위를 아직 쓸 수 없다는 문구를 누르면 전체 범위로 바꾼다.
  if (unavailableMessage) return <div role="status" style={{ padding: "var(--space-6)" }}><Text as="p" variant="bodySmall" tone="secondary"><Resolvable resolve={{ to: feedHref({ scope: "all" }) }}>{unavailableMessage}</Resolvable></Text></div>;
  return (
    <div className="dashboard-home" data-testid="H1-2" style={{ overscrollBehavior: "contain" }}>
      <Text as="h1" className="sr-only">{t("mobileFeed.homeTitle")}</Text>
      <Text as="h2" className="sr-only">{t(signedIn ? "mobileFeed.feedTitle" : "mobileFeed.publicTitle")}</Text>
      {!authLoading && !signedIn && anonIntro}

      {signedIn && sportFilter === "run" && runningJourney && (
        <div data-testid="mobile-owner-running-journey" className="space-y-3">{runningJourney}</div>
      )}

      {/* 활동 피드 */}
      {(searchActive ? activitySearch!.loading : loading) && (
        <MobileFeedSkeleton />
      )}

      {!searchActive && !loading && error && (
        <div role="alert" style={{ padding: "var(--space-8) var(--space-6)", textAlign: "center" }}>
          <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)", marginBottom: "var(--space-2)" }}>{t(activities.length > 0 ? "feed.partialError.title" : "feed.error.title")}</div>
          <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-2)", marginBottom: "var(--space-4)" }}>{t(activities.length > 0 ? "feed.partialError.description" : "feed.error.description")}</div>
          {onRetry && <Button variant="primary" size="sm" onClick={() => { retryMeasurement(); onRetry?.(); }}>{t(activities.length > 0 ? "feed.partialError.retry" : "feed.error.retry")}</Button>}
        </div>
      )}

      {searchActive && !activitySearch!.loading && activitySearch!.error && (
        <div role="alert" style={{ padding: "var(--space-8) var(--space-6)", textAlign: "center" }}>
          <div style={{ fontSize: "var(--fs-sm)", marginBottom: "var(--space-4)" }}>{t(filteredActivities.length > 0 ? "feed.partialError.title" : "feed.error.title")}</div>
          <Button variant="primary" size="sm" onClick={() => { retryMeasurement(); activitySearch!.retry(); }}>{t("feed.error.retry")}</Button>
        </div>
      )}

      {!(searchActive ? activitySearch!.loading || activitySearch!.error : loading || error) && filteredActivities.length === 0 && (
        <div style={{ padding: "var(--space-8) var(--space-6)", textAlign: "center" }}>
          <div aria-hidden="true" style={{ fontSize: "var(--fs-4xl)", marginBottom: 'var(--space-3)' }}>{sportFilter === "all" ? getDisciplineIcon(null) : <SportIcon sport={sportFilter} size={ICON_SIZE.xl} style={{ margin: "0 auto" }} />}</div>
          <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)", marginBottom: 'var(--space-2)' }}>{(searchActive && activitySearch!.hasMoreServerResults || moreCandidates) ? t("feed.search.morePossibleTitle") : searchActive ? t("feed.search.emptyTitle") : showNoMatches ? t("feed.noMatches.title") : t("mobileFeed.emptyTitle")}</div>
          <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-2)" }}>{(searchActive && activitySearch!.hasMoreServerResults || moreCandidates) ? t("feed.search.morePossibleDescription") : searchActive ? t("feed.search.emptyDescription")
            // 「필터나 기간을 바꿔…」 → 종목·기간을 전체로, 「Strava를 연동하거나…」 → 연결 화면.
            : showNoMatches ? <Resolvable resolve={feedFiltersActive ? { to: feedHref({ sport: "all", date: "all" }) } : undefined}>{t("feed.noMatches.description")}</Resolvable>
            : <Resolvable resolve={signedIn ? { to: "/settings/connections" } : undefined}>{t("mobileFeed.emptyDesc")}</Resolvable>}</div>
          {signedIn && !searchActive && !hasMore && activities.length === 0 && !showNoMatches && <div className="flex gap-3 mt-3"><a href={ORIDER_PLAY_STORE_URL}>Google Play</a><a href={ORIDER_APP_STORE_URL}>App Store</a><Link to="/athlete/me/activities?import=1">{t("todayStrip.importHistory")}</Link></div>}

        </div>
      )}
      <div>
        {[...cards.slice(0, firstCardCount), <div key="supporting" hidden={cardsLoading}>{supportingCards}</div>, ...cards.slice(firstCardCount)]}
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
