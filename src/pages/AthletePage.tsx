import { publicPageUrl } from "../features/share/publicPageUrl";
import { planCalendarDate } from "@shared/training/planDate";
import SportFilterTabs from "../components/mobile/SportFilterTabs";
import { createYearReadSession } from "../hooks/yearActivitiesRead";
import { loadPublicAthleteTotals, type PublicAthleteTotals, parseAthleteProfile, callAthleteProfile, loadAthleteProfilePreview, type AthleteProfileTotals, type AthletePreview, type AthleteHighlight, type AthletePreviewCursor } from "../services/athleteProfile";
import type { AthletePhoto } from "../components/athlete/AthletePhotoGallery";
import { useAthletePublicPeriod } from "../hooks/useAthletePublicPeriod";
import AthletePublicPeriodExplorer from "../components/athlete/AthletePublicPeriodExplorer";
import { loadActivityDiscovery } from "../services/activityDiscovery";
import { getPublicAthleteRead, invalidatePublicAthleteProfile, PUBLIC_ATHLETE_ACCESS_MS, removePublicAthleteRead, savePublicAthleteRead } from "../services/publicAthleteReadCache";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadSegmentMetadataPage } from "../services/segmentMetadata";
import { acceptedStatsActivities, acceptedTrainingActivities } from "../utils/estimateTSS";
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { useLocalizedNavigate } from "../hooks/useLocalizedNavigate";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import {
  collection, query, where, orderBy, getDocs, limit, startAfter,
  doc, getDoc, onSnapshot,
  type QueryDocumentSnapshot, type DocumentData,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";

import { useToast } from "../contexts/ToastContext";
import { useDialog } from "../contexts/DialogContext";
import { logClientError } from "../services/errorLogger";
import { useDocument } from "../hooks/useFirestore";
import { useMyGroups } from "../hooks/useGroup";
import { cancelFriendRequest, sendFriendRequest } from "../hooks/useFriends";
import { useAuth } from "../contexts/AuthContext";
import { Activity as ActivityIcon, Route, Clock3, Mountain, Search, Pencil, Share2, ArrowUpRight, Trash2 } from "lucide-react";
import TabNav, { RouteTabNav } from "../components/TabNav";
import "./AthletePage.css";
import { CompactActivityCard } from "../components/mobile/MobileFeedPage";
import { useStoredActivitySummaries } from "../hooks/useStoredActivitySummaries";
import AthletePhotoGallery, { athletePhotoIdentity } from "../components/athlete/AthletePhotoGallery";
import AthleteRecentSummary from "../components/athlete/AthleteRecentSummary";
import { activityFeedSourceRevision, boundedFeedContent } from "../services/activityFeedContent";
import { isTrivialActivity } from "../utils/activityFilter";
import { loadAthleteChartActivities, athleteProfileYears } from "../services/athleteMonthlyActivities";
import ActivitySubscriptionButton from "../components/profile/ActivitySubscriptionButton";
import Avatar from "../components/Avatar";
import AthleteActivityChart from "../components/athlete/AthleteActivityChart";
import type { AthletePeriod } from "../components/athlete/athleteProfilePeriods";
import { getDiscipline } from "../utils/disciplineFilter";
import type { Activity } from "@shared/types";
import type { PublicUserProfile } from "../services/publicProfiles";
import type { PdcDoc } from "@shared/types/pdc";
import { usePdc } from "../hooks/usePdc";
import { Button, Card, Chip, IconButton, Text, Input, buttonClass } from "../theme/components";
import SafeImage from "../components/SafeImage";
import { hasDefinitiveRiderProfile } from "@shared/training/pdcRiderGate";
import { ICON_SIZE } from "../theme/tokens/icon";
import { segmentStatusResolve } from "../components/segment/segmentStatusResolve";
import { Resolvable } from "../components/redesign";

function publishedPhotos(activity: Activity) {
  return activity.feedContentV1?.sourceRevision === activityFeedSourceRevision(activity)
    ? boundedFeedContent(activity.feedContentV1)?.photos ?? [] : [];
}

function uniquePhotos(photos: AthletePhoto[]) {
  const seen = new Set<string>();
  return photos.filter(photo => {
    const key = athletePhotoIdentity(photo);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function mostUrgentGear(activities: Activity[]): Activity["gear"] | null {
  const byName = new Map<string, NonNullable<Activity["gear"]>>();
  for (const activity of activities) {
    const gear = activity.gear;
    if (!gear?.name || !gear.maxDistanceKm) continue;
    const prev = byName.get(gear.name);
    if (!prev || gear.totalDistanceKm > prev.totalDistanceKm) byName.set(gear.name, gear);
  }
  return Array.from(byName.values())
    .sort((a, b) => (a.maxDistanceKm! - a.totalDistanceKm) - (b.maxDistanceKm! - b.totalDistanceKm))[0] ?? null;
}

function AthleteIdentityChips({
  pdc,
  activities,
}: {
  pdc: PdcDoc | null;
  activities: Activity[];
}) {
  const { t } = useTranslation("athlete");
  const { t: tFitness } = useTranslation("fitness");
  const chips: ReactNode[] = [];

  if (hasDefinitiveRiderProfile(pdc)) {
    chips.push(
      <Chip key="riderType" variant="accent" dot>
        {tFitness(`riderType.type.${pdc.riderType.type}.label`)}
      </Chip>,
    );
  }

  if (pdc?.stamina != null && Number.isFinite(pdc.stamina)) {
    const pct = Math.max(0, Math.min(100, Math.round(pdc.stamina * 100)));
    chips.push(
      <span key="stamina" className="inline-flex items-center gap-2 rounded-[var(--r-xl)] border border-[var(--line-soft)] px-2.5 py-1">
        <Text as="span" variant="eyebrow" style={{ color: "var(--ink-2)" }}>{t("identity.stamina")}</Text>
        <span style={{ width: 46, height: 5, borderRadius: "var(--r-xl)", background: "var(--bg-3)", overflow: "hidden" }}>
          <span style={{ display: "block", width: `${pct}%`, height: "100%", background: "var(--aqua)" }} />
        </span>
        <Text as="span" variant="mono" style={{ color: "var(--ink-1)" }}>{pct}</Text>
      </span>,
    );
  }

  const gear = mostUrgentGear(activities);
  if (gear?.maxDistanceKm) {
    const remaining = Math.round(gear.maxDistanceKm - gear.totalDistanceKm);
    chips.push(
      <Chip key="gear" variant={remaining <= 0 ? "warning" : "default"} dot>
        {remaining <= 0
          ? t("identity.gearOverdue", { name: gear.name, distance: Math.abs(remaining).toLocaleString() })
          : t("identity.gearRemaining", { name: gear.name, distance: remaining.toLocaleString() })}
      </Chip>,
    );
  }

  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2" style={{ marginTop: "var(--space-3)" }}>
      {chips}
    </div>
  );
}

/**
 * 앱 임베드 내 프로필의 제자리 탭(#2076). [nav] 는 프로필 머리 바로 아래에 붙는 탭 줄,
 * [content] 는 「프로필」이 아닌 탭의 내용이다 — 그동안 프로필 내용은 상태를 둔 채 숨긴다.
 */
export interface AthleteOwnProfileTabs { active: string; nav: ReactNode; content: ReactNode }

/** meUserId: /athlete/me 라우트가 로그인 uid 로 해석해 넘긴다. 없으면 :userId 파라미터. */
export default function AthletePage({ meUserId, ownTabs: requestedOwnTabs }: { meUserId?: string; ownTabs?: AthleteOwnProfileTabs } = {}) {
  const services = useFirebaseServices();
  const { userId: paramUserId } = useParams<{ userId: string }>();
  const requestedUserId = meUserId ?? paramUserId;
  const userId = requestedUserId && requestedUserId.length <= 512 && !requestedUserId.includes("/") && requestedUserId !== "." && requestedUserId !== ".." ? requestedUserId : undefined;
  const { user: currentUser, profile: currentProfile, loading: authLoading } = useAuth();
  const sdkViewer = services.auth.currentUser;
  const sessionAuthorized = services.scope === "embedded"
    ? currentUser === sdkViewer && sdkViewer?.isAnonymous !== true
    : (currentUser?.uid ?? null) === (sdkViewer?.uid ?? null);
  const publicTotalsAuthorized = sessionAuthorized && (Boolean(currentUser) || !authLoading);
  const [networkOnline, setNetworkOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const online = () => setNetworkOnline(true), offline = () => setNetworkOnline(false);
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    setNetworkOnline(navigator.onLine);
    return () => { window.removeEventListener("online", online); window.removeEventListener("offline", offline); };
  }, []);
  const location = useLocation();
  const localizedNavigate = useLocalizedNavigate();
  const ownRedirectDoneRef = useRef(false);
  // /athlete/<본인 uid> → 인증 확정 뒤 한 번만 /athlete/me 로 replace(쿼리·hash 보존).
  // 공유·복사 주소는 계속 uid 로 만든다.
  useEffect(() => {
    if (meUserId || authLoading || ownRedirectDoneRef.current) return;
    if (!currentUser || !paramUserId || currentUser.uid !== paramUserId) return;
    ownRedirectDoneRef.current = true;
    localizedNavigate(`/athlete/me${location.search}${location.hash}`, { replace: true });
  }, [meUserId, authLoading, currentUser, paramUserId, localizedNavigate, location.search, location.hash]);
  const { showToast } = useToast();
  const dialog = useDialog();
  const { t, i18n } = useTranslation("athlete");
  const [searchParams] = useSearchParams();
  const isOwnProfile = currentUser?.uid === userId && services.auth.currentUser?.uid === userId;
  // 제자리 탭은 내 프로필에서만 — 소유자가 아니면 탭 줄·탭 내용을 그리지 않는다.
  const ownTabs = isOwnProfile ? requestedOwnTabs : undefined;
  const ownTabActive = ownTabs ? ownTabs.active : "profile";
  const { groups: ownGroups, loading: groupsLoading, error: groupsError, retry: retryGroups } = useMyGroups(isOwnProfile ? userId : undefined);

  const { data: firestoreProfile, loading: profileLoading } = useDocument<PublicUserProfile>("users_public", userId);
  const { pdc } = usePdc(isOwnProfile ? userId : null);
  const ownProfileFallback: PublicUserProfile | null = useMemo(() => (
    isOwnProfile && currentProfile && userId
      ? {
          id: userId,
          nickname: currentProfile.nickname,
          photoURL: currentProfile.photoURL ?? null,
          ...(currentProfile.bio ? { bio: currentProfile.bio } : {}),
          ...(currentProfile.stats ? { stats: currentProfile.stats } : {}),
          ...(currentProfile.profilePublic != null ? { profilePublic: currentProfile.profilePublic } : {}),
          ...(currentProfile.friendRequestsAllowed != null ? { friendRequestsAllowed: currentProfile.friendRequestsAllowed } : {}),
          ...(currentProfile.primaryDiscipline ? { primaryDiscipline: currentProfile.primaryDiscipline } : {}),
        }
      : null
  ), [currentProfile, isOwnProfile, userId]);
  const profileForPage = useMemo(() => (firestoreProfile?.id === userId ? firestoreProfile : null) ?? ownProfileFallback, [firestoreProfile, ownProfileFallback, userId]);

  const ACTIVITIES_PAGE_SIZE = 20;
  const [displayActivities, setDisplayActivities] = useState<Activity[]>([]);
  const [activityResultRevision, setActivityResultRevision] = useState("0");
  const [activityAttempt, setActivityAttempt] = useState(0);
  const activityGeneration = useRef(0);
  const [activityReadError, setActivityReadError] = useState(false);
  const [activitiesLoading, setActivitiesLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreActivities, setHasMoreActivities] = useState(true);
  const [publicSearchCursor, setPublicSearchCursor] = useState<string | null>(null);
  const [publicSearchError, setPublicSearchError] = useState(false);
  const [publicActivityCursor, setPublicActivityCursor] = useState<string | null>(null);
  const profileReadIdentity = useRef({ userId, viewer: services.auth.currentUser, acceptedViewerUid: currentUser?.uid ?? null, auth: services.auth, database: services.firestore, functions: services.functions });
  if (profileReadIdentity.current.userId !== userId || profileReadIdentity.current.acceptedViewerUid !== (currentUser?.uid ?? null) || profileReadIdentity.current.viewer !== services.auth.currentUser || profileReadIdentity.current.auth !== services.auth || profileReadIdentity.current.database !== services.firestore || profileReadIdentity.current.functions !== services.functions) profileReadIdentity.current = { userId, viewer: services.auth.currentUser, acceptedViewerUid: currentUser?.uid ?? null, auth: services.auth, database: services.firestore, functions: services.functions };
  const readIdentity = profileReadIdentity.current;
  const viewerRevisionRef = useRef({ identity: readIdentity, revision: "0" });
  if (viewerRevisionRef.current.identity !== readIdentity) viewerRevisionRef.current = { identity: readIdentity, revision: "0" };
  const publicPresenceRef = useRef<{ identity: typeof readIdentity; state: "unknown" | "present" | "deleted"; deletions: number; revision: string }>({
    identity: readIdentity, state: "unknown", deletions: 0, revision: "0",
  });
  if (publicPresenceRef.current.identity !== readIdentity) publicPresenceRef.current = { identity: readIdentity, state: "unknown", deletions: 0, revision: "0" };
  const [viewIdentity, setViewIdentity] = useState(readIdentity);
  useEffect(() => { setViewIdentity(readIdentity); }, [readIdentity]);
  const [lastActivityDoc, setLastActivityDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [chartScope, setChartScope] = useState<{ identity: typeof readIdentity; year: number } | null>(null);
  const [ownChartActivities, setChartActivities] = useState<Activity[]>([]);
  const [ownChartLoading, setChartLoading] = useState(true);
  const [ownChartError, setChartError] = useState(false);

  const [chartAttempt, setChartAttempt] = useState(0);
  const [chartYear, setChartYear] = useState(() => planCalendarDate(Date.now()).getUTCFullYear());
  const chartSessionRef = useRef(createYearReadSession(userId ?? "", services));
  if (chartSessionRef.current.uid !== (userId ?? "") || chartSessionRef.current.owner !== services.auth.currentUser || chartSessionRef.current.auth !== services.auth || chartSessionRef.current.firestore !== services.firestore || !chartSessionRef.current.valid) {
    chartSessionRef.current.valid = false;
    chartSessionRef.current = createYearReadSession(userId ?? "", services);
  }
  const chartSession = chartSessionRef.current;
  useEffect(() => { chartSession.valid = true; return () => { chartSession.valid = false; }; }, [chartSession]);
  const [profileTotals, setProfileTotals] = useState<{ identity: typeof readIdentity; value: AthleteProfileTotals; attempt: number } | null>(null);
  const [totalsError, setTotalsError] = useState(false);
  const [totalsAttempt, setTotalsAttempt] = useState(0);
  const totalsRetry = useRef<{ identity: typeof readIdentity; epoch: string | undefined; attempt: number } | null>(null);
  const liveTotals = parseAthleteProfile((currentProfile as unknown as { athleteProfile?: unknown } | null)?.athleteProfile, userId ?? "");
  const ensuredTotals = profileTotals?.identity === readIdentity ? profileTotals.value : null;
  const latestTotals = ensuredTotals && (!liveTotals || liveTotals.epoch === ensuredTotals.epoch)
    ? liveTotals && liveTotals.revision >= ensuredTotals.revision ? liveTotals : ensuredTotals : null;
  // 숫자 작업 실패는 같은 세대의 단순 합계 업데이트로 해제하지 않는다.
  const ownerTotals = latestTotals && ensuredTotals?.state === "failed"
    ? { ...latestTotals, state: "failed" as const, integrityFailed: ensuredTotals.integrityFailed } : latestTotals;
  useEffect(() => {
    let cancelled = false;
    if (isOwnProfile && profileTotals?.identity === readIdentity && profileTotals.value.epoch === liveTotals?.epoch && profileTotals.attempt === totalsAttempt) return;
    setProfileTotals(value => value?.identity === readIdentity && (!liveTotals || liveTotals.epoch === value.value.epoch) ? value : null);
    setTotalsError(false);
    if (!isOwnProfile || !userId) return;
    const explicit = totalsRetry.current;
    const retry = explicit?.identity === readIdentity && explicit.attempt === totalsAttempt && explicit.epoch === (ensuredTotals?.epoch ?? liveTotals?.epoch);
    totalsRetry.current = null;
    void callAthleteProfile<unknown>(services, userId, "ensureAthleteProfile", { retry }, () => !cancelled && profileReadIdentity.current === readIdentity)
      .then(value => { if (cancelled) return; const root = parseAthleteProfile(value, userId); if (!root) throw new Error("athlete-profile-invalid-root"); setProfileTotals({ identity: readIdentity, value: root, attempt: totalsAttempt }); })
      .catch(error => { if (!cancelled) { logClientError("AthletePage.ensureAthleteProfile", error, { userId }, services); setTotalsError(true); } });
    return () => { cancelled = true; };
  }, [userId, isOwnProfile, totalsAttempt, readIdentity, liveTotals?.epoch]);
  // Producers create revisions on actual updates; an existing document without a counter is version zero.
  // Document listeners observe its first field insertion, so existing accounts need no counter backfill.
  type TotalsSignal = { present: boolean; fromCache: boolean; error: boolean; revision: string };
  const [signalAttempt, setSignalAttempt] = useState(0);
  const signalGeneration = useRef(0);
  const [totalsSignals, setTotalsSignals] = useState<{ identity: typeof readIdentity; generation: number; public?: TotalsSignal; viewer?: TotalsSignal } | null>(null);
  const [signalFallback, setSignalFallback] = useState<{ identity: typeof readIdentity; generation: number } | null>(null);
  useEffect(() => {
    if (isOwnProfile || !userId || !publicTotalsAuthorized) return;
    let active = true;
    const current = () => active && profileReadIdentity.current === readIdentity && services.auth.currentUser === readIdentity.viewer
      && services.isSessionApproved?.(readIdentity.viewer) !== false;
    if (!current()) return;
    const generation = ++signalGeneration.current;
    setTotalsSignals(null);
    const baselineDeadline = setTimeout(() => { if (current()) setSignalFallback({ identity: readIdentity, generation }); }, 500);
    const watch = (kind: "public" | "viewer", path: string, id: string, field: string) => {
      let serverBaseline: { revision: string; present: boolean } | undefined;
      const failed = (error: unknown) => {
          logClientError("AthletePage.totalsSignal", error, { kind }, services, readIdentity.viewer, kind, current);
          if (current()) {
            invalidatePublicAthleteProfile(services, userId);
            setTotalsSignals(previous => ({ ...(previous?.identity === readIdentity && previous.generation === generation ? previous : { identity: readIdentity, generation }), [kind]: { present: false, fromCache: false, error: true, revision: "" } }));
          }
      };
      try {
        return onSnapshot(
          doc(services.firestore, path, id), { includeMetadataChanges: true }, snapshot => {
            if (!current()) return;
            // An absent counter is version zero: the live document listener observes its first insertion too.
            const revision: unknown = snapshot.data()?.[field];
            const signal = { present: snapshot.exists(), fromCache: snapshot.metadata.fromCache, error: false, revision: typeof revision === "string" ? revision : "0" };
            if (serverBaseline && (signal.fromCache || signal.revision !== serverBaseline.revision || signal.present !== serverBaseline.present))
              invalidatePublicAthleteProfile(services, userId);
            if (!signal.fromCache) serverBaseline = signal;
            if (kind === "viewer") viewerRevisionRef.current.revision = signal.revision;
            if (kind === "public") {
              const presence = publicPresenceRef.current;
              presence.revision = signal.revision;
              if (signal.present && (!signal.fromCache || presence.state === "unknown")) presence.state = "present";
              if (!signal.present && !signal.fromCache && presence.state === "present") {
                presence.state = "deleted";
                presence.deletions += 1;
              }
            }
            setTotalsSignals(previous => {
              const current = previous?.identity === readIdentity && previous.generation === generation ? previous : { identity: readIdentity, generation };
              const prior = current[kind];
              if (prior && prior.present === signal.present && prior.fromCache === signal.fromCache && prior.error === signal.error && prior.revision === signal.revision) return previous;
              return { ...current, [kind]: signal };
            });
          }, failed,
        );
      } catch (error) {
        failed(error);
        return undefined;
      }
    };
    const stopPublic = watch("public", "users_public", userId, "athleteTotalsSignal");
    const viewer = readIdentity.viewer?.uid;
    const stopViewer = viewer && current() ? watch("viewer", "users", viewer, "activitySocialAccessRevision") : undefined;
    return () => { active = false; clearTimeout(baselineDeadline); if (signalGeneration.current === generation) signalGeneration.current++; stopPublic?.(); stopViewer?.(); };
  }, [isOwnProfile, userId, readIdentity, services, signalAttempt, publicTotalsAuthorized, currentUser?.uid]);
  const currentSignals = totalsSignals?.identity === readIdentity && totalsSignals.generation === signalGeneration.current ? totalsSignals : null;
  const liveSignals = !!currentSignals?.public && !currentSignals.public.fromCache
    && (!readIdentity.viewer || (!!currentSignals.viewer && !currentSignals.viewer.fromCache));
  const signalWaitComplete = liveSignals || (signalFallback?.identity === readIdentity && signalFallback.generation === signalGeneration.current);
  const trustedSignals = liveSignals && !!currentSignals?.public?.present && !currentSignals.public.error
    && (!readIdentity.viewer || (!!currentSignals.viewer?.present && !currentSignals.viewer.error));
  const publicAccessRevision = publicPresenceRef.current.revision;
  const publicProfileDeleted = publicPresenceRef.current.state === "deleted";
  const publicProfileDeletions = publicPresenceRef.current.deletions;
  const viewerAccessRevision = currentSignals?.viewer && !currentSignals.viewer.error
    ? currentSignals.viewer.revision : viewerRevisionRef.current.revision;
  const activityRowsRevision = JSON.stringify([publicAccessRevision, publicProfileDeletions, viewerAccessRevision]);
  const publicTotalsCacheKey = JSON.stringify([userId, "totals", activityRowsRevision]);
  const publicRecentCacheKey = JSON.stringify([userId, "recent", activityRowsRevision]);
  const activityAccessCurrent = useCallback(() => profileReadIdentity.current === readIdentity
    && services.auth.currentUser === readIdentity.viewer
    && services.isSessionApproved?.(readIdentity.viewer) !== false
    && publicPresenceRef.current.state !== "deleted"
    && publicPresenceRef.current.deletions === publicProfileDeletions
    && publicPresenceRef.current.revision === publicAccessRevision
    && viewerRevisionRef.current.revision === viewerAccessRevision, [publicAccessRevision, publicProfileDeletions, readIdentity, services, viewerAccessRevision]);
  const accessRevision = useMemo(() => ({ publicAccessRevision, publicProfileDeleted, publicProfileDeletions, viewerAccessRevision }),
    [publicAccessRevision, publicProfileDeleted, publicProfileDeletions, viewerAccessRevision]);
  const publicTotalsScopeRef = useRef({ identity: readIdentity, signals: currentSignals, networkOnline, publicTotalsAuthorized });
  if (publicTotalsScopeRef.current.identity !== readIdentity || publicTotalsScopeRef.current.signals !== currentSignals || publicTotalsScopeRef.current.networkOnline !== networkOnline || publicTotalsScopeRef.current.publicTotalsAuthorized !== publicTotalsAuthorized)
    publicTotalsScopeRef.current = { identity: readIdentity, signals: currentSignals, networkOnline, publicTotalsAuthorized };
  const publicTotalsScope = publicTotalsScopeRef.current;
  const [publicTotals, setPublicTotals] = useState<{ identity: typeof readIdentity; scope: typeof publicTotalsScope; receipt: { active: boolean }; readAt: number; value: PublicAthleteTotals } | null>(null);
  const [publicTotalsError, setPublicTotalsError] = useState(false);
  const [publicTotalsExpired, setPublicTotalsExpired] = useState(false);
  useEffect(() => {
    const receipt = { active: true };
    let expiry: ReturnType<typeof setTimeout> | undefined;
    setPublicTotals(null); setPublicTotalsError(false); setPublicTotalsExpired(false);
    if (isOwnProfile || !userId || !publicTotalsAuthorized || !networkOnline || !signalWaitComplete) return;
    const current = () => receipt.active && publicTotalsScopeRef.current === publicTotalsScope && services.auth.currentUser === readIdentity.viewer
      && services.isSessionApproved?.(readIdentity.viewer) !== false;
    const retained = trustedSignals && getPublicAthleteRead<{ value: PublicAthleteTotals; readAt: number }>(services, publicTotalsCacheKey);
    if (retained) {
      setPublicTotals({ identity: readIdentity, scope: publicTotalsScope, receipt, ...retained.value });
      return () => { receipt.active = false; };
    }
    void loadPublicAthleteTotals(services, userId, current)
      .then(value => {
        if (!current()) return;
        // Store the server-authorized callable result only for the verified access scope.
        // Like existing public detail reads, authorization is checked at read time (P3).
        const readAt = Date.now();
        setPublicTotals({ identity: readIdentity, scope: publicTotalsScope, receipt, readAt, value });
        if (trustedSignals) savePublicAthleteRead(services, publicTotalsCacheKey, { value, readAt }, readAt + PUBLIC_ATHLETE_ACCESS_MS);
        // Signal changes discard old results. Missing/failed/cached signals only allow a short, server-authorized snapshot.
        if (currentSignals?.generation !== signalGeneration.current || !currentSignals?.public?.present || currentSignals.public.error || currentSignals.public.fromCache || services.auth.currentUser && !currentSignals.viewer?.present || currentSignals.viewer?.error || currentSignals.viewer?.fromCache) expiry = setTimeout(() => {
          receipt.active = false; setPublicTotals(null); setPublicTotalsExpired(true);
        }, 60_000);
      })
      .catch(error => {
        if (error instanceof Error && error.message === "athlete-profile-session-changed") return;
        logClientError("AthletePage.publicTotals", error, { targetUid: userId }, services, readIdentity.viewer, "", current);
        if (current()) setPublicTotalsError(true);
      });
    return () => { receipt.active = false; clearTimeout(expiry); };
  }, [userId, isOwnProfile, readIdentity, publicTotalsScope, totalsAttempt, currentSignals, publicTotalsAuthorized, networkOnline, signalWaitComplete, trustedSignals, publicTotalsCacheKey, services]);
  const retryPublicTotals = () => {
    removePublicAthleteRead(services, publicTotalsCacheKey);
    setTotalsAttempt(value => value + 1);
    if (currentSignals?.public?.error || currentSignals?.viewer?.error) setSignalAttempt(value => value + 1);
  };
  const [ownerPhotos, setOwnerPhotos] = useState<AthletePhoto[]>([]);
  const [ownerHighlights, setOwnerHighlights] = useState<AthleteHighlight[]>([]);
  const [photoCursor, setPhotoCursor] = useState<AthletePreviewCursor | null>(null);
  const [highlightCursor, setHighlightCursor] = useState<AthletePreviewCursor | null>(null);
  type MediaKind = "photos" | "highlights";
  const [mediaVisible, setMediaVisible] = useState({ photos: 6, highlights: 12 });
  const [mediaOrders, setMediaOrders] = useState<Record<MediaKind, "recent" | "all">>({ photos: "recent", highlights: "recent" });
  const [, setMediaComplete] = useState({ photos: false, highlights: false });
  const [mediaLoading, setMediaLoading] = useState({ photos: false, highlights: false });
  const [mediaPending, setMediaPending] = useState({ photos: 0, highlights: 0 });
  type MediaPage = { input: AthletePreviewCursor | null; page: AthletePreview<AthletePhoto | AthleteHighlight> };
  const [mediaErrors, setMediaErrors] = useState({ photos: false, highlights: false });
  const mediaScopeRef = useRef({ identity: readIdentity, epoch: ownerTotals?.epoch, active: true, busy: new Set<MediaKind>(), pages: { photos: new Map<string, MediaPage>(), highlights: new Map<string, MediaPage>() } });
  if (mediaScopeRef.current.identity !== readIdentity || mediaScopeRef.current.epoch !== ownerTotals?.epoch)
    mediaScopeRef.current = { identity: readIdentity, epoch: ownerTotals?.epoch, active: true, busy: new Set<MediaKind>(), pages: { photos: new Map<string, MediaPage>(), highlights: new Map<string, MediaPage>() } };
  const mediaScope = mediaScopeRef.current;
  const [loadedMediaScope, setLoadedMediaScope] = useState<typeof mediaScope | null>(null);
  const mediaCurrent = loadedMediaScope === mediaScope;
  const lastMediaRequest = useRef<Partial<Record<MediaKind, { cursor: AthletePreviewCursor | null; all: boolean; replace: boolean }>>>({});
  const fetchPreview = async (kind: MediaKind, cursor: AthletePreviewCursor | null, all: boolean, replace: boolean, revealFrom?: number) => {
    if (!userId || !isOwnProfile || !ownerTotals?.epoch || !mediaScope.epoch || mediaScope.busy.has(kind)) return;
    const scope = mediaScope;
    const current = () => scope.active && mediaScopeRef.current === scope;
    scope.busy.add(kind);
    lastMediaRequest.current[kind] = { cursor, all, replace };
    setMediaLoading(value => ({ ...value, [kind]: true }));
    setMediaErrors(value => ({ ...value, [kind]: false }));
    try {
      const page = await loadAthleteProfilePreview<AthletePhoto | AthleteHighlight>(services, userId, kind, scope.epoch!, cursor, all, current);
      if (!current()) return;
      const inputKey = JSON.stringify(cursor);
      const pages = scope.pages[kind];
      if (!replace) {
        const previous = pages.get(inputKey);
        if (previous && JSON.stringify(previous.page.nextCursor) !== JSON.stringify(page.nextCursor)) throw new Error("athlete-preview-inventory-changed");
        if (page.nextCursor && [...pages].some(([key, entry]) => key !== inputKey && JSON.stringify(entry.page.nextCursor) === JSON.stringify(page.nextCursor))) throw new Error("athlete-preview-cursor-repeated");
      }
      if (replace) {
        const previousOrder = pages.values().next().value?.page.scope;
        if (previousOrder !== page.scope) setMediaVisible(value => ({ ...value, [kind]: kind === "photos" ? 6 : 12 }));
        pages.clear();
      }
      pages.set(inputKey, { input: cursor, page });
      const snapshots = [...pages.values()];
      const items = snapshots.flatMap(entry => entry.page.items);
      const frontier = snapshots[snapshots.length - 1]!.page;
      if (revealFrom !== undefined) setMediaVisible(value => ({ ...value, [kind]: Math.max(value[kind], revealFrom + (kind === "photos" ? 6 : 12)) }));
      if (kind === "photos") { setOwnerPhotos(items as AthletePhoto[]); setPhotoCursor(frontier.nextCursor); }
      else { setOwnerHighlights(items as AthleteHighlight[]); setHighlightCursor(frontier.nextCursor); }
      setMediaOrders(value => ({ ...value, [kind]: page.scope }));
      setMediaComplete(value => ({ ...value, [kind]: frontier.complete && snapshots.every(entry => entry.page.coverageComplete) }));
      setMediaPending(value => ({ ...value, [kind]: snapshots.reduce((sum, entry) => sum + entry.page.pendingCount, 0) }));
      setLoadedMediaScope(scope);
    } catch (error) {
      if (current()) { logClientError("AthletePage.preview", error, { kind }, services); setMediaErrors(value => ({ ...value, [kind]: true })); }
    } finally {
      scope.busy.delete(kind);
      if (current()) setMediaLoading(value => ({ ...value, [kind]: false }));
    }
  };
  // 「미디어 기록을 불러오지 못했습니다」를 누르면 실패한 그 요청을 다시 보낸다(진행 중이면 fetchPreview 가 무시).
  const retryPreview = (kind: MediaKind) => {
    const request = lastMediaRequest.current[kind];
    if (request) void fetchPreview(kind, request.cursor, request.all, request.replace);
  };
  const loadOlderPreview = (kind: MediaKind) => {
    const count = kind === "photos" ? uniquePhotos(ownerPhotos).length : ownerHighlights.length;
    if (mediaVisible[kind] < count) {
      setMediaVisible(value => ({ ...value, [kind]: Math.min(count, value[kind] + (kind === "photos" ? 6 : 12)) }));
      return;
    }
    const cursor = kind === "photos" ? photoCursor : highlightCursor;
    if (cursor) void fetchPreview(kind, cursor, mediaOrders[kind] === "all", false, count);
  };

  useEffect(() => {
    mediaScope.active = true;
    setOwnerPhotos([]); setOwnerHighlights([]); setPhotoCursor(null); setHighlightCursor(null);
    setLoadedMediaScope(null); setMediaVisible({ photos: 6, highlights: 12 }); setMediaComplete({ photos: false, highlights: false }); setMediaPending({ photos: 0, highlights: 0 });
    setMediaLoading({ photos: false, highlights: false }); setMediaErrors({ photos: false, highlights: false });
    setMediaOrders({ photos: "recent", highlights: "recent" }); lastMediaRequest.current = {};
    if (!isOwnProfile || !ownerTotals?.epoch) return;
    void fetchPreview("photos", null, false, true);
    void fetchPreview("highlights", null, false, true);
    return () => { mediaScope.active = false; };
  }, [isOwnProfile, mediaScope]);

  // My segments
  const [mySegments, setMySegments] = useState<{ id: string; name: string; distance: number; status: string; createdAt: number }[]>([]);
  const [segmentCursor, setSegmentCursor] = useState<string | null>(null);
  const [segmentsMore, setSegmentsMore] = useState(false);
  const [segmentsBusy, setSegmentsBusy] = useState(false);
  const segmentIdentity = useMemo(() => ({ readIdentity, activityRowsRevision }), [readIdentity, activityRowsRevision]);
  const segmentScope = useRef(segmentIdentity);
  segmentScope.current = segmentIdentity;
  const loadMoreSegments = async () => {
    if (!userId || !segmentCursor || segmentsBusy || !profileReadReady || !activityAccessAllowed) return;
    const scope = segmentIdentity;
    setSegmentsBusy(true);
    try {
      const page = await loadSegmentMetadataPage({ mode: "creator", creatorUid: userId, cursor: segmentCursor }, services,
        !isOwnProfile && trustedSignals ? { revision: activityRowsRevision } : undefined);
      if (segmentScope.current !== scope || !activityAccessCurrent()) return;
      setMySegments(previous => [...previous, ...page.items.map(data => ({ id: data.id, name: String(data.name ?? ""), distance: Number(data.distance ?? 0), status: String(data.status ?? "active"), createdAt: Number(data.createdAt ?? 0) }))]);
      setSegmentCursor(page.cursor); setSegmentsMore(page.hasMore);
    } catch (error) { logClientError("AthletePage.moreSegments", error, {}, services); }
    finally { if (segmentScope.current === scope) setSegmentsBusy(false); }
  };


  // Friend state: 'none' | 'request_sent' | 'request_received' | 'friends'
  const [friendStatus, setFriendStatus] = useState<"none" | "request_sent" | "request_received" | "friends">("none");
  const profileReadReady = sessionAuthorized && (isOwnProfile || !profileLoading && signalWaitComplete);
  const activityAccessAllowed = isOwnProfile || (!publicProfileDeleted && (profileForPage?.profilePublic !== false || friendStatus === "friends"));
  const publicGlobal = useAthletePublicPeriod(userId ?? "", "", "", !!userId && !isOwnProfile && profileReadReady && activityAccessAllowed, true, accessRevision, trustedSignals);
  const publicPhotoAccess = useMemo(() => ({ readIdentity, accessRevision, generation: publicGlobal.generation }),
    [readIdentity, accessRevision, publicGlobal.generation]);
  const photoRevealScope = useMemo(() => ({ access: publicPhotoAccess, items: publicGlobal.items }), [publicPhotoAccess, publicGlobal.items]);
  const photoRevealScopeRef = useRef(photoRevealScope);
  photoRevealScopeRef.current = photoRevealScope;
  const pendingPhotoReveal = useRef<{ scope: typeof photoRevealScope; controller: AbortController } | null>(null);
  const [photoRevealStatus, setPhotoRevealStatus] = useState<{ scope: typeof photoRevealScope; status: "loading" | "error" } | null>(null);
  const [verifiedPublicPhotos, setVerifiedPublicPhotos] = useState<{ access: typeof publicPhotoAccess; photos: Map<string, AthletePhoto> } | null>(null);
  useEffect(() => () => {
    if (pendingPhotoReveal.current?.scope === photoRevealScope) pendingPhotoReveal.current.controller.abort();
  }, [photoRevealScope]);
  const chartCurrent = chartScope?.identity === readIdentity && chartScope.year === chartYear;
  const chartActivities = isOwnProfile ? chartCurrent ? ownChartActivities : [] : publicGlobal.items;
  const chartLoading = isOwnProfile ? ownChartLoading || !chartCurrent && !ownChartError : publicGlobal.status === "loading";
  const chartError = isOwnProfile ? ownChartError : publicGlobal.status !== "complete";
  const chartLimited = !isOwnProfile && publicGlobal.status === "limit";

  const [relationshipLoading, setRelationshipLoading] = useState(true);
  const [relationshipScope, setRelationshipScope] = useState<typeof readIdentity | null>(null);
  const [relationshipError, setRelationshipError] = useState(false);
  const [relationshipAttempt, setRelationshipAttempt] = useState(0);
  const [friendLoading, setFriendLoading] = useState(false);
  const autoInviteAttemptRef = useRef<string | null>(null);
  const [friendCount, setFriendCount] = useState(0);

  // Friend list
  const [friends, setFriends] = useState<{ userId: string; nickname: string; profileImage: string | null }[]>([]);

  // Activity filter & search
  const [filterType, setFilterType] = useState<"all" | "ride" | "strava">("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Activity[]>([]);
  const [searchResultRevision, setSearchResultRevision] = useState("0");
  const [searchLoading, setSearchLoading] = useState(false);
  const isSearchActive = searchQuery.length > 0;
  const [profileTab, setProfileTab] = useState<"overview" | "activities" | "photos" | "achievements" | "segments">("overview");
  const [sport, setSport] = useState("all");
  const [selectedPeriod, setSelectedPeriod] = useState<AthletePeriod | null>(null);
  const [periodLimit, setPeriodLimit] = useState(20);
  useEffect(() => { setProfileTab("overview"); setSelectedPeriod(null); setSport("all"); setSearchInput(""); setSearchQuery(""); setSearchResults([]); setFilterType("all"); }, [userId]);
  useEffect(() => setPeriodLimit(20), [selectedPeriod, sport]);

  // summary 필드가 없는 비정상 문서는 다운스트림 통계 계산에서 크래시를 유발하므로 제외.
  const docsToActivities = (
    docs: import("firebase/firestore").QueryDocumentSnapshot<import("firebase/firestore").DocumentData>[],
  ): Activity[] =>
    docs
      .map((d) => ({ id: d.id, ...d.data() }) as Activity)
      .filter((a) => a.summary != null);

  // 마지막으로 끝까지 읽은 본인 활동 목록의 입력. 화면 복귀 시 본인 목록은 스크롤을 위해 보존한다(#2067).
  // 공개 목록은 같은 서버 접근 신호로 확인한 유효한 결과만 재사용한다.
  const loadedActivityInputs = useRef<readonly unknown[] | null>(null);
  type PublicRecent = { rows: Activity[]; cursor: string | null; hasMore: boolean };
  const recentReceipt = useRef<{ key: string; until: number } | null>(null);
  // 본인 목록으로 지금까지 읽은 문서 수(더보기 포함)와 더보기 횟수. 조용한 재읽기가 같은 범위를 읽고,
  // 그 사이 더보기가 붙었으면 재읽기 결과를 버린다.
  const ownActivityDocsRead = useRef(0);
  const ownActivityAppends = useRef(0);

  // 화면 복귀 시 서버 확인 전의 공개 카드가 한 프레임이라도 다시 표시되지 않게 한다.
  useLayoutEffect(() => {
    if (!isOwnProfile) setDisplayActivities(previous => previous.length ? [] : previous);
  }, [isOwnProfile]);

  useEffect(() => {
    const inputs = [userId, isOwnProfile, profileReadReady, activityAccessAllowed, activityAccessCurrent, activityRowsRevision, activityAttempt] as const;
    const generation = ++activityGeneration.current;
    setLoadingMore(false);
    if (!userId) return;
    if (!profileReadReady) return;
    if (!activityAccessAllowed) {
      loadedActivityInputs.current = null;
      if (!isOwnProfile) removePublicAthleteRead(services, publicRecentCacheKey);
      setActivitiesLoading(false);
      setDisplayActivities([]);
      setLastActivityDoc(null);
      setHasMoreActivities(false);
      return;
    }
    const loaded = loadedActivityInputs.current;
    if (isOwnProfile && loaded && loaded.every((value, index) => Object.is(value, inputs[index]))) {
      // 숨긴 동안 앱에서 지우거나 고친 활동이 남지 않게 보이던 목록을 둔 채 읽은 만큼을 다시 읽는다.
      let refreshCancelled = false;
      const appends = ownActivityAppends.current;
      const count = Math.max(ACTIVITIES_PAGE_SIZE, ownActivityDocsRead.current);
      const fresh = () => !refreshCancelled && activityAccessCurrent() && ownActivityAppends.current === appends;
      void getDocs(query(collection(services.firestore, "activities"),
        where("userId", "==", userId), where("deletedAt", "==", null), orderBy("startTime", "desc"), limit(count)))
        .then((snap) => {
          if (!fresh()) return;
          // 바꾼 목록 뒤에 옛 커서로 읽던 더보기가 붙지 않게 진행 중인 더보기를 무효화한다 —
          // 더보기의 finally 는 세대가 달라 건너뛰므로 진행 표시도 여기서 내린다.
          activityGeneration.current++;
          setLoadingMore(false);
          ownActivityDocsRead.current = snap.docs.length;
          setDisplayActivities(docsToActivities(snap.docs));
          setLastActivityDoc(snap.docs[snap.docs.length - 1] ?? null);
          setHasMoreActivities(snap.docs.length === count);
          setActivityReadError(false);
        })
        // 조용한 재읽기 실패는 보이던 목록을 그대로 둔다 — 다음 표시나 재시도 때 다시 읽는다.
        .catch((err) => { if (fresh()) logClientError("AthletePage.refreshActivities", err, { userId, isOwnProfile }, services, readIdentity.viewer); });
      // 재읽기가 세대를 올렸을 수 있어 정리 때는 무조건 올린다 — 그 뒤 시작한 더보기도 숨김과 함께 무효가 된다.
      return () => { refreshCancelled = true; activityGeneration.current++; };
    }
    loadedActivityInputs.current = null;
    let cancelled = false;

    const current = () => !cancelled && activityAccessCurrent();
    const load = async () => {
      if (!current()) return;
      setActivitiesLoading(true);
      setLoadingMore(false);
      setActivityReadError(false);
      setDisplayActivities([]);
      setActivityResultRevision(activityRowsRevision);
      setLastActivityDoc(null);
      setPublicActivityCursor(null);
      setHasMoreActivities(true);

      try {
        if (!isOwnProfile) {
          const retained = trustedSignals && getPublicAthleteRead<PublicRecent>(services, publicRecentCacheKey);
          if (retained) {
            recentReceipt.current = { key: publicRecentCacheKey, until: retained.until };
            setDisplayActivities(retained.value.rows); setPublicActivityCursor(retained.value.cursor); setHasMoreActivities(retained.value.hasMore);
            return;
          }
          const requestedAt = Date.now();
          const page = await loadActivityDiscovery(services, { scope: "athlete", targetUid: userId, limit: ACTIVITIES_PAGE_SIZE });
          if (!current()) return;
          const until = Math.min(requestedAt + PUBLIC_ATHLETE_ACCESS_MS, page.expiresAt);
          recentReceipt.current = { key: publicRecentCacheKey, until };
          if (trustedSignals) savePublicAthleteRead(services, publicRecentCacheKey, { rows: page.items, cursor: page.nextCursor, hasMore: !page.exhausted }, until);
          setDisplayActivities(page.items); setPublicActivityCursor(page.nextCursor); setHasMoreActivities(!page.exhausted);
          return;
        }
        const constraints = [
          where("userId", "==", userId),
          where("deletedAt", "==", null),
          ...(!isOwnProfile ? [where("visibility", "==", "everyone")] : []),
          // 목록 순서는 업로드 시각이 아니라 실제 운동 시각 기준 — 카드에 찍힌 날짜와
          // 순서가 어긋나지 않게 한다. 더보기(startAfter)도 같은 키를 쓴다.
          // 인덱스: 본인 프로필은 `deletedAt, userId, startTime DESC`,
          // 타인 프로필(visibility 필터 추가)은 `userId, deletedAt, visibility, startTime DESC`.
          // 둘 다 orider-g1-web `firestore/firestore.indexes.json` 에 있다(후자는 #2362 로 추가).
          orderBy("startTime", "desc"),
          limit(ACTIVITIES_PAGE_SIZE),
        ];
        const q = query(collection(services.firestore, "activities"), ...constraints);
        const snap = await getDocs(q);
        if (!current()) return;
        setDisplayActivities(docsToActivities(snap.docs));
        setLastActivityDoc(snap.docs[snap.docs.length - 1] ?? null);
        setHasMoreActivities(snap.docs.length === ACTIVITIES_PAGE_SIZE);
        ownActivityDocsRead.current = snap.docs.length;
        loadedActivityInputs.current = inputs;
      } catch (err) {
        if (!(err instanceof Error && err.message === "account_changed"))
          logClientError("AthletePage.loadActivities", err, { userId, isOwnProfile }, services, readIdentity.viewer);
        if (current()) {
          setActivityReadError(true); setHasMoreActivities(false);
        }
      } finally {
        if (current()) setActivitiesLoading(false);
      }
    };

    load();
    return () => { cancelled = true; if (activityGeneration.current === generation) activityGeneration.current++; };
  }, [userId, isOwnProfile, profileReadReady, activityAccessAllowed, activityAccessCurrent, activityRowsRevision, activityAttempt, publicRecentCacheKey, services, trustedSignals]);

  // 본인 차트는 선택한 연도와 최근 28일의 검증된 범위만 읽는다.
  // 앱 임베드가 숨겼다 다시 보여 같은 입력으로 재실행되면 차트를 비우지 않고 조용히 다시 읽어 바꾼다 —
  // 비우면 「불러오는 중」 한 줄로 줄어 문서가 짧아지고 스크롤이 잘린다(#2067).
  const loadedChartInputs = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    // 연도 읽기 세션은 숨길 때 무효가 돼(정리 효과) 다시 보이면 새로 만들어진다 — 같은 화면인지는 세션을 빼고 본다.
    const inputs = [userId, isOwnProfile, chartAttempt, chartYear, readIdentity] as const;
    const loaded = loadedChartInputs.current;
    const quiet = !!loaded && loaded.every((value, index) => Object.is(value, inputs[index])) && isOwnProfile && !!userId && activityAccessAllowed;
    let cancelled = false;
    if (!quiet) {
      loadedChartInputs.current = null;
      setChartActivities([]);
      setChartError(false);
      setChartLoading(true);
    }
    if (!isOwnProfile || !userId) return;
    if (!activityAccessAllowed) {
      setChartLoading(false);
      return;
    }
    void loadAthleteChartActivities(userId, isOwnProfile, () => cancelled || !chartSession.valid || profileReadIdentity.current !== readIdentity, services, chartYear, chartSession)
      .then((items) => {
        if (cancelled || !items) return;
        setChartActivities(items);
        setChartScope({ identity: readIdentity, year: chartYear });
        loadedChartInputs.current = inputs;
      })
      .catch((err) => {
        if (cancelled) return;
        logClientError("AthletePage.loadChartActivities", err, { userId, isOwnProfile }, services);
        // 조용한 재읽기 실패는 보이던 차트를 그대로 둔다.
        if (!quiet) setChartError(true);
      })
      .finally(() => { if (!cancelled && !quiet) setChartLoading(false); });
    return () => { cancelled = true; };
  }, [userId, isOwnProfile, chartAttempt, chartYear, chartSession, readIdentity]);

  const retryChart = () => setChartAttempt(value => value + 1);

  // 4. 서버 검색: keywords array-contains 쿼리
  const handleSearch = () => {
    const kw = searchInput.trim();
    if (!kw) return;
    setSearchQuery(kw);
  };

  // searchQuery 변경 시 서버 검색 실행
  useEffect(() => {
    if (!searchQuery || !userId) return;
    if (!profileReadReady) return;
    if (!activityAccessAllowed) {
      setSearchResults([]);
      setPublicSearchCursor(null);
      setPublicSearchError(false);
      setSearchLoading(false);
      return;
    }

    let cancelled = false;
    setSearchLoading(true);
    setSearchResults([]);
    setSearchResultRevision(activityRowsRevision);
    setPublicSearchCursor(null); setPublicSearchError(false);

    const token = searchQuery
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/gu)
      .filter(Boolean)[0] ?? "";

    if (!token) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }

    const constraints = [
      where("userId", "==", userId),
      where("deletedAt", "==", null),
      ...(!isOwnProfile ? [where("visibility", "==", "everyone")] : []),
      where("keywords", "array-contains", token),
      orderBy("startTime", "desc"),
      limit(50),
    ];

    const current = () => !cancelled && activityAccessCurrent();
    if (!current()) return;
    const read = isOwnProfile
      ? getDocs(query(collection(services.firestore, "activities"), ...constraints)).then(snap => docsToActivities(snap.docs))
      : loadActivityDiscovery(services, { scope: "athlete", targetUid: userId, keyword: token, limit: 20 }).then(page => { if (current()) setPublicSearchCursor(page.nextCursor); return page.items; });
    read.then(items => { if (current()) setSearchResults(items); }).catch(err => {
      if (!(err instanceof Error && err.message === "account_changed")) logClientError("AthletePage.searchActivities", err, { userId }, services, readIdentity.viewer); if (current()) { setSearchResults([]); setPublicSearchError(true); }
    }).finally(() => { if (current()) setSearchLoading(false); });

    return () => { cancelled = true; };
  }, [searchQuery, userId, isOwnProfile, profileReadReady, activityAccessAllowed, activityAccessCurrent, activityRowsRevision]);

  const loadMorePublicSearch = async () => {
    if (!userId || !publicSearchCursor || searchLoading || isOwnProfile || searchResultRevision !== activityRowsRevision) return;
    const identity = readIdentity;
    const current = activityAccessCurrent;
    if (!profileReadReady || !current()) return;
    setSearchLoading(true); setPublicSearchError(false);
    try {
      const keyword = searchQuery.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(Boolean)[0];
      const page = await loadActivityDiscovery(services, { scope: "athlete", targetUid: userId, keyword, limit: 20, cursor: publicSearchCursor });
      if (!current()) return;
      setSearchResults(previous => [...previous, ...page.items.filter(item => !previous.some(old => old.id === item.id))]); setPublicSearchCursor(page.nextCursor);
    } catch (error) {
      if (!(error instanceof Error && error.message === "account_changed"))
        logClientError("AthletePage.morePublicSearch", error, { userId }, services, identity.viewer);
      if (current()) { setSearchResults([]); setPublicSearchCursor(null); setPublicSearchError(true); }
    } finally { if (current()) setSearchLoading(false); }
  };

  const handleResetSearch = () => {
    setSearchQuery("");
    setSearchInput("");
  };

  const handleLoadMoreActivities = async () => {
    if (!userId || (!lastActivityDoc && !publicActivityCursor) || loadingMore || activityResultRevision !== activityRowsRevision) return;
    if (!profileReadReady) return;
    if (profileForPage?.profilePublic === false && !isOwnProfile && friendStatus !== "friends") return;
    const identity = readIdentity;
    const generation = activityGeneration.current;
    const current = () => activityAccessCurrent() && activityGeneration.current === generation;
    if (!current()) return;
    setLoadingMore(true);
    setActivityReadError(false);
    try {
      if (!isOwnProfile) {
        const page = await loadActivityDiscovery(services, { scope: "athlete", targetUid: userId, limit: 20, ...(publicActivityCursor ? { cursor: publicActivityCursor } : {}) });
        if (!current()) return;
        const rows = [...displayActivities, ...page.items.filter(item => !displayActivities.some(old => old.id === item.id))];
        const receipt = recentReceipt.current;
        if (trustedSignals && receipt?.key === publicRecentCacheKey)
          savePublicAthleteRead(services, publicRecentCacheKey, { rows, cursor: page.nextCursor, hasMore: !page.exhausted }, Math.min(receipt.until, page.expiresAt));
        setDisplayActivities(rows);
        setPublicActivityCursor(page.nextCursor); setHasMoreActivities(!page.exhausted); return;
      }
      const constraints = [
        where("userId", "==", userId),
        where("deletedAt", "==", null),
        ...(!isOwnProfile ? [where("visibility", "==", "everyone")] : []),
        orderBy("startTime", "desc"),
        limit(ACTIVITIES_PAGE_SIZE),
        startAfter(lastActivityDoc),
      ];
      const q = query(collection(services.firestore, "activities"), ...constraints);
      const snap = await getDocs(q);
      if (!current()) return;
      // 공개 경로와 같이 id 로 중복을 거른다 — 조용한 재읽기와 겹쳐도 같은 활동이 두 번 붙지 않는다(#2067).
      setDisplayActivities((prev) => [...prev, ...docsToActivities(snap.docs).filter(item => !prev.some(old => old.id === item.id))]);
      ownActivityDocsRead.current += snap.docs.length;
      ownActivityAppends.current++;
      setLastActivityDoc(snap.docs[snap.docs.length - 1] ?? null);
      setHasMoreActivities(snap.docs.length === ACTIVITIES_PAGE_SIZE);
    } catch (err) {
      if (!(err instanceof Error && err.message === "account_changed"))
        logClientError("AthletePage.loadMoreActivities", err, { userId, isOwnProfile }, services, identity.viewer);
      if (current()) {
        setActivityReadError(true);
        if (!isOwnProfile) { removePublicAthleteRead(services, publicRecentCacheKey); setDisplayActivities([]); setPublicActivityCursor(null); setHasMoreActivities(false); }
      }
    } finally {
      if (current()) setLoadingMore(false);
    }
  };

  // 실패 문구를 누르면 다시 읽는다. 첫 쪽이 실패했으면 처음부터, 더 보기가 실패했으면 그 위치에서 이어 읽는다.
  // 다시 읽는 동안 두 경로 모두 오류 표시를 먼저 내려 거듭 누를 수 없다.
  const retryActivities = () => {
    if (lastActivityDoc || publicActivityCursor) void handleLoadMoreActivities();
    else { removePublicAthleteRead(services, publicRecentCacheKey); setActivityAttempt(value => value + 1); }
  };

  // Fetch my segments
  useEffect(() => {
    if (!userId) return;
    if (!profileReadReady) return;
    if (!activityAccessAllowed) {
      setMySegments([]); setSegmentsMore(false); setSegmentCursor(null);
      return;
    }
    let active = true;
    setMySegments([]); setSegmentsMore(false); setSegmentCursor(null); setSegmentsBusy(false);
    loadSegmentMetadataPage({ mode: "creator", creatorUid: userId }, services,
      !isOwnProfile && trustedSignals ? { revision: activityRowsRevision } : undefined).then((page) => {
      if (!active || !activityAccessCurrent()) return;
      setSegmentCursor(page.cursor); setSegmentsMore(page.hasMore);
      setMySegments(page.items.map(data => ({ id: data.id, name: String(data.name ?? ""), distance: Number(data.distance ?? 0), status: String(data.status ?? "active"), createdAt: Number(data.createdAt ?? 0) })));
    }).catch((err) => logClientError("AthletePage.bg", err, {}, services));
    return () => { active = false; };
  }, [userId, profileReadReady, activityAccessAllowed, readIdentity, services, activityAccessCurrent, activityRowsRevision, isOwnProfile, trustedSignals]);

  // Check friend relationship
  useEffect(() => {
    if (!currentUser || !userId || currentUser.uid === userId) {
      setFriendStatus("none");
      setRelationshipLoading(false);
      return;
    }

    let active = true;
    const viewer = readIdentity.viewer;
    const current = () => active && profileReadIdentity.current === readIdentity && services.auth.currentUser === viewer
      && services.isSessionApproved?.(viewer) !== false;
    if (!sessionAuthorized || !current()) return;
    setRelationshipScope(null);
    setRelationshipLoading(true); setRelationshipError(false); setFriendStatus("none");
    // 1. 이미 친구인지 확인
    getDoc(doc(services.firestore, "friends", currentUser.uid, "users", userId))
      .then((snap) => {
        if (!current()) return;
        if (snap.exists()) {
          setFriendStatus("friends");
          return;
        }
        // 2. 내가 요청을 보냈는지 확인
        return getDoc(doc(services.firestore, "friend_requests", userId, "items", currentUser.uid))
          .then((reqSnap) => {
            if (!current()) return;
            if (reqSnap.exists()) {
              setFriendStatus("request_sent");
              return;
            }
            // 3. 상대가 나에게 요청을 보냈는지 확인
            return getDoc(doc(services.firestore, "friend_requests", currentUser.uid, "items", userId))
              .then((recvSnap) => {
                if (!current()) return;
                setFriendStatus(recvSnap.exists() ? "request_received" : "none");
              });
          });
      })
      .catch((err) => { logClientError("AthletePage.relationship", err, { userId, operation: "friendship-read" }, services, viewer); if (current()) setRelationshipError(true); })
      .finally(() => { if (current()) { setRelationshipScope(readIdentity); setRelationshipLoading(false); } });
    return () => { active = false; };
  }, [currentUser, userId, services, relationshipAttempt, readIdentity, sessionAuthorized]);

  // Handle auto-friend request from invite link
  useEffect(() => {
    if (
      !currentUser ||
      !userId ||
      currentUser.uid === userId ||
      searchParams.get("action") !== "invite" ||
      profileForPage?.friendRequestsAllowed === false ||
      friendStatus !== "none" ||
      relationshipScope !== readIdentity || services.auth.currentUser !== readIdentity.viewer ||
      services.isSessionApproved?.(readIdentity.viewer) === false ||
      relationshipLoading || relationshipError ||
      friendLoading
    ) return;

    const attemptKey = `${currentUser.uid}:${userId}`;
    if (autoInviteAttemptRef.current === attemptKey) return;
    autoInviteAttemptRef.current = attemptKey;

    handleSendFriendRequest().then((sent) => {
      if (sent) {
        showToast(t("friend.autoSent"));
      }
    });
  }, [currentUser, userId, profileForPage?.friendRequestsAllowed, friendStatus, relationshipScope, relationshipLoading, relationshipError, friendLoading, readIdentity, services, searchParams, t]);

  // Fetch friend list + count
  useEffect(() => {
    if (!userId) return;
    if (!isOwnProfile) {
      setFriendCount(0);
      setFriends([]);
      return;
    }

    setFriendCount(0); setFriends([]);
    const identity = readIdentity;
    getDocs(collection(services.firestore, "friends", userId, "users"))
      .then((snap) => {
        if (profileReadIdentity.current !== identity) return;
        setFriendCount(snap.size);
        setFriends(snap.docs.map((d) => {
          const data = d.data();
          return {
            userId: d.id,
            nickname: data.nickname || "",
            profileImage: data.profileImage || null,
          };
        }));
      })
      .catch((err) => logClientError("AthletePage.bg", err, {}, services));
  }, [userId, isOwnProfile, readIdentity]);

  const handleSendFriendRequest = async (): Promise<boolean> => {
    if (!currentUser || !userId || friendLoading) return false;
    setFriendLoading(true);
    try {
      await sendFriendRequest({
        uid: currentUser.uid,
        nickname: currentProfile?.nickname || currentUser.displayName || "",
        profileImage: currentProfile?.photoURL || currentUser.photoURL || null,
      }, userId, services.firestore);
      setFriendStatus("request_sent");
      return true;
    } catch (err) {
      logClientError("AthletePage.handleSendFriendRequest", err, { targetUserId: userId }, services);
      return false;
    } finally {
      setFriendLoading(false);
    }
  };

  const handleCancelRequest = async () => {
    if (!currentUser || !userId || friendLoading) return;
    if (!await dialog.confirm(t("friends:cancelConfirm"))) return;
    setFriendLoading(true);
    try {
      await cancelFriendRequest(currentUser.uid, userId, services.firestore, services);
      setFriendStatus("none");
    } catch (err) {
      logClientError("AthletePage.handleCancelRequest", err, { targetUserId: userId }, services);
    } finally {
      setFriendLoading(false);
    }
  };

  const handleAcceptRequest = async () => {
    if (!currentUser || !userId || friendLoading) return;
    setFriendLoading(true);
    try {
      const accept = httpsCallable(services.functions, "acceptFriendRequest");
      await accept({ requesterId: userId });
      setFriendStatus("friends");
      setFriendCount((c) => c + 1);
    } catch (err) {
      logClientError("AthletePage.handleAcceptRequest", err, { requesterId: userId }, services);
    } finally {
      setFriendLoading(false);
    }
  };

  const handleRemoveFriend = async (targetId?: string) => {
    const removeId = targetId || userId;
    if (!currentUser || !removeId || friendLoading) return;
    setFriendLoading(true);
    try {
      const remove = httpsCallable<{ friendId: string }, { success?: boolean; friendId?: string }>(
        services.functions,
        "removeFriend",
      );
      await remove({ friendId: removeId });
      if (!targetId || targetId === userId) {
        setFriendStatus("none");
      }
      setFriendCount((c) => Math.max(0, c - 1));
      setFriends((prev) => prev.filter((f) => f.userId !== removeId));
    } catch (err) {
      logClientError("AthletePage.handleRemoveFriend", err, { targetUserId: removeId }, services);
    } finally {
      setFriendLoading(false);
    }
  };

  const handleDeleteSegment = async (segmentId: string, segName: string) => {
    if (!(await dialog.confirm(t("segments.deleteConfirm", { name: segName }), { destructive: true }))) return;
    try {
      const fn = httpsCallable(services.functions, "deleteMySegment");
      await fn({ segmentId });
      setMySegments((prev) => prev.filter((s) => s.id !== segmentId));
      showToast(t("segments.deleteSuccess"));
    } catch (err) {
      const msg = (err as { message?: string }).message ?? t("segments.deleteFailed");
      void dialog.alert(msg, { variant: "danger" });
    }
  };

  const nickname = profileForPage?.nickname;
  const photoURL = profileForPage?.photoURL ?? null;
  // 프로필은 기본 공개 — 공개를 직접 끈 사용자만 비공개(설정 화면·서버 투영과 같은 기준)
  const canViewProfile = isOwnProfile || profileForPage?.profilePublic !== false || friendStatus === "friends";
  const canViewFriends = isOwnProfile;
  const canSendFriendRequest = profileForPage?.friendRequestsAllowed !== false;
  const activities = (activityResultRevision === activityRowsRevision ? displayActivities : []).map((a) =>
    !a.profileImage && photoURL ? { ...a, profileImage: photoURL } : a,
  );
  const isMe = isOwnProfile;

  const acceptedChartActivities = useMemo(() => acceptedStatsActivities(chartActivities.filter(activity => activity.userId === userId)), [chartActivities, userId]);
  const acceptedLoadActivities = useMemo(() => isOwnProfile ? acceptedTrainingActivities(chartActivities.filter(activity => activity.userId === userId)) : [], [chartActivities, userId, isOwnProfile]);
  const currentPublicTotals = publicTotals?.identity === readIdentity && publicTotals.scope === publicTotalsScope && publicTotals.receipt.active ? publicTotals : null;
  const summaryTotals = isOwnProfile ? ownerTotals : currentPublicTotals?.value ?? null;
  const summaryError = isOwnProfile ? totalsError : publicTotalsError;
  const stats = { count: summaryTotals?.count ?? 0, distance: summaryTotals?.distance ?? 0, time: summaryTotals?.timeDisplayMillis ?? 0, elevation: summaryTotals?.elevation ?? 0 };
  const statsReady = summaryTotals?.state === "ready" && !summaryError;
  const ownerPhotoItems = useMemo(() => uniquePhotos(mediaCurrent ? ownerPhotos : []), [mediaCurrent, ownerPhotos]);
  const ownerHighlightItems = mediaCurrent ? ownerHighlights : [];
  const photosBuffered = isOwnProfile && ownerPhotoItems.length > mediaVisible.photos;
  const highlightsBuffered = isOwnProfile && ownerHighlightItems.length > mediaVisible.highlights;
  const retryTotals = () => { totalsRetry.current = { identity: readIdentity, epoch: ownerTotals?.epoch, attempt: totalsAttempt + 1 }; setTotalsAttempt(totalsAttempt + 1); };
  // 사진·주요 성과는 한 번에 한 상태만 말한다: 오류 → 불러오는 중(시작 전 포함) → 처리 대기 → 0건.
  const mediaNotice = (kind: MediaKind, count: number) => {
    if (!isOwnProfile) return null;
    // 누적 통계가 실패해 epoch 가 없으면 조회를 시작할 수 없다 — 통계부터 다시 읽는다.
    const blocked = !mediaCurrent && !ownerTotals?.epoch && (!!totalsError || ownerTotals?.state === "failed");
    if (mediaErrors[kind] || blocked) return <p role="alert"><Resolvable resolve={{ onClick: blocked ? retryTotals : () => retryPreview(kind) }}>{t("profile.mediaError")}</Resolvable></p>;
    if (mediaLoading[kind] || !mediaCurrent) return <p role="status">{t("profile.mediaLoading")}</p>;
    // 처리 대기 문구는 하이라이트 전용이라, 사진은 확인이 끝나지 않은 동안 "불러오는 중"으로 둔다.
    if (mediaPending[kind] > 0) return <p role="status">{kind === "highlights" ? t("profile.mediaPending", { count: mediaPending[kind] }) : t("profile.mediaLoading")}</p>;
    return count === 0 ? <p>{t("profile.noMediaInPages")}</p> : null;
  };
  const profilePhotos = useMemo(() => {
    const seen = new Set<string>();
    if (isOwnProfile) return ownerPhotoItems;
    return chartActivities.filter(activity => activity.userId === userId).sort((a, b) => b.startTime - a.startTime).flatMap(activity =>
      publishedPhotos(activity).flatMap(photo => {
        const identity = athletePhotoIdentity(photo);
        if (seen.has(identity)) return [];
        seen.add(identity);
        return [{ ...photo, activityId: activity.id }];
      }));
  }, [chartActivities, userId, isOwnProfile, ownerPhotoItems]);
  const photoKey = (photo: AthletePhoto) => JSON.stringify([photo.activityId, athletePhotoIdentity(photo)]);
  const recentPhotos = profilePhotos.slice(0, mediaVisible.photos).map(photo =>
    !isOwnProfile && verifiedPublicPhotos?.access === publicPhotoAccess
      ? verifiedPublicPhotos.photos.get(photoKey(photo)) ?? photo : photo);
  const publicPhotosBuffered = !isOwnProfile && profilePhotos.length > mediaVisible.photos;
  const currentPhotoRevealStatus = photoRevealStatus?.scope === photoRevealScope ? photoRevealStatus.status : null;
  const showMorePublicPhotos = async () => {
    const current = () => photoRevealScopeRef.current === photoRevealScope && activityAccessCurrent()
      && publicPresenceRef.current.state !== "deleted" && document.visibilityState !== "hidden";
    if (!userId || !current() || pendingPhotoReveal.current?.scope === photoRevealScope) return;
    const revealFrom = mediaVisible.photos;
    const authorized = Date.now() < publicGlobal.authorizedUntil && Date.now() < publicGlobal.expiresAt;
    if (publicPhotosBuffered && authorized) {
      setMediaVisible(value => ({ ...value, photos: revealFrom + 6 }));
      return;
    }
    if (!publicPhotosBuffered) {
      if (authorized) setMediaVisible(value => ({ ...value, photos: revealFrom + 6 }));
      await publicGlobal.more();
      return;
    }
    const controller = new AbortController();
    const request = { scope: photoRevealScope, controller };
    pendingPhotoReveal.current = request;
    setPhotoRevealStatus({ scope: photoRevealScope, status: "loading" });
    const logPageFailure = (error: unknown, pageIndex?: number) =>
      logClientError("AthletePage.publicPhotos", error, { pageIndex }, services, readIdentity.viewer, String(pageIndex ?? ""), current);
    const handleFailures = async (failures: Array<{ error: unknown; pageIndex?: number }>) => {
      let restartRequired = false;
      let failed = false;
      for (const { error, pageIndex } of failures) {
        const code = (error as { code?: string })?.code;
        const message = error instanceof Error ? error.message : "";
        if (message === "request_aborted" || message === "account_changed"
          || (controller.signal.aborted && (error === controller.signal.reason || (error instanceof Error && error.name === "AbortError")))) continue;
        logPageFailure(error, pageIndex);
        failed = true;
        restartRequired ||= code === "functions/permission-denied" || code === "functions/not-found" || code === "functions/unauthenticated"
          || code === "functions/failed-precondition";
      }
      if (!failed || !current()) return;
      if (restartRequired) await publicGlobal.refresh();
      else setPhotoRevealStatus({ scope: photoRevealScope, status: "error" });
    };
    try {
      const buffered = profilePhotos.slice(revealFrom, revealFrom + 6);
      const cursors = new Set(buffered.map(photo => publicGlobal.pageStartById.get(photo.activityId)));
      if (cursors.has(undefined)) throw new Error("public-photo-source-missing");
      const results = await Promise.allSettled([...cursors].map((cursor, pageIndex) => loadActivityDiscovery(services, {
        scope: "athlete", targetUid: userId, order: "id_asc", limit: 20, ...(cursor ? { cursor } : {}),
      }, controller.signal, error => logPageFailure(error, pageIndex))));
      const failures = results.flatMap((result, pageIndex) => result.status === "rejected" ? [{ error: result.reason, pageIndex }] : []);
      if (failures.length > 0) { await handleFailures(failures); return; }
      if (!current() || controller.signal.aborted) return;
      const fresh = new Map<string, AthletePhoto>();
      const pages = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      for (const page of pages) for (const activity of page.items) {
        if (activity.userId !== userId) continue;
        for (const photo of publishedPhotos(activity)) {
          const currentPhoto = { ...photo, activityId: activity.id };
          fresh.set(photoKey(currentPhoto), currentPhoto);
        }
      }
      const verified = buffered.map(photo => fresh.get(photoKey(photo)));
      if (verified.some(photo => !photo)) {
        await publicGlobal.refresh();
        return;
      }
      setVerifiedPublicPhotos(previous => {
        const photos = new Map(previous?.access === publicPhotoAccess ? previous.photos : undefined);
        for (const photo of verified) if (photo) photos.set(photoKey(photo), photo);
        return { access: publicPhotoAccess, photos };
      });
      setMediaVisible(value => ({ ...value, photos: Math.max(value.photos, revealFrom + buffered.length) }));
    } catch (error) {
      await handleFailures([{ error }]);
    } finally {
      if (pendingPhotoReveal.current === request) pendingPhotoReveal.current = null;
      if (current()) setPhotoRevealStatus(value => value?.scope === photoRevealScope && value.status === "loading" ? null : value);
    }
  };
  const highlights = useMemo(() => isOwnProfile ? ownerHighlightItems.slice(0, mediaVisible.highlights) : [...acceptedChartActivities].sort((a, b) => b.startTime - a.startTime).flatMap(activity => (activity.topAchievements ?? []).slice(0, 3).map(achievement => ({ ...achievement, activityId: activity.id }))).slice(0, 12), [acceptedChartActivities, isOwnProfile, ownerHighlights, mediaCurrent, mediaVisible.highlights]);

  // 검색 활성 시: 서버 검색 결과 사용
  // 비활성 시: 페이지네이션된 displayActivities 사용
  const baseActivities = useMemo(() => {
    if (publicProfileDeleted) return [];
    if (!isSearchActive) return selectedPeriod || !isOwnProfile && (sport !== "all" || filterType !== "all") ? [...acceptedChartActivities].sort((a, b) => b.startTime - a.startTime) : activities;
    return (searchResultRevision === activityRowsRevision ? searchResults : []).map((a) =>
      !a.profileImage && photoURL ? { ...a, profileImage: photoURL } : a,
    );
  }, [publicProfileDeleted, isSearchActive, activities, searchResults, searchResultRevision, activityRowsRevision, photoURL, selectedPeriod, acceptedChartActivities, sport, filterType, isOwnProfile]);

  const hasLocalFilter = !!selectedPeriod || sport !== "all" || filterType !== "all";
  const publicFiltersApplied = !isOwnProfile && !isSearchActive && (sport !== "all" || filterType !== "all");
  const filteredActivities = baseActivities.filter((a) => {
    // 측정 오류로 보이는 trivial 활동(거리<100m 또는 시간<60s) 항상 숨김.
    if (isTrivialActivity(a)) return false;
    if (selectedPeriod && (a.startTime < selectedPeriod.start || a.startTime >= selectedPeriod.end)) return false;
    if (sport !== "all" && getDiscipline(a.type) !== sport) return false;
    if (filterType === "all") return true;
    const isStrava = (a as Activity & { source?: string }).source === "strava";
    return filterType === "strava" ? isStrava : !isStrava;
  });
  const shownActivities = hasLocalFilter && (!isOwnProfile || selectedPeriod) ? filteredActivities.slice(0, periodLimit) : filteredActivities;
  // 내 프로필 카드의 지표는 정본에서 읽는다(#2458). 목록이 보이는 탭에서만 읽는다.
  const storedSummary = useStoredActivitySummaries(
    isOwnProfile && ownTabActive === "profile" && (profileTab === "overview" || profileTab === "activities") ? shownActivities : []);

  const recentSummary = <AthleteRecentSummary activities={acceptedChartActivities} loading={chartLoading} error={chartError} onRetry={retryChart} />;

  const totalsSection = (
      <section aria-label={t("stats.title")}>
        <h2 className="athlete-sidebar-title">{t("stats.title")}</h2>
        <div data-testid="P0-1" className="athlete-stats">
          {[
            { label: t("stats.activities"), value: statsReady ? t("stats.activitiesValue", { count: stats.count }) : "—", Icon: ActivityIcon },
            { label: t("stats.distance"), value: statsReady && summaryTotals?.unknownDistanceCount === 0 ? <span>{new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 3 }).format(stats.distance / 1000)} <small>km</small></span> : "—", Icon: Route },
            { label: t("stats.time"), value: statsReady && summaryTotals?.unknownTimeCount === 0 ? <><span>{new Intl.NumberFormat(i18n.language, {style: "unit", unit: "hour", unitDisplay: "narrow"}).format(Math.floor(stats.time / 3600000))}</span>{" "}<span>{new Intl.NumberFormat(i18n.language, {style: "unit", unit: "minute", unitDisplay: "narrow"}).format(Math.floor((stats.time % 3600000) / 60000))}</span></> : "—", Icon: Clock3 },
            { label: t("stats.elevation"), value: statsReady && summaryTotals?.unknownElevationCount === 0 ? <span>{Math.round(stats.elevation).toLocaleString(i18n.language)} <small>m</small></span> : "—", Icon: Mountain },
          ].map(({label, value, Icon}) => <div key={label} className="athlete-stat"><span className="athlete-stat__label"><Icon size={ICON_SIZE.md} aria-hidden="true" />{label}</span><strong className="athlete-stat__value">{value}</strong></div>)}
        </div>
        {isOwnProfile && !statsReady && <p role="status">{t(totalsError || ownerTotals?.state === "failed" ? "profile.totalsFailed" : "profile.totalsPending")}<Text as="span" variant="caption">{t(ownerTotals?.integrityFailed ? "profile.totalsRestartScope" : "profile.totalsContinueScope")}</Text><Button size="sm" onClick={retryTotals}>{t(ownerTotals?.integrityFailed ? "profile.restartTotals" : "profile.continueTotals")}</Button></p>}
        {!isOwnProfile && !statsReady && <p role="status">{t(!networkOnline ? "profile.totalsOffline" : summaryError || summaryTotals?.state === "failed" ? "profile.totalsFailed" : publicTotalsExpired ? "profile.totalsExpired" : "profile.totalsPending")}{networkOnline && <Button size="sm" onClick={retryPublicTotals}>{t("profile.reloadTotals")}</Button>}</p>}
        <Text as="p" variant="caption" tone="secondary" className="mt-2">{t(isOwnProfile ? "stats.scopeOwn" : "stats.scopePublic")}</Text>
        {!isOwnProfile && currentPublicTotals && <Text as="p" variant="caption" tone="secondary">{t("profile.totalsAsOf", { time: new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "medium" }).format(currentPublicTotals.readAt) })}</Text>}
        {!isOwnProfile && statsReady && <Button size="sm" variant="ghost" onClick={retryPublicTotals}>{t("profile.reloadTotals")}</Button>}
      </section>
  );

  if (!userId) return <Text role="alert">{t("notFound")}</Text>;
  if (!sessionAuthorized) return <Text role="status">{t("privacy.checking")}</Text>;

  if (viewIdentity !== readIdentity) {
    return (
      <div data-testid="P0.loading" className="space-y-6">
        <Card className="h-32 animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} padding="none" className="rounded-[var(--r-lg)] p-4 h-20 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (profileLoading && !ownProfileFallback) {
    return <div data-testid="P0.loading" className="space-y-6">{totalsSection}<Card className="h-32 animate-pulse" /></div>;
  }

  if (!nickname) {
    return (
      <div className="space-y-6">
        {totalsSection}
        <p className="text-center py-12 text-[var(--ink-3)]">{t("profile.identityUnavailable")}</p>
      </div>
    );
  }

  if (!canViewProfile) {
    return (
      <div data-testid="P0.private" className="space-y-6">
        {totalsSection}
        <Card padding="none" className="rounded-[var(--r-lg)] p-8 text-center">
          {/* 사진·닉네임은 기본 공개 — 누구의 프로필인지는 보여 준다 */}
          {nickname && <div data-testid="P0.private-identity" className="mb-4 flex flex-col items-center gap-2">
            {photoURL ? <SafeImage src={photoURL} alt={nickname} fallbackLabel={nickname} className="athlete-identity__photo" referrerPolicy="no-referrer" /> : <Avatar name={nickname} size="lg" />}
            <h1 className="text-[length:var(--fs-xl)] font-bold text-[var(--ink-0)]">{nickname}</h1>
          </div>}
          <div className="text-[length:var(--fs-lg)] font-semibold text-[var(--ink-0)]">
            {t("privacy.privateTitle")}
          </div>
          <div className="mt-2 text-[length:var(--fs-sm)] text-[var(--ink-3)]">
            {t("privacy.privateDesc")}
          </div>
          {currentUser && relationshipError && <Button size="sm" onClick={() => setRelationshipAttempt(value => value + 1)}>{t("friend.relationshipFailed")}</Button>}
          {currentUser && !relationshipLoading && !relationshipError && (
            <div className="mt-5 flex justify-center gap-2">
              {!relationshipLoading && !relationshipError && friendStatus === "none" && canSendFriendRequest && (
                <Button size="sm"
                  onClick={handleSendFriendRequest}
                  disabled={friendLoading}
                  className={friendLoading ? 'cursor-wait' : undefined}
                >
                  {friendLoading ? t("friend.requesting") : t("friend.request")}
                </Button>
              )}
              {!relationshipLoading && !relationshipError && friendStatus === "request_sent" && (
                <Button size="sm" variant="secondary" onClick={handleCancelRequest} disabled={friendLoading}>{friendLoading ? t("friend.cancelling") : t("friend.cancelRequest")}</Button>
              )}
              {!relationshipLoading && !relationshipError && friendStatus === "request_received" && (
                <Button size="sm"
                  onClick={handleAcceptRequest}
                  disabled={friendLoading}
                  className={friendLoading ? 'cursor-wait' : undefined}
                >
                  {friendLoading ? t("friend.accepting") : t("friend.accept")}
                </Button>
              )}
            </div>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div className={`athlete-profile${recentPhotos.length ? "" : " athlete-profile--no-cover"}`} data-testid={isOwnProfile ? "P0.self" : "P0.other"}>
      <AthletePhotoGallery photos={recentPhotos.slice(0, 6)} cover />
      <div className="athlete-profile-heading">
      <section className="athlete-identity" data-testid="P0-0">
        <div className="athlete-identity__avatar">
          {photoURL ? <SafeImage src={photoURL} alt={nickname} fallbackLabel={nickname} className="athlete-identity__photo" referrerPolicy="no-referrer" /> : <Avatar name={nickname} size="lg" className="athlete-identity__photo athlete-identity__fallback" />}
        </div>
        <div>
          {/* 프로필 편집은 닉네임 옆 연필 아이콘 링크로 — 이름 아래 큰 버튼 대신 편집 대상 곁에 둔다. */}
          <div className="flex items-center" style={{ gap: "var(--space-1)" }}>
            <h1 data-testid="P0-0-1" className="athlete-identity__name min-w-0">
              {nickname}
            </h1>
            {isOwnProfile && (
              <Link data-testid="P0-0-2" className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })} to="/settings/account" aria-label={t("self.edit")} title={t("self.edit")}>
                <Pencil size={ICON_SIZE.sm} aria-hidden="true" />
              </Link>
            )}
            {/* 프로필 공유도 연필 옆 작은 아이콘으로 — 이름 아래 글자 버튼 줄을 두지 않는다. */}
            {isOwnProfile && (
              <IconButton data-testid="P0-0-3" variant="ghost" size="sm" icon={<Share2 size={ICON_SIZE.sm} />} aria-label={t("self.share")} title={t("self.share")}
                onClick={() => { void navigator.clipboard.writeText(publicPageUrl(window.location.href, `/athlete/${encodeURIComponent(userId ?? "")}`)).then(() => showToast(t("self.shared"))).catch(() => showToast(t("self.shareFailed"), "error")); }} />
            )}
          </div>
          {profileForPage?.bio && <Text as="p" variant="body" tone="secondary">{profileForPage.bio}</Text>}
          {isOwnProfile && currentProfile?.stravaConnected && <Chip>Strava</Chip>}
          {profileForPage?.team && <Text as="p" variant="caption" tone="secondary">{profileForPage.team}</Text>}
          {isOwnProfile && (
            <div data-testid="P0-6"><AthleteIdentityChips pdc={pdc} activities={isOwnProfile ? [] : chartActivities} /></div>
          )}
        </div>
        {!isMe && currentUser && (
          <div data-testid="P0-0-4" className="athlete-friend-actions">
            <ActivitySubscriptionButton targetUid={userId} services={services} size="sm" accessRevision={activityRowsRevision} />
            {relationshipError && <Button size="sm" onClick={() => setRelationshipAttempt(value => value + 1)}>{t("friend.relationshipFailed")}</Button>}
            {!relationshipLoading && !relationshipError && friendStatus === "none" && canSendFriendRequest && (
              <Button size="sm"
                onClick={handleSendFriendRequest}
                disabled={friendLoading}
                className={friendLoading ? 'cursor-wait' : undefined}
              >
                {friendLoading ? t("friend.requesting") : t("friend.request")}
              </Button>
            )}
            {!relationshipLoading && !relationshipError && friendStatus === "request_sent" && (
              <Button size="sm" variant="secondary" onClick={handleCancelRequest} disabled={friendLoading}>{friendLoading ? t("friend.cancelling") : t("friend.cancelRequest")}</Button>
            )}
            {!relationshipLoading && !relationshipError && friendStatus === "request_received" && (
              <Button size="sm"
                onClick={handleAcceptRequest}
                disabled={friendLoading}
                className={friendLoading ? 'cursor-wait' : undefined}
              >
                {friendLoading ? t("friend.accepting") : t("friend.accept")}
              </Button>
            )}
            {!relationshipLoading && !relationshipError && friendStatus === "friends" && (
              <Button size="sm" variant="secondary" onClick={async () => {
                if (!(await dialog.confirm(t("friend.confirmRemove", { nickname }), { destructive: true }))) return;
                handleRemoveFriend();
              }} disabled={friendLoading}>{friendLoading ? t("friend.removing") : t("friend.removeAction")}</Button>
            )}
          </div>
        )}
      </section>

      {isOwnProfile && !ownTabs && !chartLimited && recentSummary}

      </div>
      {/* 화면을 이동하는 탭은 프로필 머리 바로 아래에 둔다(#2516). 임베드는 ownTabs.nav 가 같은 자리를 쓴다. */}
      {isOwnProfile && !ownTabs && <div data-testid="P0-3" className="athlete-route-tabs"><RouteTabNav revealActive tabs={[
        { to: "/athlete/me", label: t("self.overview"), end: true },
        ...(["activities", "records", "friends", "gear"] as const).map((target) => ({to: `/athlete/me/${target}`, label: t(`self.${target}`), specId: "P0-3-1"})),
      ]} /></div>}
      {ownTabs?.nav}
      {/* 제자리 탭(#2076): 「프로필」이 아니면 프로필 내용을 상태째 숨기고 그 자리에 탭 내용을 그린다. */}
      {ownTabs && ownTabActive !== "profile" && <div className="athlete-own-tab-panel" data-testid="P0-3-panel" data-tab={ownTabActive}>{ownTabs.content}</div>}
      <div className={ownTabs ? "athlete-own-tab-panel" : undefined} hidden={ownTabActive !== "profile"}>
      {ownTabs && !chartLimited && recentSummary}
      <div className="athlete-profile-layout">
      <aside className="athlete-profile-sidebar">
      {totalsSection}
          {isOwnProfile && <section><h2 className="athlete-sidebar-title">{t("profile.clubs")}</h2>{groupsLoading ? <p role="status">{t("activities.loading")}</p> : groupsError ? <div role="alert"><p><Resolvable resolve={{ onClick: retryGroups }}>{t("profile.clubsError")}</Resolvable></p></div> : <div className="athlete-clubs">{ownGroups.map(group => <Link key={group.id} to={`/club/${group.id}`}><span className="athlete-club-badge">{group.badge || group.name.slice(0, 3)}</span><span>{group.name}</span></Link>)}{!ownGroups.length && <Link to="/clubs">{t("profile.findClubs")}</Link>}</div>}</section>}
          {/* Friends List */}
          {canViewFriends && <Card data-testid="P0-4" padding="none" className="rounded-[var(--r-lg)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--line-soft)] flex items-center justify-between">
              <h3 className="text-[length:var(--fs-md)] font-semibold text-[var(--ink-0)]">{t("friends.title", { count: friendCount })}</h3>
              <Link to="/athlete/me/friends" className="text-[length:var(--fs-xs)] text-[var(--lime)] hover:opacity-80 font-medium">
                {t("friends.viewAll")}
              </Link>
            </div>

            {/* Scrollable container for friends (max height for ~8 items) */}
            <div>
              {friends.length === 0 ? (
                <div className="p-8 text-center text-[length:var(--fs-sm)] text-[var(--ink-3)]">
                  {t("friends.empty")}
                </div>
              ) : (
                <div className="divide-y divide-[var(--line-soft)]">
                  {friends.map((friend) => (
                    <Link
                      key={friend.userId}
                      to={`/athlete/${friend.userId}`}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--bg-2)] transition-colors"
                    >
                      {friend.profileImage ? (
                        <SafeImage
                          src={friend.profileImage}
                          alt={friend.nickname}
                          fallbackLabel={friend.nickname}
                          className="w-10 h-10 rounded-full object-cover border border-[var(--line-soft)]"
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <Avatar name={friend.nickname} size="sm" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-[length:var(--fs-sm)] font-medium text-[var(--ink-0)] truncate">
                          {friend.nickname}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </Card>}

          {/* My Segments */}
          {mySegments.length > 0 && (
            <Card data-testid="P0-5" padding="none" className="rounded-[var(--r-lg)] overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--line-soft)]">
                <h3 className="text-[length:var(--fs-md)] font-semibold text-[var(--ink-0)]">
                  {t("segments.titleWithCount", {
                    label: isMe ? t("segments.mineTitle") : t("segments.othersTitle"),
                    count: mySegments.length,
                  })}
                </h3>
              </div>
              <div className="divide-y divide-[var(--line-soft)]">
                {mySegments.map((seg) => (
                  <div key={seg.id} className="flex items-center px-4 py-3 hover:bg-[var(--bg-2)] transition-colors">
                    <Link to={`/segment/${seg.id}`} className="min-w-0 flex-1">
                      <p className="text-[length:var(--fs-sm)] font-medium text-[var(--ink-0)] truncate">{seg.name}</p>
                      <p className="text-[length:var(--fs-xs)] text-[var(--ink-3)]">{(seg.distance / 1000).toFixed(2)} km</p>
                    </Link>
                    {/* 본인 세그먼트의 상태 칩을 누르면 해소하는 곳(반려 → 다시 만들기, 숨김·대기 → 문의)으로 간다. */}
                    <Resolvable className="shrink-0" resolve={segmentStatusResolve(seg.status, isMe)}>
                    <span className={`ml-2 px-2 py-0.5 text-[length:var(--fs-xs)] font-semibold rounded-[var(--r-sm)] shrink-0 ${
                      seg.status === "active" ? "bg-[var(--lime)]/10 text-[var(--lime)]" :
                      seg.status === "pending" ? "bg-[var(--amber)]/10 text-[var(--amber)]" :
                      seg.status === "rejected" ? "bg-[var(--rose)]/10 text-[var(--rose)]" :
                      "bg-[var(--bg-3)] text-[var(--ink-2)]"
                    }`}>
                      {seg.status === "active" ? t("segments.status.active") : seg.status === "pending" ? t("segments.status.pending") : seg.status === "rejected" ? t("segments.status.rejected") : seg.status}
                    </span>
                    </Resolvable>
                    {isMe && (
                      <Button size="sm" variant="ghost" iconOnly onClick={() => handleDeleteSegment(seg.id, seg.name)} aria-label={t("segments.deleteTitle")}><Trash2 size={ICON_SIZE.md} aria-hidden="true" /></Button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

        </aside>
        <div data-testid="P0-2" className="athlete-profile-main">
          <nav aria-label={t("profile.sections")}>
            <TabNav appearance={isOwnProfile && !ownTabs ? "segmented" : "underline"} tabs={(["overview", "activities", "photos", "achievements", "segments"] as const).map(id => ({ id, label: t(`profile.tabs.${id}`) }))} activeTab={profileTab} onChange={id => setProfileTab(id as typeof profileTab)} />
          </nav>
          {(profileTab === "overview" || profileTab === "photos") && <section className="athlete-profile-section"><h2>{t("profile.recentPhotos")}</h2>{recentPhotos.length === 0 && (isOwnProfile || chartLoading) ? (isOwnProfile ? null : <p role="status">{t("profile.mediaLoading")}</p>) : <AthletePhotoGallery photos={isOwnProfile && profileTab === "overview" ? recentPhotos.slice(0, 6) : recentPhotos} />}{isOwnProfile && <>{mediaNotice("photos", recentPhotos.length)}{profileTab !== "overview" && mediaCurrent && (photosBuffered || photoCursor) && <Button size="sm" disabled={mediaLoading.photos} onClick={() => loadOlderPreview("photos")}>{t("profile.morePhotos")}</Button>}</>}</section>}
          {(profileTab === "overview" || profileTab === "achievements") && <section className="athlete-profile-section"><h2>{t("profile.highlights")}</h2>{highlights.length ? <ul className="athlete-highlights">{(isOwnProfile && profileTab === "overview" ? highlights.slice(0, 4) : highlights).map((item, index) => <li key={`${item.activityId}-${item.segmentId}-${index}`}><Link to={`/activity/${item.activityId}?tab=segments`}>{item.segmentName} <strong>{item.type}</strong> <span>({item.time})</span></Link></li>)}</ul> : !isOwnProfile ? <p role={chartLoading ? "status" : undefined}>{t(chartLoading ? "profile.mediaLoading" : "profile.publicHighlightsUnavailable")}</p> : null}{isOwnProfile && <>{mediaNotice("highlights", highlights.length)}{profileTab !== "overview" && mediaCurrent && (highlightsBuffered || highlightCursor) && <Button size="sm" disabled={mediaLoading.highlights} onClick={() => loadOlderPreview("highlights")}>{t("profile.moreHighlights")}</Button>}</>}</section>}
          {!isOwnProfile && (profileTab === "overview" || profileTab === "photos") && (publicPhotosBuffered || publicGlobal.status !== "complete") &&
            <div className="athlete-query-status">
              {publicGlobal.status !== "partial" && publicGlobal.status !== "complete" && <Text as="p" role="status">
                {t(publicGlobal.status === "limit" ? "profile.publicMediaLimit" : `publicGlobal.${publicGlobal.status}`)}
              </Text>}
              {currentPhotoRevealStatus === "error" && <Text as="p" role="status">{t("profile.mediaError")}</Text>}
              {(publicPhotosBuffered || publicGlobal.status === "partial") && <Button size="sm" disabled={currentPhotoRevealStatus === "loading"} onClick={() => void showMorePublicPhotos()}>{t(publicPhotosBuffered ? "profile.moreCachedPhotos" : "profile.morePublicMediaActivities")}</Button>}
              {["error", "restart", "stale"].includes(publicGlobal.status) && <Button size="sm" onClick={publicGlobal.status === "error" ? publicGlobal.more : publicGlobal.refresh}>
                {t("common:button.retry")}
              </Button>}
            </div>}
          {segmentsMore && <button type="button" disabled={segmentsBusy} onClick={loadMoreSegments}>{t("common:button.more")}</button>}
          {profileTab === "segments" && <section className="athlete-profile-section"><h2>{t("segments.othersTitle")}</h2>{mySegments.length ? <ul className="athlete-highlights">{mySegments.map(segment => <li key={segment.id}><Link to={`/segment/${segment.id}`}>{segment.name} · {(segment.distance / 1000).toFixed(2)} km</Link></li>)}</ul> : <p>{t("profile.noSegments")}</p>}</section>}
          {(profileTab === "overview" || profileTab === "activities") && <>
          {/* 종목 선택은 운동일지·코치와 같은 종목 탭으로 그린다(드롭다운 X). */}
          <div className="athlete-section-heading"><SportFilterTabs value={sport} onChange={setSport} /></div>
          {!isOwnProfile ? <AthletePublicPeriodExplorer key={userId} targetUid={userId!} accessRevision={accessRevision} enabled={profileReadReady && activityAccessAllowed} reuseAuthorized={trustedSignals} /> : chartLoading ? <p role="status">{t("monthly.loading")}</p> : chartError ? <div role="alert"><p><Resolvable resolve={chartLimited ? undefined : { onClick: retryChart }}>{t(chartLimited ? "publicDiscoveryLimit" : "monthly.error")}</Resolvable></p></div> : <AthleteActivityChart selectedYear={chartYear} availableYears={athleteProfileYears(chartSession, chartYear)} onYearChange={setChartYear} loadActivities={sport === "all" ? acceptedLoadActivities : acceptedLoadActivities.filter(activity => getDiscipline(activity.type) === sport)} activities={sport === "all" ? acceptedChartActivities : acceptedChartActivities.filter(activity => getDiscipline(activity.type) === sport)} selected={selectedPeriod} onSelect={setSelectedPeriod} />}


          <div data-testid="P0-2-1" className="pb-3 border-b border-[var(--line-soft)] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[length:var(--fs-xl)] font-bold text-[var(--ink-0)]">
                {t("activities.title")}
                {isSearchActive && (
                  <span className="ml-2 text-[length:var(--fs-sm)] font-normal text-[var(--lime)]">{t("activities.searchResultCount", { count: filteredActivities.length })}</span>
                )}
              </h2>
              {isOwnProfile ? <Link className={buttonClass({ variant: "ghost", size: "sm" })} to="/athlete/me/activities">{t("activities.viewAll")}<ArrowUpRight size={ICON_SIZE.md} aria-hidden="true" /></Link> : <div className="flex flex-wrap gap-1">
                <Button size="sm" variant={filterType === "all" ? "secondary" : "ghost"} aria-pressed={filterType === "all"} onClick={() => setFilterType("all")}>{t("activities.filter.all")}</Button>
                <Button size="sm" variant={filterType === "ride" ? "secondary" : "ghost"} aria-pressed={filterType === "ride"} onClick={() => setFilterType("ride")}>{t("activities.filter.ride")}</Button>
                <Button size="sm" variant={filterType === "strava" ? "secondary" : "ghost"} aria-pressed={filterType === "strava"} onClick={() => setFilterType("strava")}>{t("activities.filter.strava")}</Button>
              </div>}
            </div>

            {publicFiltersApplied && publicGlobal.status !== "complete" && <div className="athlete-query-status">
              <Text as="p" role="status">{t(chartLimited ? "publicDiscoveryLimit" : `publicGlobal.${publicGlobal.status}`, { count: publicGlobal.items.length })}</Text>
              {publicGlobal.status === "partial" && <Button size="sm" onClick={publicGlobal.more}>{t("publicPeriod.globalMore")}</Button>}
              {["error", "restart", "stale"].includes(publicGlobal.status) && <Button size="sm" onClick={publicGlobal.status === "error" ? publicGlobal.more : publicGlobal.refresh}>
                {t("common:button.retry")}
              </Button>}
            </div>}
            {isSearchActive && <p className="athlete-section-note">{t("profile.searchScope")}</p>}
            {/* Search bar */}
            {!isOwnProfile && <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Input
                  aria-label={t("activities.search")}
                  type="text"
                  placeholder={t("activities.searchPlaceholder")}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSearch(); }}
                  leadingIcon={<Search />}
                  textAlign="end"
                />
              </div>
              <Button size="sm"
                onClick={handleSearch}
                disabled={!searchInput.trim()} variant="secondary"
              >
                {t("activities.search")}
              </Button>
              {isSearchActive && (
                <Button size="sm" variant="ghost" iconOnly
                  onClick={handleResetSearch}
                  aria-label={t("activities.resetSearch")}
                >
                  <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </Button>
              )}
            </div>}
          </div>

          {(!isSearchActive || isOwnProfile) && !publicFiltersApplied && activityReadError && <div role="alert"><Text as="p"><Resolvable resolve={{ onClick: retryActivities }}>{t(isOwnProfile ? "profile.activitiesReadError" : "profile.publicActivitiesReadError")}</Resolvable></Text></div>}
          
          <div className="relative z-0 space-y-4">
            {(activitiesLoading || searchLoading) ? (
              <div className="space-y-4">
                {[1, 2, 3].map((i) => (
                  <Card key={i} padding="none" className="h-40 rounded-[var(--r-xl)] animate-pulse" />
                ))}
              </div>
            ) : (!isSearchActive || isOwnProfile) && !publicFiltersApplied && activityReadError && filteredActivities.length === 0 ? null : filteredActivities.length === 0 ? (
              <Card padding="none" className="text-center py-12 rounded-[var(--r-xl)]">
                <p className="text-[var(--ink-3)]">
                  {isSearchActive ? t("activities.emptySearch") : (isOwnProfile && !selectedPeriod && hasMoreActivities) || (publicFiltersApplied && publicGlobal.status !== "complete") || (!isOwnProfile && !hasLocalFilter && publicActivityCursor !== null)
                    ? t("profile.noMatchesInLoaded")
                    // 내 프로필의 「아직 활동 내역이 없어요」 → 활동 가져오기 창.
                    : publicFiltersApplied ? t("publicPeriod.noFilterMatches")
                    : <Resolvable resolve={isOwnProfile && !selectedPeriod ? { to: "/athlete/me/activities?import=1" } : undefined}>{t(isOwnProfile ? "activities.empty" : "activities.emptyPublic")}</Resolvable>}
                </p>
                {isSearchActive && (
                  <Button size="sm" variant="ghost"
                    onClick={handleResetSearch}
                    className="mt-2"
                  >
                    {t("activities.resetSearch")}
                  </Button>
                )}
              </Card>
            ) : (
              <>
                {shownActivities.map((activity, index) => <CompactActivityCard key={activity.id} activity={activity} priority={index === 0} authorNickname={profileForPage?.nickname ?? null} storedSummary={isOwnProfile ? storedSummary(activity) : undefined} />)}
                {(!hasLocalFilter || isOwnProfile && !selectedPeriod) && !isSearchActive && hasMoreActivities && (
                  <Card variant="bare" padding="none" className="rounded-[var(--r-lg)] overflow-hidden">
                    <Button size="sm" variant="ghost" block
                      onClick={handleLoadMoreActivities}
                      disabled={loadingMore}
                    >
                    {loadingMore ? (
                      <span className="flex items-center justify-center gap-2">
                        <span className="w-4 h-4 border-2 border-[var(--lime)] border-t-transparent rounded-full animate-spin" />
                        {t("activities.loading")}
                      </span>
                    ) : (
                      t("activities.loadMore")
                    )}
                    </Button>
                  </Card>
                )}
              </>
            )}
          </div>
          {!isOwnProfile && isSearchActive && publicSearchError && <Text role="alert">{t("monthly.error")}</Text>}
          {!isOwnProfile && isSearchActive && publicSearchCursor && <Button size="sm" variant="ghost" disabled={searchLoading} onClick={() => void loadMorePublicSearch()}>{t("activities.loadMore")}</Button>}
          {!activitiesLoading && !isSearchActive && (!hasLocalFilter || isOwnProfile && !selectedPeriod) && filteredActivities.length === 0 &&
            (isOwnProfile ? Boolean(lastActivityDoc) && hasMoreActivities : publicActivityCursor !== null) && <Button size="sm" variant="ghost" disabled={loadingMore} onClick={() => void handleLoadMoreActivities()}>{t("activities.loadMore")}</Button>}
          {hasLocalFilter && (!isOwnProfile || selectedPeriod) && filteredActivities.length > periodLimit && <Button size="sm" variant="ghost" onClick={() => setPeriodLimit(count => count + 20)}>{t("activities.loadMore")}</Button>}
          </>}
        </div>
      </div>
      </div>
    </div>
  );
}
