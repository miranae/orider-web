import { externalNoticesEnabled, isExternalNoticePath } from "../features/external-meeting-notices/paths";
import { ErrorBoundary } from "../components/ErrorBoundary";
import EmbeddedSurfaceState from "./surfaces/EmbeddedSurfaceState";
import { createSurfaceLoading, SurfaceLoadingContext, surfaceFailureReason, type SurfaceFailureReason } from "./surfaceLoading";
import { usesLiveDarkAppearance } from "../theme/appearancePolicy";
import { HOST_THEME_CHANGE_EVENT } from "../contexts/ThemeContext";
import { EmbeddedLinkRouter } from "./EmbeddedLinkRouter";
import { embeddedNavigationDepth, NAVIGATION_DEPTH_CAPABILITY } from "./navigationDepth";
import { RetainedSurfaceActivity } from "./RetainedSurfaceActivity";
import { APP_MENU_EMBED_CAPABILITY, isMenuPage, isPublicMenuPage, type EmbeddedMenuPage } from "./menuPages";
import { useNavigate, useLocation } from "react-router-dom";
import { DialogProvider } from "../contexts/DialogContext";
import { ToastProvider, useToast } from "../contexts/ToastContext";
import { EmbeddedHeaderSportContext, EmbeddedHostCapabilitiesContext, EmbeddedNavigationContext } from "./EmbeddedNavigationContext";
import { HOST_SPORT_HEADER_CAPABILITY, headerSportFromSearch, headerSportSearch, useHeaderSportGuard, type HeaderSport } from "./sportHeader";
import {
  clearEmbeddedUrlInvite,
  isEmbeddedMeetingInvitePath,
  parseMeetingInvite,
  readEmbeddedUrlInvite,
  type EmbeddedMeetingInvite,
} from "../features/group/meetingInviteEntry";
import { MEETING_RIDE_CAPABILITY } from "./meetingRideBridge";
import { COURSE_RIDE_CAPABILITY } from "./courseRideBridge";
import { EmbeddedCoachNavigation } from "./EmbeddedCoachNavigation";
import { embeddedCoachPage } from "./coachNavigation";
import { CLUB_DETAIL_EMBED_CAPABILITY, COURSE_DETAIL_EMBED_CAPABILITY, EMBEDDED_PERSISTENT_AUTH_CAPABILITY, SEGMENT_DETAIL_EMBED_CAPABILITY, ATHLETE_PROFILE_EMBED_CAPABILITY, RECORDS_STUDIO_EMBED_CAPABILITY, embeddedInternalDestination, embeddedNativeMeetingDestination } from "./hubNavigation";
import { embeddedCommentId } from "./commentTarget";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { doc, onSnapshot } from "firebase/firestore";
import { onIdTokenChanged, signOut } from "firebase/auth";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useParams, useSearchParams } from "react-router-dom";

import type { UserProfile } from "@shared/types";
import { useTranslation } from "react-i18next";
import { AuthContextProvider, type AuthContextValue } from "../contexts/AuthContext";
import {
  FirebaseServicesProvider,
  type FirebaseServices,
} from "../contexts/FirebaseServicesContext";
import { LocaleProvider } from "../contexts/LocaleContext";
import i18n from "../i18n";
import { isManualPath } from "../i18n/manualPath";
import { consumeAppHandoffCode } from "../services/appHandoff";
import {
  createEmbeddedBridge,
  createWebViewTransport,
  type EmbeddedBridge,
  type HostBridgeEnvelope,
} from "./bridge";
import { logClientError } from "../services/errorLogger";
import {
  embeddedAccountReady,
  embeddedAuthPersistsSession,
  embeddedFirestoreOwnerUid,
  ensureEmbeddedAppCheckReady,
  getEmbeddedAppCheckToken,
  getEmbeddedStorage,
  getEmbeddedFirestore,
  initEmbeddedFirebase,
  isolateEmbeddedAccount,
} from "./embeddedFirebase";
import {
  parseSurfaceSelectionMessage,
  HUB_SURFACE_SELECTION_CAPABILITY,
  RETAINED_SURFACE_SELECTION_CAPABILITY,
  SURFACE_SELECTION_REQUEST_ID_CAPABILITY,
  type TrainingSurfaceKind,
} from "./surfaceSelection";
import "./embedded.css";
import "../pages/coach/CoachSurface.css";
import {
  createRunStartChannel,
  parseRunStartResult,
  RUN_START_SCHEDULED_CAPABILITY,
  type RunStartChannel,
} from "./runStartBridge";
import { createEmbeddedShareImage, EmbeddedShareImageContext, HOST_SHARE_IMAGE_CAPABILITY, HOST_SHARE_IMAGE_CONTEXT_CAPABILITY } from "./shareImage";
import { HOST_SIGN_IN_REQUEST_CAPABILITY, requestEmbeddedSignIn } from "./signInRequest";
import {
  clearTrainingSurfaceCache,
  prepareTrainingSurfaceCacheOwner,
} from "./trainingSurfaceCache";

const PublicActivitySurface = lazy(() => import("./surfaces/PublicActivityBrowser"));
const ActivityAnalysisSurface = lazy(() => import("./surfaces/ActivityAnalysisSurface"));
const loadFitnessSurface = () => import("./surfaces/FitnessSurface");
const loadPlanSurface = () => import("./surfaces/PlanSurface");
const FitnessSurface = lazy(loadFitnessSurface);
const PlanSurface = lazy(loadPlanSurface);
const ClubsSurface = lazy(() => import("./surfaces/ClubsSurface"));
const ExploreSurface = lazy(() => import("./surfaces/ExploreSurface"));
const SearchSurface = lazy(() => import("./surfaces/SearchSurface"));
const RecordsStudioSurface = lazy(() => import("./surfaces/RecordsStudioSurface"));
const EventDetailSurface = lazy(() => import("./surfaces/EventDetailSurface"));
const ClubDetailSurface = lazy(() => import("./surfaces/ClubDetailSurface"));
const CourseDetailSurface = lazy(() => import("./surfaces/CourseDetailSurface"));
const SegmentDetailSurface = lazy(() => import("./surfaces/SegmentDetailSurface"));
const AthleteProfileSurface = lazy(() => import("./surfaces/AthleteProfileSurface"));
const MenuPageSurface = lazy(() => import("./surfaces/MenuPageSurface"));

const CONTRACT_VERSION = 1 as const;
const MEETING_INVITE_CAPABILITY = "host.meetingInvite.v1";
const MEETING_INVITE_BINDING_CAPABILITY = "host.meetingInviteBinding.v1";
const HEX_COLOR = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const SUPPORTED_LOCALES = new Set(["ko", "en"]);
const HOST_CAPABILITY = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_HOST_CAPABILITIES = 16;

type HostTheme = {
  mode: "light" | "dark";
  colors?: {
    bg?: string;
    surface?: string;
    textPrimary?: string;
    textSecondary?: string;
    accent?: string;
  };
};

interface AcceptedSession {
  requestId?: string;
  theme: HostTheme;
  locale: "ko" | "en";
  safeInsets: { top: number; bottom: number };
  /** 호스트가 `host.sessionAccepted.capabilities` 로 알린 기능. 없으면 빈 배열(구버전 호스트). */
  hostCapabilities: string[];
  meetingInvite?: EmbeddedMeetingInvite;
}

interface SurfaceLoadingFlow {
  generation: number;
  requestId: string;
  startedAt: number;
  surface: "fitness" | "plan";
  cacheHit: boolean;
  cachedContentReported: boolean;
  /** 이미 준비된 채 숨겨 두었던 표면을 다시 보여 주는 흐름(재마운트 없음). */
  reused: boolean;
}

type TrainingSurfaceStatus = "cached" | "fresh" | "error";

/**
 * 마운트된(숨겨졌을 수 있는) 트레이닝 표면. 호스트가 같은 표면을 다시 고르거나 비활성(null)
 * 선택을 보내도 이 인스턴스를 유지해 Firestore 리스너를 닫았다 다시 열지 않는다.
 */
interface MountedTrainingSurface {
  surface: TrainingSurfaceKind;
  mountKey: number;
  /** 표면이 마지막으로 알린 준비 상태. 아직 없으면 null. */
  lastReady: { status: TrainingSurfaceStatus; contentComplete: boolean } | null;
  /** 숨김 시작 시각(Date.now). 보이는 중이면 null. */
  hiddenAt: number | null;
  /** 마지막으로 데이터를 새로 읽은 시각(마운트 또는 백그라운드 갱신, Date.now). */
  refreshedAt: number;
}

interface SurfaceSelectionState {
  generation: number;
  /** 호스트가 현재 보여 주길 원하는 표면. null 이면 비활성(숨김). */
  surface: TrainingSurfaceKind | null;
  requestId?: string;
  /** 실제로 마운트해 둔 표면. 비활성 동안에도 유지된다. */
  mounted: TrainingSurfaceKind | null;
  mountKey: number;
  /** 이미 준비된 표면을 재사용해 새 requestId 에 즉시 응답해야 하는지. */
  reuseReady: boolean;
}

/**
 * 숨겼다 다시 보인 계획 표면을 백그라운드로 다시 읽는 최소 간격. 계획은 일회성 조회라
 * 숨긴 동안의 변경을 받지 못하지만, 탭 왕복마다 다시 읽을 만큼 자주 바뀌지는 않는다.
 * (피트니스는 리스너라 해당 없음.)
 */
const PLAN_BACKGROUND_REFRESH_MIN_INTERVAL_MS = 5 * 60 * 1000;

/** host 언어 적용(i18n.changeLanguage)이 끝나지 않을 때 표면을 열어 버리는 상한. */
const INITIAL_LOCALE_APPLY_TIMEOUT_MS = 2500;

interface EmbeddedBootstrapRootProps {
  bridgeFactory?: () => EmbeddedBridge;
  surfaceKind?: EmbeddedSurfaceKind;
}

export type EmbeddedSurfaceKind = "activity-analysis" | "activity-public" | "event-detail" | "fitness" | "plan" | EmbeddedHubSurfaceKind | EmbeddedMenuPage;
/**
 * 앱 클럽·탐색 탭과 검색 화면, 클럽·코스·세그먼트 상세. 공개 목록·공개 클럽 미리보기·공개 코스·세그먼트라 로그인 인계
 * 없이(게스트) 열려도 보인다(웹 클럽 상세도 비로그인이면 PublicClubPreview 다).
 * 「이 기록으로 만들기」(records-studio)도 비로그인이면 웹과 같이 데모 데이터로 보인다(#3956).
 */
export type EmbeddedHubSurfaceKind = "clubs" | "explore" | "search" | "club-detail" | "course-detail" | "segment-detail" | "athlete-profile" | "records-studio";

function isActivitySurfaceKind(kind: EmbeddedSurfaceKind): kind is "activity-analysis" | "activity-public" | "activity-edit" {
  return kind === "activity-analysis" || kind === "activity-public" || kind === "activity-edit";
}

export function isHubSurfaceKind(kind: EmbeddedSurfaceKind): kind is EmbeddedHubSurfaceKind {
  return kind === "clubs" || kind === "explore" || kind === "search" || kind === "club-detail" || kind === "course-detail" || kind === "segment-detail" || kind === "athlete-profile" || kind === "records-studio";
}

/** host.surfaceSelected·트레이닝 캐시를 쓰지 않는 단일 표면(활동·허브). */
function isStandaloneSurfaceKind(kind: EmbeddedSurfaceKind): boolean {
  return isActivitySurfaceKind(kind) || isHubSurfaceKind(kind) || kind === "event-detail" || isMenuPage(kind);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = new Set(allowed);
  return Object.keys(value).every((key) => keys.has(key));
}

/**
 * `expectedUid` 가 없거나 null 이면 게스트 승인 요청이다 — 허브 표면(`allowGuest`)만 받는다.
 * 기존 표면은 지금처럼 비어 있지 않은 uid 를 요구한다.
 */
function parseAuthorizePayload(payload: unknown, allowGuest = false): { expectedUid: string | null } | null {
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["expectedUid", "contractVersion"])) return null;
  if (payload.contractVersion !== CONTRACT_VERSION) return null;
  if (allowGuest && (payload.expectedUid === undefined || payload.expectedUid === null)) return { expectedUid: null };
  if (
    typeof payload.expectedUid !== "string"
    || payload.expectedUid.length === 0
    || payload.expectedUid.length > 128
  ) return null;
  return { expectedUid: payload.expectedUid };
}

function parseHostTheme(value: unknown): HostTheme | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["mode", "colors"])) return null;
  if (value.mode !== "light" && value.mode !== "dark") return null;
  if (value.colors === undefined) return { mode: value.mode };
  if (!isRecord(value.colors) || !hasOnlyKeys(value.colors, [
    "bg",
    "surface",
    "textPrimary",
    "textSecondary",
    "accent",
  ])) return null;
  for (const color of Object.values(value.colors)) {
    if (typeof color !== "string" || !HEX_COLOR.test(color)) return null;
  }
  return { mode: value.mode, colors: value.colors };
}

function parseAcceptedSession(payload: unknown, meetingInviteAdvertised: boolean): AcceptedSession | null {
  const keys = ["theme", "locale", "safeInsets", "capabilities"];
  if (meetingInviteAdvertised) keys.push("invite", "inviteBinding");
  if (!isRecord(payload) || !hasOnlyKeys(payload, keys)) return null;
  let hostCapabilities: string[] = [];
  if (payload.capabilities !== undefined) {
    if (
      !Array.isArray(payload.capabilities)
      || payload.capabilities.length > MAX_HOST_CAPABILITIES
      || !payload.capabilities.every((item) => typeof item === "string" && HOST_CAPABILITY.test(item))
    ) return null;
    hostCapabilities = [...new Set(payload.capabilities as string[])];
  }
  const theme = parseHostTheme(payload.theme);
  if (!theme || typeof payload.locale !== "string" || !SUPPORTED_LOCALES.has(payload.locale)) return null;
  if (!isRecord(payload.safeInsets) || !hasOnlyKeys(payload.safeInsets, ["top", "bottom"])) return null;
  const { top, bottom } = payload.safeInsets;
  if (
    typeof top !== "number"
    || typeof bottom !== "number"
    || !Number.isFinite(top)
    || !Number.isFinite(bottom)
    || top < 0
    || bottom < 0
    || top > 200
    || bottom > 200
  ) return null;
  return {
    theme,
    locale: payload.locale as AcceptedSession["locale"],
    safeInsets: { top, bottom },
    hostCapabilities,
  };
}

function isEmptyPayload(payload: unknown): boolean {
  return isRecord(payload) && Object.keys(payload).length === 0;
}

function isLifecyclePayload(payload: unknown): boolean {
  return isRecord(payload)
    && hasOnlyKeys(payload, ["state"])
    && (payload.state === "foreground" || payload.state === "background");
}

/**
 * 테마 토큰을 documentElement 인라인 속성으로 복사한다.
 *
 * WKWebView 는 로드 후 JS 로 바뀐 `data-theme` 을 스타일 재계산에 반영하지 않는 경우가
 * 있다(iOS 시뮬레이터 실측: attr=dark 인데 --bg-0 은 light. 강제 리플로우로도 해소되지
 * 않음. 같은 페이지가 Chrome 에서는 정상). 팔레트를 여기에 복제하지 않고 이미 로드된
 * 스타일시트에서 해당 모드의 규칙을 그대로 읽어 인라인으로 적용해, 선택자 매칭에
 * 의존하지 않고도 전체 토큰(bg-0..4 · ink · accent 등)이 일관되게 적용되게 한다.
 */
function applyThemeTokensInline(mode: "light" | "dark"): void {
  const selector = mode === "dark" ? ':root[data-theme="dark"]' : ":root";
  const target = document.documentElement;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin 시트는 건너뛴다
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule) || rule.selectorText !== selector) continue;
      for (const name of Array.from(rule.style)) {
        if (!name.startsWith("--")) continue;
        target.style.setProperty(name, rule.style.getPropertyValue(name).trim());
      }
    }
  }
}

function applyHostContract(root: HTMLElement, session: AcceptedSession, liveDark: boolean): HostTheme["mode"] {
  const theme: HostTheme = liveDark ? { mode: "dark" } : session.theme;
  document.documentElement.setAttribute("data-theme", theme.mode);
  document.documentElement.style.colorScheme = theme.mode;
  applyThemeTokensInline(theme.mode);
  window.dispatchEvent(new CustomEvent(HOST_THEME_CHANGE_EVENT, { detail: { mode: theme.mode } }));
  const fallback = theme.mode === "dark"
    ? {
      bg: "oklch(0.13 0.007 250)",
      surface: "oklch(0.18 0.008 250)",
      textPrimary: "oklch(0.97 0.003 250)",
      textSecondary: "oklch(0.80 0.006 250)",
      accent: "oklch(0.78 0.120 192)",
    }
    : {
      bg: "oklch(0.98 0.004 85)",
      surface: "oklch(0.995 0.002 85)",
      textPrimary: "oklch(0.18 0.010 240)",
      textSecondary: "oklch(0.28 0.010 240)",
      accent: "oklch(0.56 0.115 192)",
    };
  // 계산된 CSS 변수를 읽지 않고 모드 상수를 정본으로 쓴다. WebKit(WKWebView)은 방금 건
  // data-theme 을 반영하지 않은 계산값을 돌려줘, 강제 리플로우를 넣어도 다크 모드에서
  // 라이트 토큰을 읽었다(iOS 시뮬레이터 실측: attr=dark 인데 --bg-0 은 light).
  // 값은 src/theme/generated.css 의 :root / :root[data-theme="dark"] 와 동일하게 유지한다.
  const defaults = fallback;
  const colors = { ...defaults, ...theme.colors };
  root.style.setProperty("--orider-host-bg", colors.bg);
  root.style.setProperty("--orider-host-surface", colors.surface);
  root.style.setProperty("--orider-host-text-primary", colors.textPrimary);
  root.style.setProperty("--orider-host-text-secondary", colors.textSecondary);
  root.style.setProperty("--orider-host-accent", colors.accent);
  root.style.setProperty("--orider-host-safe-top", `${session.safeInsets.top}px`);
  root.style.setProperty("--orider-host-safe-bottom", `${session.safeInsets.bottom}px`);
  return theme.mode;
}

/**
 * 임베드 AuthContext. `signIn` 은 웹 로그인 대신 호스트에 `auth.signInRequested` 를 보내고
 * 곧바로 끝난다. 호스트가 `host.signInRequest.v1` 을 알리지 않았거나 전송이 실패하면 앱 설정에서
 * 로그인하라는 안내를 띄운다. 안내 토스트를 쓰려고 ToastProvider 안쪽에 둔다.
 */
function EmbeddedAuthProvider({
  value,
  hostCapabilities,
  sendSignInRequest,
  surfaceKind,
  children,
}: {
  value: Omit<AuthContextValue, "signIn">;
  hostCapabilities: readonly string[];
  sendSignInRequest: (payload: unknown) => void;
  surfaceKind: EmbeddedSurfaceKind;
  children: ReactNode;
}) {
  const { showToast } = useToast();
  const { t } = useTranslation("common");
  const location = useLocation();
  const returnPath = `${location.pathname}${location.search}`;
  const signIn = useCallback(async () => {
    const outcome = requestEmbeddedSignIn({
      hostCapabilities,
      surface: surfaceKind,
      returnPath,
      send: sendSignInRequest,
      onSendError: (err) => logClientError("embedded.signInRequest", err, { surface: surfaceKind }),
    });
    if (outcome !== "requested") showToast(t("embeddedStatus.signInInApp"), "info");
  }, [hostCapabilities, returnPath, sendSignInRequest, showToast, surfaceKind, t]);
  const authValue = useMemo<AuthContextValue>(() => ({ ...value, signIn }), [signIn, value]);
  return <AuthContextProvider value={authValue}>{children}</AuthContextProvider>;
}

function AuthorizedSurface({
  activityId,
  approvedUid,
  bridge,
  mountedTrainingSurface,
  onTrainingShellReady,
  onTrainingSurfaceReady,
  planBackgroundRefreshKey,
  retryKey,
  runStartChannel,
  surfaceMountKey,
  selectionRequestId,
  services,
  session,
  surfaceKind,
  trainingSurfaceVisible,
  surfaceLoading,
}: {
  activityId?: string;
  approvedUid: string | null;
  bridge: EmbeddedBridge;
  mountedTrainingSurface: TrainingSurfaceKind | null;
  onTrainingShellReady: () => void;
  onTrainingSurfaceReady: (
    status?: "cached" | "fresh" | "error",
    contentComplete?: boolean,
  ) => void;
  planBackgroundRefreshKey: number;
  retryKey: number;
  runStartChannel: RunStartChannel;
  surfaceMountKey: number;
  selectionRequestId?: string;
  services: FirebaseServices;
  session: AcceptedSession;
  surfaceKind: EmbeddedSurfaceKind;
  trainingSurfaceVisible: boolean;
  surfaceLoading: ReturnType<typeof createSurfaceLoading>;
}) {
  const { t } = useTranslation("common");
  const [embeddedParams] = useSearchParams();
  const coachPage = embeddedCoachPage(embeddedParams.get("page"));
  const displayedTrainingSurface = mountedTrainingSurface === null ? null
    : coachPage === "plan" || coachPage === "goals" ? "plan"
    : coachPage ? "fitness" : mountedTrainingSurface;
  const embeddedTarget = embeddedCommentId(embeddedParams);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  // 게스트(허브 표면)는 읽을 프로필이 없다 — 기다리면 표면이 영원히 열리지 않는다.
  const [profileLoading, setProfileLoading] = useState(() => services.auth.currentUser !== null);
  const shellStatusRef = useRef<HTMLParagraphElement>(null);
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 5 * 60 * 1000, retry: 1 } },
  }));
  const sdkViewer = services.auth.currentUser;
  const approved = sdkViewer?.isAnonymous !== true && (sdkViewer?.uid ?? null) === approvedUid;
  const user = approved ? sdkViewer : null;
  const trainingSurface = mountedTrainingSurface !== null;
  const trainingShellVisible = approved && trainingSurface && trainingSurfaceVisible;
  const [warmupFinished, setWarmupFinished] = useState(false);
  useEffect(() => {
    setWarmupFinished(false);
    const timer = window.setTimeout(() => setWarmupFinished(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [mountedTrainingSurface, retryKey, surfaceMountKey]);
  const subscriptionsActive = !trainingSurface || trainingSurfaceVisible || !warmupFinished;
  const trainingReady = useCallback((status?: "cached" | "fresh" | "error", complete?: boolean) => {
    if (status === "error" || status === "fresh" && complete !== false) setWarmupFinished(true);
    onTrainingSurfaceReady(status, complete);
  }, [onTrainingSurfaceReady]);
  const selectionRequestIdRef = useRef(selectionRequestId);
  selectionRequestIdRef.current = selectionRequestId;

  useEffect(() => {
    if (!subscriptionsActive || !user || services.auth.currentUser !== user) return undefined;
    surfaceLoading.log("data_start", "profile");
    let waitingForProfile = true;
    const finishProfileRead = () => {
      if (!waitingForProfile) return;
      waitingForProfile = false;
      surfaceLoading.log("data_complete", "profile");
    };
    return onSnapshot(
      doc(services.firestore, "users", user.uid),
      (snapshot) => {
        finishProfileRead();
        setProfile(snapshot.exists() ? snapshot.data() as UserProfile : null);
        setProfileLoading(false);
      },
      (error) => {
        const reason = surfaceFailureReason(error);
        finishProfileRead();
        surfaceLoading.log("data_error", "profile", reason);
        setProfile(null);
        setProfileLoading(false);
        if (surfaceKind === "clubs" || surfaceKind === "explore") return;
        if (surfaceLoading.enabled) surfaceLoading.error("profile_load_failed", reason);
        else bridge.send(
          "surface.error",
          { code: "profile_load_failed" },
          isStandaloneSurfaceKind(surfaceKind) ? undefined : selectionRequestIdRef.current,
        );
      },
    );
  }, [bridge, services.auth, services.firestore, subscriptionsActive, surfaceKind, surfaceLoading, user]);

  const logout = useCallback(async () => {
    await signOut(services.auth);
  }, [services.auth]);
  const authValue = useMemo<Omit<AuthContextValue, "signIn">>(() => ({
    user,
    profile,
    profileLoading,
    loading: false,
    logout,
  }), [logout, profile, profileLoading, user]);
  const sendSignInRequest = useCallback((payload: unknown) => {
    bridge.send("auth.signInRequested", payload);
  }, [bridge]);

  // host 언어를 표면이 마운트되기 전에 적용한다. 마운트 뒤에 바꾸면 언어(t)에 의존하는 활동·
  // 시계열 리스너가 한 번 열렸다 닫히고 다시 열려 첫 로드에 같은 문서를 두 번 읽는다.
  // 첫 적용 이후의 언어 변경은 표면을 내리지 않고 그대로 바꾼다.
  const [initialLocaleApplied, setInitialLocaleApplied] = useState(
    () => i18n.language === session.locale,
  );
  useEffect(() => {
    let cancelled = false;
    let timeoutId: number | undefined;
    document.documentElement.lang = session.locale;
    const markApplied = () => {
      window.clearTimeout(timeoutId);
      if (!cancelled) setInitialLocaleApplied(true);
    };
    if (i18n.language === session.locale) markApplied();
    else {
      // 실패하거나 끝나지 않아도 표면은 연다(fail-open) — 다만 원인은 남긴다.
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        logClientError("embedded.initialLocale.timeout", new Error("embedded-locale/apply-timeout"), {
          locale: session.locale,
          timeoutMs: INITIAL_LOCALE_APPLY_TIMEOUT_MS,
        });
        markApplied();
      }, INITIAL_LOCALE_APPLY_TIMEOUT_MS);
      void i18n.changeLanguage(session.locale).then(markApplied, (err: unknown) => {
        logClientError("embedded.initialLocale.apply", err, { locale: session.locale });
        markApplied();
      });
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [session.locale]);
  const surfaceGateLoading = (profileLoading && surfaceKind !== "clubs" && surfaceKind !== "explore") || !initialLocaleApplied;

  useEffect(() => {
    if (!trainingShellVisible) return undefined;
    const frame = window.requestAnimationFrame(() => {
      onTrainingShellReady();
      if (shellStatusRef.current) shellStatusRef.current.hidden = true;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [onTrainingShellReady, trainingShellVisible]);

  const shareImage = useMemo(
    () => createEmbeddedShareImage(session.hostCapabilities, services, () => getEmbeddedStorage(), bridge),
    [session.hostCapabilities, services, bridge],
  );

  if (!approved) return null;
  if (surfaceGateLoading && !trainingSurface) {
    return (
      <div className="orider-embedded-status" role="status" aria-label={t("surfaceStatus.loadingProfile")}>
        <div className="orider-embedded-status__pulse" />
      </div>
    );
  }

  // 호스트 전송이 없을 때(브라우저 직접 열기) 던지는 오류가 표면 오류 경계로 번지지 않게 한다.
  const sendSafely = (type: "surface.ready" | "surface.error", payload: unknown) => {
    // 전송 실패로 화면이 멈추지 않게 삼키되, 호스트 통신 유실은 기록한다(payload 는 남기지 않는다).
    try { bridge.send(type, payload); } catch (err) { logClientError("embedded.hubBridgeSend", err, { type, surface: surfaceKind }); }
  };
  const hubReady = () => surfaceLoading.enabled
    ? surfaceLoading.ready({ surface: surfaceKind })
    : sendSafely("surface.ready", { surface: surfaceKind });
  const hubError = (code: string, error?: unknown) => surfaceLoading.enabled
    ? surfaceLoading.error(code, surfaceFailureReason(error))
    : sendSafely("surface.error", { code });
  const navigateWithHost = (destination: string) => {
    const url = new URL(destination, window.location.origin);
    if (url.origin === window.location.origin && !isManualPath(url.pathname) && !(externalNoticesEnabled() && isExternalNoticePath(url.pathname))) bridge.send("navigation.openNative", { path: `${url.pathname}${url.search}${url.hash}` });
    else if (url.protocol === "https:" || url.protocol === "http:") bridge.send("navigation.openExternal", { url: url.toString() });
  };
  const surface = (
    <FirebaseServicesProvider services={services}>
      <ToastProvider>
      <EmbeddedAuthProvider value={authValue} hostCapabilities={session.hostCapabilities}
        sendSignInRequest={sendSignInRequest} surfaceKind={surfaceKind}>
        <QueryClientProvider client={queryClient}>
          <LocaleProvider userId={null} profile={{ ...profile, locale: session.locale }}>
            <DialogProvider><EmbeddedNavigationContext.Provider value={navigateWithHost}><EmbeddedHostCapabilitiesContext.Provider value={session.hostCapabilities}>
            <EmbeddedShareImageContext.Provider value={shareImage}>
            {trainingSurface && <EmbeddedCoachNavigation defaultPage={mountedTrainingSurface === "plan" ? "plan" : "condition"} selectionKey={surfaceMountKey} />}
            <Suspense fallback={(
              <div className="orider-embedded-status" role="status" aria-label={t("surfaceStatus.loadingScreen")}>
                <div className="orider-embedded-status__pulse" />
              </div>
            )}>
              {isMenuPage(surfaceKind) ? (
                <MenuPageSurface page={surfaceKind} retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "clubs" ? (
                <ClubsSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "explore" ? (
                <ExploreSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "search" ? (
                <SearchSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "records-studio" ? (
                <RecordsStudioSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "event-detail" ? (
                <EventDetailSurface retryKey={retryKey} onReady={hubReady} onError={hubError} meetingInvite={session.meetingInvite} />
              ) : surfaceKind === "club-detail" ? (
                <ClubDetailSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "course-detail" ? (
                <CourseDetailSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "segment-detail" ? (
                <SegmentDetailSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "athlete-profile" ? (
                <AthleteProfileSurface retryKey={retryKey} onReady={hubReady} onError={hubError} />
              ) : surfaceKind === "activity-public" && activityId ? (
                <PublicActivitySurface embedded activityId={activityId} commentId={embeddedTarget} retryKey={retryKey}
                  thumbnailOnly={embeddedParams.get("view") === "thumbnail"}
                  thumbnailShape={embeddedParams.get("shape") === "square" ? "square" : "wide"}
                  onReady={() => bridge.send("surface.ready", { activityId })}
                  onError={(code) => bridge.send("surface.error", { code })} />
              ) : surfaceKind === "activity-analysis" && activityId ? (
                <ActivityAnalysisSurface
                  activityId={activityId}
                  retryKey={retryKey}
                  section={embeddedParams.get("section")}
                  onReady={() => surfaceLoading.ready({ activityId })}
                  onError={hubError}
                />
              ) : displayedTrainingSurface === "fitness" ? (
                <FitnessSurface
                  key={`${surfaceMountKey}:${retryKey}`}
                  retryKey={retryKey}
                  active={subscriptionsActive}
                  onReady={trainingReady}
                />
              ) : displayedTrainingSurface === "plan" ? (
                <PlanSurface
                  key={`${surfaceMountKey}:${retryKey}`}
                  retryKey={retryKey}
                  backgroundRefreshKey={planBackgroundRefreshKey}
                  active={subscriptionsActive}
                  onReady={trainingReady}
                  scheduledRunStarter={session.hostCapabilities.includes(RUN_START_SCHEDULED_CAPABILITY)
                    ? runStartChannel
                    : null}
                />
              ) : null}
            </Suspense>
          </EmbeddedShareImageContext.Provider>
          </EmbeddedHostCapabilitiesContext.Provider></EmbeddedNavigationContext.Provider></DialogProvider>
          </LocaleProvider>
        </QueryClientProvider>
      </EmbeddedAuthProvider>
      </ToastProvider>
    </FirebaseServicesProvider>
  );

  if (trainingSurface) {
    const title = session.locale === "en"
      ? mountedTrainingSurface === "fitness" ? "Fitness" : "Plan"
      : mountedTrainingSurface === "fitness" ? "피트니스" : "운동 계획";
    const loadingLabel = session.locale === "en" ? "Loading…" : "불러오는 중…";
    return (
      // 비활성 동안에는 모델과 화면을 유지하고 리스너만 멈춘다.
      <section
        className="orider-embedded-shell site-shell site-shell--padded pt-3 pb-6 coach-surface ds-touch-compact"
        aria-labelledby="orider-training-surface-title"
        hidden={!trainingSurfaceVisible}
      >
        <header className="orider-embedded-shell__header">
          <h1 id="orider-training-surface-title">{title}</h1>
          <p ref={shellStatusRef} role="status">{loadingLabel}</p>
        </header>
        {surfaceGateLoading ? (
          <div className="orider-embedded-status" role="status" aria-label={loadingLabel}>
            <div className="orider-embedded-status__pulse" />
          </div>
        ) : surface}
      </section>
    );
  }

  return surface;
}

export default function EmbeddedBootstrapRoot({
  bridgeFactory = () => createEmbeddedBridge(createWebViewTransport()),
  surfaceKind = "activity-analysis",
}: EmbeddedBootstrapRootProps) {
  const { t } = useTranslation("common");
  const { activityId, "*": subpage } = useParams();
  const location = useLocation();
  const liveDark = usesLiveDarkAppearance(location.pathname);
  const liveDarkRef = useRef(liveDark);
  liveDarkRef.current = liveDark;
  const rootRef = useRef<HTMLDivElement>(null);
  const [bridge] = useState(bridgeFactory);
  const [runStartChannel] = useState(() => createRunStartChannel({
    send: (payload, requestId) => bridge.send("run.startScheduled", payload, requestId),
  }));
  const [session, setSession] = useState<AcceptedSession | null>(null);
  const readPathname = useEffectEvent(() => location.pathname);
  const meetingInvite = session?.meetingInvite;
  useEffect(() => {
    if (meetingInvite && meetingInvite.pathname !== location.pathname) meetingInvite.clear();
  }, [location.pathname, meetingInvite]);
  useEffect(() => {
    if (session && rootRef.current) {
      const resolved = applyHostContract(rootRef.current, session, liveDark);
      window.dispatchEvent(new CustomEvent("orider:themechange", { detail: { resolved } }));
    }
  }, [session, liveDark]);
  // 앱은 헤더 종목을 바꾸면 새 `sport=` 로 화면을 다시 연다 — 처음 연 값이 헤더 종목이다.
  const [openedSport] = useState<HeaderSport>(() => headerSportFromSearch(location.search));
  const headerSport = (surfaceKind === "fitness" || surfaceKind === "plan")
    && session?.hostCapabilities.includes(HOST_SPORT_HEADER_CAPABILITY) ? openedSport : null;
  const [retryKey, setRetryKey] = useState(0);
  const [hostForeground, setHostForeground] = useState(true);
  const initialTrainingSurface = surfaceKind === "fitness" || surfaceKind === "plan"
    ? surfaceKind
    : null;
  useEffect(() => {
    if (!initialTrainingSurface) return;
    // 인증 인계 중 JS 청크만 미리 받는다. 표면과 데이터 구독은 승인 이후에 마운트한다.
    const load = initialTrainingSurface === "fitness" ? loadFitnessSurface : loadPlanSurface;
    void load().catch((err: unknown) => {
      logClientError("embedded.surfacePreload", err, { surface: initialTrainingSurface });
    });
  }, [initialTrainingSurface]);
  const [surfaceSelection, setSurfaceSelection] = useState<SurfaceSelectionState>({
    generation: 0,
    surface: initialTrainingSurface,
    requestId: undefined,
    mounted: initialTrainingSurface,
    mountKey: 0,
    reuseReady: false,
  });
  const mountedTrainingSurface = useRef<MountedTrainingSurface | null>(
    initialTrainingSurface
      ? { surface: initialTrainingSurface, mountKey: 0, lastReady: null, hiddenAt: null, refreshedAt: Date.now() }
      : null,
  );
  // 숨겼다 다시 보인 계획 표면에 백그라운드 갱신을 요청하는 카운터(재마운트 없음).
  const [planBackgroundRefreshKey, setPlanBackgroundRefreshKey] = useState(0);
  const reuseAckGeneration = useRef(-1);
  const [scrollReset, setScrollReset] = useState(0);
  const resetListScroll = useCallback(() => {
    rootRef.current?.querySelectorAll<HTMLElement>("[data-embedded-scroll-container]").forEach(list => { list.scrollTop = 0; });
  }, []);
  // 메시지 처리 직후(커밋 전)에 도착한 표면 콜백도 최신 선택에 응답하도록 동기 사본을 둔다.
  const latestSelection = useRef(surfaceSelection);
  const commitSurfaceSelection = useCallback((next: SurfaceSelectionState) => {
    latestSelection.current = next;
    setSurfaceSelection(next);
  }, []);
  const authorizedUid = useRef<string | null>(null);
  /** 허브 표면이 로그인 없이(게스트) 승인됐는지. */
  const guestAuthorized = useRef(false);
  const acceptedUid = useRef<string | null>(null);
  const sessionAccepted = useRef(false);
  const selectionGeneration = useRef(0);
  const hasHostTrainingSelection = useRef(false);
  const coachReset = useRef<{ search: string; finish: () => void } | null>(null);
  const activeSelectionRequestId = useRef<string | undefined>(undefined);
  const authorizationAttempt = useRef(0);
  useLayoutEffect(() => () => {
    sessionAccepted.current = false;
    authorizationAttempt.current += 1;
  }, []);
  const surfaceLoadingFlow = useRef<SurfaceLoadingFlow | null>(null);
  const embedded = initEmbeddedFirebase();
  // 브리지·인증 구독은 Firestore 인스턴스와 무관하다. 계정 전환으로 Firestore 가 새로 만들어져도
  // 구독(과 브리지)이 다시 만들어지지 않도록 표면용 services 와 분리한다.
  const controlServices = useMemo(() => ({
    auth: embedded.auth,
    functions: embedded.functions,
    ensureAppCheckReady: ensureEmbeddedAppCheckReady,
    getAppCheckToken: getEmbeddedAppCheckToken,
  }), [embedded.auth, embedded.functions]);
  const [firestore, setFirestore] = useState(() => embedded.firestore);
  const [, observeSdkViewer] = useState(embedded.auth.currentUser);
  const isSessionApproved = useCallback((viewer: FirebaseServices["auth"]["currentUser"]) =>
    sessionAccepted.current && viewer === controlServices.auth.currentUser
    && viewer?.isAnonymous !== true && (viewer?.uid ?? null) === acceptedUid.current, [controlServices.auth]);
  const hostDiagnosticServices = useMemo(() => ({ ...controlServices, isSessionApproved }), [controlServices, isSessionApproved]);
  const approvalAttempt = authorizationAttempt.current;
  const services = useMemo<FirebaseServices>(
    () => {
      const isSurfaceSessionApproved: NonNullable<FirebaseServices["isSessionApproved"]> =
        viewer => authorizationAttempt.current === approvalAttempt && isSessionApproved(viewer);
      return {
        ...controlServices, firestore, scope: "embedded",
        isSessionApproved: isSurfaceSessionApproved,
        // 공유 웹 서비스가 App Check를 기다리는 동안에도 호스트는 표면 승인을 철회할 수 있다.
        ensurePublicProfileAppCheckReady: async () => {
          const viewer = controlServices.auth.currentUser;
          if (!isSurfaceSessionApproved(viewer)) throw new Error("account_changed");
          await controlServices.getAppCheckToken(false);
          if (!isSurfaceSessionApproved(viewer)) throw new Error("account_changed");
        },
        ensureAppCheckReady: async forceRefresh => {
          const viewer = controlServices.auth.currentUser;
          if (!isSurfaceSessionApproved(viewer)) throw new Error("account_changed");
          await controlServices.ensureAppCheckReady(forceRefresh);
          if (!isSurfaceSessionApproved(viewer)) throw new Error("account_changed");
        },
      };
    },
    [controlServices, firestore, isSessionApproved, approvalAttempt],
  );
  // 로그아웃·계정 변경 뒤 이전 계정 데이터를 버리는 요청. 표면이 언마운트된(리스너가 닫힌)
  // 다음 커밋의 effect 에서 처리한다.
  const [accountReleaseRequest, setAccountReleaseRequest] = useState(0);
  useEffect(() => {
    if (accountReleaseRequest === 0) return;
    void isolateEmbeddedAccount(null).then(
      () => setFirestore(getEmbeddedFirestore()),
      // 실패하면 소유 계정이 유지되어 다음 sessionAccepted 가 격리를 다시 시도한다.
      (err: unknown) => logClientError("embedded.accountIsolation.release", err, undefined, hostDiagnosticServices),
    );
  }, [accountReleaseRequest, hostDiagnosticServices]);

  const safeSend = useCallback((
    type: Parameters<EmbeddedBridge["send"]>[0],
    payload: unknown,
    requestId?: string,
  ) => {
    try {
      bridge.send(type, payload, requestId);
      return true;
    } catch {
      logClientError("embedded.bridgeSend", new Error("embedded-bridge/send-failed"), { type },
        hostDiagnosticServices, null, type);
      return false;
    }
  }, [bridge, hostDiagnosticServices]);

  const [surfaceFailure, setSurfaceFailure] = useState<SurfaceFailureReason | null>(null);
  const [surfaceRecoveryKey, setSurfaceRecoveryKey] = useState(0);
  const surfaceCrashed = useRef(false);
  const retryAcceptance = useRef<(() => void) | null>(null);
  const surfaceLoading = useMemo(() => createSurfaceLoading(surfaceKind, safeSend, setSurfaceFailure),
    [safeSend, surfaceKind]);
  // Registration and other subpages share the webview but have their own loading UI.
  const trackPrimaryContent = !subpage || surfaceKind === "club-detail" && ["news", "events"].includes(subpage);
  useLayoutEffect(() => surfaceLoading.trackContent(trackPrimaryContent), [surfaceLoading, trackPrimaryContent]);
  const retryStandaloneSurface = useCallback((requestId?: string) => {
    if (retryAcceptance.current) {
      retryAcceptance.current();
      return;
    }
    surfaceLoading.start(requestId);
    if (surfaceCrashed.current) {
      surfaceCrashed.current = false;
      setSurfaceRecoveryKey(key => key + 1);
    }
    setRetryKey(key => key + 1);
  }, [surfaceLoading]);
  useEffect(() => surfaceLoading.stop, [surfaceLoading]);

  const handleTrainingShellReady = useCallback((
    surface: TrainingSurfaceKind,
    generation: number,
  ) => {
    if (
      selectionGeneration.current !== generation
      || latestSelection.current.surface !== surface
      || latestSelection.current.generation !== generation
    ) return;
    safeSend("surface.shellReady", {}, latestSelection.current.requestId);
    const flow = surfaceLoadingFlow.current;
    if (!flow || flow.surface !== surface || flow.generation !== generation) return;
    safeSend("telemetry.event", {
      name: "embedded_surface_loading",
      surface: flow.surface,
      elapsedMs: Math.min(120_000, Math.max(0, Math.round(performance.now() - flow.startedAt))),
      loadState: flow.reused ? "warm" : "cold",
      milestone: "shell_visible",
    }, flow.requestId);
  }, [safeSend]);

  const handleTrainingSurfaceReady = useCallback((
    surface: TrainingSurfaceKind,
    generation: number,
    requestId: string | undefined,
    status: "cached" | "fresh" | "error" = "fresh",
    contentComplete = true,
  ) => {
    if (
      selectionGeneration.current !== generation
      || latestSelection.current.surface !== surface
      || latestSelection.current.generation !== generation
    ) return;
    const flow = surfaceLoadingFlow.current;
    if (flow && flow.surface === surface && flow.generation === generation) {
      if (status === "cached" && !flow.cacheHit) {
        flow.cacheHit = true;
        const elapsedMs = Math.min(120_000, Math.max(0, Math.round(performance.now() - flow.startedAt)));
        safeSend("telemetry.event", {
          name: "embedded_surface_loading",
          surface: flow.surface,
          elapsedMs,
          loadState: "warm",
          milestone: "cache_hit",
        }, flow.requestId);
      }
      if (status === "cached" && contentComplete && !flow.cachedContentReported) {
        flow.cachedContentReported = true;
        const elapsedMs = Math.min(120_000, Math.max(0, Math.round(performance.now() - flow.startedAt)));
        safeSend("telemetry.event", {
          name: "embedded_surface_loading",
          surface: flow.surface,
          elapsedMs,
          loadState: "warm",
          milestone: "cached_content",
        }, flow.requestId);
      }
      if (status === "fresh" && contentComplete) {
        // 정상 완료 milestone만 trace를 소비한다. 인라인 오류 뒤 같은 셸에서 재시도해
        // 복구되면 최초 탭 진입과 연결된 fresh_complete를 한 번 기록한다.
        surfaceLoadingFlow.current = null;
        safeSend("telemetry.event", {
          name: "embedded_surface_loading",
          surface: flow.surface,
          elapsedMs: Math.min(120_000, Math.max(0, Math.round(performance.now() - flow.startedAt))),
          loadState: flow.cacheHit || flow.reused ? "warm" : "cold",
          milestone: "fresh_complete",
        }, flow.requestId);
      }
    }
    if (status === "error") {
      safeSend("surface.error", { code: "surface_load_failed" }, requestId);
    } else {
      safeSend("surface.ready", {}, requestId);
    }
  }, [safeSend]);

  const navigate = useNavigate();
  const resetCoachPage = useEffectEvent((surface: TrainingSurfaceKind, applySelection: (refresh?: boolean) => void) => {
    const current = new URLSearchParams(location.search);
    const next = new URLSearchParams();
    const sport = current.get("sport");
    if (sport) next.set("sport", sport);
    const kept = sport ? `?${next}` : "";
    // 아래 종목 되돌리기와 서로 고쳐 쓰지 않게 목적지부터 헤더 종목에 맞춘다.
    const search = headerSport ? headerSportSearch(kept, surface, headerSport) : kept;
    const page = embeddedCoachPage(current.get("page"));
    const depth = embeddedNavigationDepth(window.history);
    const refresh = depth > 0 || (page !== null && page !== (surface === "fitness" ? "condition" : "plan"));
    const finish = () => {
      applySelection(refresh);
      setScrollReset(key => key + 1);
    };

    if (depth === 0 && location.search === search && !location.hash && !location.state) {
      finish();
      return;
    }
    coachReset.current = { search, finish };
    if (depth > 0) navigate(-depth);
    else navigate({ search, hash: "" }, { replace: true });
  });
  const sendNavigationDepth = useCallback(() => {
    safeSend("navigation.depth", { depth: embeddedNavigationDepth(window.history) });
  }, [safeSend]);
  useLayoutEffect(() => {
    if (!sessionAccepted.current) return;
    sendNavigationDepth();
    const reset = coachReset.current;
    if (!reset || embeddedNavigationDepth(window.history) !== 0) return;
    if (location.search !== reset.search || location.hash || location.state) {
      navigate({ search: reset.search, hash: "" }, { replace: true });
      return;
    }
    coachReset.current = null;
    reset.finish();
  }, [location, navigate, sendNavigationDepth]);

  const shownSurface = surfaceSelection.surface ?? surfaceSelection.mounted;
  useHeaderSportGuard(headerSport, shownSurface);

  const handleNavigation = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-embedded-public-browser]")) return;
    const anchor = target.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;
    let destination: URL;
    try {
      destination = new URL(anchor.href, window.location.href);
    } catch {
      event.preventDefault();
      return;
    }
    // 앱이 할 수 없는 동작(파일 저장 등)은 같은 origin 이어도 외부 브라우저로 넘긴다.
    if (anchor.hasAttribute("data-embedded-open-external")) {
      event.preventDefault();
      safeSend("navigation.openExternal", { url: destination.toString() });
      return;
    }
    if (destination.origin === window.location.origin && !isManualPath(destination.pathname) && !(externalNoticesEnabled() && isExternalNoticePath(destination.pathname))) {
      const path = `${destination.pathname}${destination.search}${destination.hash}`;
      const internal = embeddedInternalDestination(location.pathname, path, location.search);
      const nativeMeeting = !internal && embeddedNativeMeetingDestination(location.pathname, path);
      if (!nativeMeeting && (internal || destination.pathname === location.pathname)) {
        // Router links get their own click first, retaining replace and state. Plain anchors use the fallback.
        if (event.eventPhase === Event.CAPTURING_PHASE) return;
        event.preventDefault();
        const fragment = anchor.getAttribute("href");
        if (destination.pathname === location.pathname && fragment?.startsWith("#")) {
          // A document shortcut scrolls in place and keeps the current router entry and state.
          navigate(path, { replace: true, state: location.state });
          let targetId = fragment.slice(1);
          try { targetId = decodeURIComponent(targetId); } catch { /* Use the literal id when not URL-encoded. */ }
          if (targetId) document.getElementById(targetId)?.scrollIntoView?.();
          else window.scrollTo(0, 0);
          return;
        }
        navigate(internal ?? path, { replace: !!internal && /\/embed\/(clubs|explore)\/?$/.test(location.pathname) });
        return;
      }
      event.preventDefault();
      safeSend("navigation.openNative", { path: nativeMeeting || path });
    } else {
      event.preventDefault();
      if (destination.protocol === "https:" || destination.protocol === "http:") {
        safeSend("navigation.openExternal", { url: destination.toString() });
      }
    }
  }, [safeSend, navigate, location.pathname, location.search, location.state]);

  useEffect(() => {
    let meetingInviteAdvertised = false;
    let inviteAuthorization: { requestId?: string; expectedUid: string | null } | null = null;
    const handleMessage = (message: HostBridgeEnvelope) => {
      if (message.type === "host.authorize") {
        const authorization = parseAuthorizePayload(message.payload, isHubSurfaceKind(surfaceKind) || isPublicMenuPage(surfaceKind));
        if (!authorization) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
          return;
        }
        const previousUid = inviteAuthorization?.expectedUid ?? acceptedUid.current;
        if (previousUid && previousUid !== authorization.expectedUid) clearEmbeddedUrlInvite(readPathname());
        inviteAuthorization = { requestId: message.requestId, expectedUid: authorization.expectedUid };
        retryAcceptance.current = null;
        const attempt = authorizationAttempt.current + 1;
        authorizationAttempt.current = attempt;
        authorizedUid.current = null;
        guestAuthorized.current = false;
        acceptedUid.current = null;
        sessionAccepted.current = false;
        selectionGeneration.current += 1;
        surfaceLoadingFlow.current = null;
        activeSelectionRequestId.current = undefined;
        setSession(null);
        surfaceLoading.stop();
        setSurfaceFailure(null);
        void consumeAppHandoffCode({
          auth: controlServices.auth,
          functions: controlServices.functions,
          ensureAppCheckReady: controlServices.ensureAppCheckReady,
        }).then(() => controlServices.auth.authStateReady()).then(() => {
          if (authorizationAttempt.current !== attempt) return;
          const viewer = controlServices.auth.currentUser;
          const uid = viewer?.uid ?? null;
          authorizedUid.current = viewer?.isAnonymous !== true && uid !== null && uid === authorization.expectedUid ? uid : null;
          // 허브 표면은 로그인 인계가 없거나 실패해도(웹 세션 없음) 공개 목록을 게스트로 연다.
          // 다른 계정으로 로그인된 상태(uid 불일치)는 지금처럼 거절한다.
          guestAuthorized.current = (isHubSurfaceKind(surfaceKind) || isPublicMenuPage(surfaceKind)) && uid === null;
          if (authorizedUid.current === null || controlServices.auth.currentUser?.isAnonymous === true) {
            clearTrainingSurfaceCache();
            // 이전 계정의 Firestore 문서도 다음 승인까지 메모리에 두지 않는다(표면은 위에서 내렸다).
            setAccountReleaseRequest((request) => request + 1);
          }
          safeSend("auth.state", { uid: viewer?.isAnonymous === true ? null : uid }, message.requestId);
        }).catch(() => {
          if (authorizationAttempt.current !== attempt) return;
          authorizedUid.current = null;
          safeSend("auth.state", { uid: null }, message.requestId);
        });
        return;
      }

      if (message.type === "host.sessionAccepted") {
        retryAcceptance.current = null;
        const accepted = parseAcceptedSession(message.payload, meetingInviteAdvertised);
        const currentUid = controlServices.auth.currentUser?.uid ?? null;
        if (!accepted) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
          return;
        }
        accepted.requestId = message.requestId;
        if (guestAuthorized.current && currentUid === null) {
          if (rootRef.current) applyHostContract(rootRef.current, accepted, liveDarkRef.current);
          acceptedUid.current = null;
          sessionAccepted.current = true;
          surfaceLoading.start(message.requestId);
          sendNavigationDepth();
          selectionGeneration.current += 1;
          activeSelectionRequestId.current = undefined;
          surfaceLoadingFlow.current = null;
          const attempt = authorizationAttempt.current;
          // 이전 계정의 Firestore 캐시가 남아 있으면 게스트 표면 전에 버린다.
          void isolateEmbeddedAccount(null).then(() => {
            if (authorizationAttempt.current !== attempt || !sessionAccepted.current) return;
            setFirestore(getEmbeddedFirestore());
            setSession(accepted);
          }, (err: unknown) => {
            logClientError("embedded.accountIsolation.accept", err, { phase: "guest", waited: true, uid: null });
            if (authorizationAttempt.current !== attempt) return;
            sessionAccepted.current = false;
            if (surfaceLoading.enabled) {
              retryAcceptance.current = () => handleMessage(message);
              surfaceLoading.error("surface_load_failed", surfaceFailureReason(err), message.requestId);
            } else safeSend("surface.error", { code: "surface_load_failed" }, message.requestId);
          });
          return;
        }
        if (controlServices.auth.currentUser?.isAnonymous === true || !authorizedUid.current || authorizedUid.current !== currentUid) {
          clearTrainingSurfaceCache();
          surfaceLoadingFlow.current = null;
          activeSelectionRequestId.current = undefined;
          setSession(null);
          safeSend("surface.error", { code: "auth_uid_mismatch" }, message.requestId);
          return;
        }
        const pathname = readPathname();
        const hostSupportsMeetingInvite = accepted.hostCapabilities.includes(MEETING_INVITE_CAPABILITY);
        const payload = message.payload;
        const hasBridgeInvite = meetingInviteAdvertised && isRecord(payload) && ("invite" in payload || "inviteBinding" in payload);
        if (hostSupportsMeetingInvite) clearEmbeddedUrlInvite(pathname);
        let code: string | null = null;
        if (hasBridgeInvite) {
          const binding = payload.inviteBinding;
          // The acceptance envelope's requestId tracks the surface session.
          if (
            hostSupportsMeetingInvite
            && accepted.hostCapabilities.includes(MEETING_INVITE_BINDING_CAPABILITY)
            && inviteAuthorization?.requestId
            && isRecord(binding)
            && hasOnlyKeys(binding, ["authorizeRequestId", "approvedUid"])
            && binding.authorizeRequestId === inviteAuthorization.requestId
            && binding.approvedUid === currentUid
          ) {
            code = parseMeetingInvite(payload.invite);
            if (!code) logClientError("embedded.meetingInvite", new Error("embedded-bridge/invalid-meeting-invite"),
              undefined, hostDiagnosticServices);
          } else {
            logClientError("embedded.meetingInvite", new Error("embedded-bridge/meeting-invite-binding-mismatch"),
              undefined, hostDiagnosticServices);
          }
        } else {
          code = readEmbeddedUrlInvite(pathname, currentUid);
        }
        if (code && surfaceKind === "event-detail" && isEmbeddedMeetingInvitePath(pathname)) {
          const invite: EmbeddedMeetingInvite = {
            pathname,
            code,
            clear: () => {
              clearEmbeddedUrlInvite(pathname);
              setSession(current => current?.meetingInvite === invite
                ? { ...current, meetingInvite: undefined }
                : current);
            },
          };
          accepted.meetingInvite = invite;
        }
        prepareTrainingSurfaceCacheOwner(currentUid);
        if (rootRef.current) applyHostContract(rootRef.current, accepted, liveDarkRef.current);
        acceptedUid.current = currentUid;
        sessionAccepted.current = true;
        surfaceLoading.start(message.requestId);
        sendNavigationDepth();
        hasHostTrainingSelection.current = false;
        coachReset.current = null;
        const generation = selectionGeneration.current + 1;
        selectionGeneration.current = generation;
        activeSelectionRequestId.current = undefined;
        mountedTrainingSurface.current = initialTrainingSurface
          ? {
            surface: initialTrainingSurface,
            mountKey: generation,
            lastReady: null,
            hiddenAt: null,
            refreshedAt: Date.now(),
          }
          : null;
        commitSurfaceSelection({
          generation,
          surface: initialTrainingSurface,
          requestId: undefined,
          mounted: initialTrainingSurface,
          mountKey: generation,
          reuseReady: false,
        });
        surfaceLoadingFlow.current = null;
        if ((surfaceKind === "fitness" || surfaceKind === "plan") && message.requestId) {
          const flow: SurfaceLoadingFlow = {
            generation,
            requestId: message.requestId,
            startedAt: performance.now(),
            surface: surfaceKind,
            cacheHit: false,
            cachedContentReported: false,
            reused: false,
          };
          surfaceLoadingFlow.current = flow;
          safeSend("telemetry.event", {
            name: "embedded_surface_loading",
            surface: flow.surface,
            elapsedMs: 0,
            loadState: "cold",
            milestone: "session_accepted",
          }, flow.requestId);
        }
        // 이전 계정이 쓰던 Firestore 캐시를 다음 계정 표면이 마운트되기 전에 비운다.
        const previousOwner = embeddedFirestoreOwnerUid();
        const isolationPhase = previousOwner === currentUid
          ? "same_account"
          : previousOwner === null ? "fresh_instance" : "account_switch";
        const ready = embeddedAccountReady(currentUid);
        const isolation = isolateEmbeddedAccount(currentUid);
        if (ready) {
          void isolation.catch((err: unknown) => logClientError("embedded.accountIsolation.accept", err, {
            phase: isolationPhase, waited: false, uid: currentUid,
          }));
          setSession(accepted);
          return;
        }
        const attempt = authorizationAttempt.current;
        const isCurrentAcceptance = () => authorizationAttempt.current === attempt
          && sessionAccepted.current
          && acceptedUid.current === currentUid;
        void isolation.then(() => {
          if (!isCurrentAcceptance()) return;
          setFirestore(getEmbeddedFirestore());
          setSession(accepted);
        }, (err: unknown) => {
          logClientError("embedded.accountIsolation.accept", err, {
            phase: isolationPhase, waited: true, uid: currentUid,
          });
          if (!isCurrentAcceptance()) return;
          sessionAccepted.current = false;
          acceptedUid.current = null;
          surfaceLoadingFlow.current = null;
          if (surfaceLoading.enabled) {
            retryAcceptance.current = () => handleMessage(message);
            surfaceLoading.error("surface_load_failed", surfaceFailureReason(err), message.requestId);
          } else safeSend("surface.error", { code: "surface_load_failed" }, message.requestId);
        });
        return;
      }

      if (message.type === "host.surfaceSelected") {
        const selection = parseSurfaceSelectionMessage(message);
        if (!selection) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
          return;
        }
        if (
          !sessionAccepted.current
          || (controlServices.auth.currentUser?.uid ?? null) !== acceptedUid.current
          || (isStandaloneSurfaceKind(surfaceKind)
            ? (surfaceKind !== "clubs" && surfaceKind !== "explore") || selection.surface !== surfaceKind
            : !acceptedUid.current || selection.surface === "clubs" || selection.surface === "explore")
        ) {
          if (acceptedUid.current && controlServices.auth.currentUser?.uid !== acceptedUid.current) {
            clearTrainingSurfaceCache();
          }
          safeSend("surface.error", { code: "invalid_host_state" }, message.requestId);
          return;
        }
        if (selection.surface === "clubs" || selection.surface === "explore") {
          setScrollReset(key => key + 1);
          return;
        }
        const { surface } = selection;
        // The initial selection confirms the just-opened route, including any deep link.
        const reselected = hasHostTrainingSelection.current && surface !== null
          && surface === latestSelection.current.surface;
        hasHostTrainingSelection.current = true;
        coachReset.current = null;
        const applySelection = (refresh = false) => {
          const generation = selectionGeneration.current + 1;
          selectionGeneration.current = generation;
          activeSelectionRequestId.current = selection.requestId;
          // 같은 콘텐츠로 돌아오면 마운트를 유지한다. 재선택으로 다른 콘텐츠를 열거나
          // 로드 오류가 났을 때는 이전 준비 상태를 새 요청에 보내지 않는다.
          const now = Date.now();
          const previous = mountedTrainingSurface.current;
          const retained = !refresh && previous
            && previous.lastReady?.status !== "error"
            ? previous
            : null;
          let next: MountedTrainingSurface | null;
          if (surface === null) {
            next = retained ? { ...retained, hiddenAt: retained.hiddenAt ?? now } : null;
          } else if (retained?.surface === surface) {
            next = { ...retained, hiddenAt: null };
            // 숨겼다 다시 보인 계획 표면은 일회성 조회라 숨긴 동안의 변경을 놓친다 — 재마운트 없이 조용히 다시 읽는다.
            if (
              retained.surface === "plan"
              && retained.hiddenAt !== null
              && retained.lastReady !== null
              && now - retained.refreshedAt >= PLAN_BACKGROUND_REFRESH_MIN_INTERVAL_MS
            ) {
              next.refreshedAt = now;
              setPlanBackgroundRefreshKey((key) => key + 1);
            }
          } else {
            next = {
              surface: surface,
              mountKey: generation,
              lastReady: null,
              hiddenAt: null,
              refreshedAt: now,
            };
          }
          mountedTrainingSurface.current = next;
          // 이미 준비를 알린 표면을 다시 보여 주면 표면이 다시 알리지 않으므로 대신 응답한다.
          const reuseReady = surface !== null
            && retained !== null
            && next?.mountKey === retained.mountKey
            && retained.lastReady !== null;
          surfaceLoadingFlow.current = surface && selection.requestId
            ? {
              generation,
              requestId: selection.requestId,
              startedAt: performance.now(),
              surface: surface,
              cacheHit: false,
              cachedContentReported: false,
              reused: reuseReady,
            }
            : null;
          commitSurfaceSelection({
            generation,
            surface: surface,
            requestId: selection.requestId,
            mounted: next?.surface ?? null,
            mountKey: next?.mountKey ?? generation,
            reuseReady,
          });
        };
        if (reselected && surface) resetCoachPage(surface, applySelection);
        else applySelection();
        return;
      }

      if (message.type === "host.sessionRejected") {
        retryAcceptance.current = null;
        surfaceLoading.stop();
        setSurfaceFailure(null);
        clearTrainingSurfaceCache();
        if (!isRecord(message.payload) || !hasOnlyKeys(message.payload, ["reason"])) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
          return;
        }
        clearEmbeddedUrlInvite(readPathname());
        setSession(null);
        setAccountReleaseRequest((request) => request + 1);
        authorizationAttempt.current += 1;
        authorizedUid.current = null;
        guestAuthorized.current = false;
        acceptedUid.current = null;
        sessionAccepted.current = false;
        selectionGeneration.current += 1;
        surfaceLoadingFlow.current = null;
        activeSelectionRequestId.current = undefined;
        return;
      }

      if (message.type === "host.runStartResult") {
        // 대기 중 요청이 없는 응답(시간 초과 뒤 도착 등)은 조용히 버린다.
        if (!runStartChannel.deliver(message) && !parseRunStartResult(message)) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
        }
        return;
      }

      if (message.type === "host.themeChanged") {
        const theme = parseHostTheme(message.payload);
        if (!theme || !sessionAccepted.current) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
          return;
        }
        setSession((previous) => previous ? { ...previous, theme } : previous);
        return;
      }

      if (message.type === "host.lifecycle") {
        if (!isLifecyclePayload(message.payload)) {
          safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
        } else {
          const foreground = (message.payload as { state: string }).state === "foreground";
          setHostForeground(foreground);
          surfaceLoading.visibility(foreground && document.visibilityState !== "hidden", message.requestId);
        }
        return;
      }

      if (!isEmptyPayload(message.payload)) {
        safeSend("surface.error", { code: "invalid_host_payload" }, message.requestId);
        return;
      }
      if (message.type === "host.retry") {
        // 재시도는 표면을 새로 마운트하므로 이전 인스턴스의 준비 상태를 재사용하지 않는다.
        const mounted = mountedTrainingSurface.current;
        if (mounted) mountedTrainingSurface.current = { ...mounted, lastReady: null, refreshedAt: Date.now() };
        retryStandaloneSurface(message.requestId);
      } else if (message.type === "host.logout") {
        clearEmbeddedUrlInvite(readPathname());
        retryAcceptance.current = null;
        surfaceLoading.stop();
        setSurfaceFailure(null);
        clearTrainingSurfaceCache();
        authorizationAttempt.current += 1;
        authorizedUid.current = null;
        acceptedUid.current = null;
        sessionAccepted.current = false;
        selectionGeneration.current += 1;
        surfaceLoadingFlow.current = null;
        activeSelectionRequestId.current = undefined;
        setSession(null);
        setAccountReleaseRequest((request) => request + 1);
        void signOut(controlServices.auth);
      }
    };

    const unsubscribe = bridge.subscribe(handleMessage);
    const unsubscribeAuth = onIdTokenChanged(controlServices.auth, (user) => {
      observeSdkViewer(user);
      const onCacheError = (error: unknown) =>
        logClientError("embedded.authChangeCacheReset", error, {}, hostDiagnosticServices);
      const lockedUid = acceptedUid.current;
      if (lockedUid && user?.uid !== lockedUid) clearEmbeddedUrlInvite(readPathname());
      if (user?.isAnonymous === true) {
        const requestId = activeSelectionRequestId.current;
        clearTrainingSurfaceCache(onCacheError);
        authorizationAttempt.current += 1;
        acceptedUid.current = null;
        authorizedUid.current = null;
        sessionAccepted.current = false;
        selectionGeneration.current += 1;
        surfaceLoadingFlow.current = null;
        activeSelectionRequestId.current = undefined;
        setSession(null);
        setAccountReleaseRequest((request) => request + 1);
        retryAcceptance.current = null;
        surfaceLoading.stop();
        setSurfaceFailure(null);
        safeSend("surface.error", { code: "auth_uid_changed" }, requestId);
        return;
      }
      if (lockedUid ? user?.uid === lockedUid : !sessionAccepted.current || !guestAuthorized.current || user === null) return;
      const requestId = activeSelectionRequestId.current;
      clearTrainingSurfaceCache(onCacheError);
      authorizationAttempt.current += 1;
      acceptedUid.current = null;
      authorizedUid.current = null;
      guestAuthorized.current = false;
      sessionAccepted.current = false;
      selectionGeneration.current += 1;
      surfaceLoadingFlow.current = null;
      activeSelectionRequestId.current = undefined;
      setSession(null);
      setAccountReleaseRequest((request) => request + 1);
      retryAcceptance.current = null;
      surfaceLoading.stop();
      setSurfaceFailure(null);
      safeSend("surface.error", { code: "auth_uid_changed" }, requestId);
    });
    let bootstrapDisposed = false;
    const announceBootstrap = (persists: boolean) => {
      if (bootstrapDisposed) return;
      meetingInviteAdvertised = safeSend("bootstrap.ready", {
        contractVersion: CONTRACT_VERSION,
        capabilities: [
          RETAINED_SURFACE_SELECTION_CAPABILITY,
          HUB_SURFACE_SELECTION_CAPABILITY,
          NAVIGATION_DEPTH_CAPABILITY,
          SURFACE_SELECTION_REQUEST_ID_CAPABILITY,
          RUN_START_SCHEDULED_CAPABILITY,
          COURSE_RIDE_CAPABILITY,
          MEETING_RIDE_CAPABILITY,
          MEETING_INVITE_CAPABILITY,
          MEETING_INVITE_BINDING_CAPABILITY,
          CLUB_DETAIL_EMBED_CAPABILITY,
          COURSE_DETAIL_EMBED_CAPABILITY,
          SEGMENT_DETAIL_EMBED_CAPABILITY,
          ATHLETE_PROFILE_EMBED_CAPABILITY,
          RECORDS_STUDIO_EMBED_CAPABILITY,
          APP_MENU_EMBED_CAPABILITY,
          HOST_SIGN_IN_REQUEST_CAPABILITY,
          HOST_SHARE_IMAGE_CAPABILITY,
          HOST_SHARE_IMAGE_CONTEXT_CAPABILITY,
          HOST_SPORT_HEADER_CAPABILITY,
          ...(persists ? [EMBEDDED_PERSISTENT_AUTH_CAPABILITY] : []),
          "host.lifecycle",
          "host.themeChanged",
        ],
      });
    };
    const persistence = embeddedAuthPersistsSession();
    if (typeof persistence === "boolean") announceBootstrap(persistence);
    else void persistence.then(announceBootstrap).catch((error) => {
      // 화면이 닫혀도 완료된 저장 검사 실패는 기록한다. 전송 여부만 announceBootstrap이 판정한다.
      logClientError("embedded.auth.persistence", error);
      announceBootstrap(false);
    });
    return () => {
      bootstrapDisposed = true;
      unsubscribe();
      unsubscribeAuth();
      runStartChannel.dispose();
      bridge.dispose();
    };
  }, [bridge, commitSurfaceSelection, controlServices, hostDiagnosticServices, initialTrainingSurface, retryStandaloneSurface, runStartChannel, safeSend, sendNavigationDepth, surfaceKind, surfaceLoading]);

  const selectedTrainingSurface = isStandaloneSurfaceKind(surfaceKind)
    ? null
    : surfaceSelection.surface;
  // 코치는 표면(피트니스·계획) 안에서 하위 페이지(?page)와 종목(?sport, 통합 포함)을 바꾼다 — 화면마다 스크롤을 따로 기억한다.
  const scrollParams = new URLSearchParams(location.search);
  // 선수 프로필은 한 문서 안에서 탭(하위 경로)과 운동일지 종목(?sport)이 바뀐다. 탭 전환 스크롤은 탭 줄(OwnProfileTabRow)이
  // 맡으므로 여기서는 표면 하나로만 기억한다 — 키가 바뀌어 이전 위치로 옮기면 탭 줄이 맞춘 위치를 덮어쓴다(#2076).
  // 숨김 → 표시 복원(#2067)은 같은 키로 그대로 동작한다.
  const surfaceScrollKey = surfaceKind === "athlete-profile"
    ? `${surfaceSelection.mountKey}`
    : `${surfaceSelection.mountKey}:${scrollParams.get("hubPage") ?? scrollParams.get("page") ?? ""}:${scrollParams.get("sport") ?? ""}`;
  const trainingShellReady = useCallback(() => {
    if (!selectedTrainingSurface) return;
    handleTrainingShellReady(selectedTrainingSurface, surfaceSelection.generation);
  }, [handleTrainingShellReady, selectedTrainingSurface, surfaceSelection.generation]);
  const trainingSurfaceReady = useCallback((
    status: "cached" | "fresh" | "error" = "fresh",
    contentComplete = true,
  ) => {
    // 이 콜백을 만든 표면 인스턴스(mountKey)가 아직 마운트돼 있을 때만 받는다.
    const mounted = mountedTrainingSurface.current;
    if (!mounted || mounted.mountKey !== surfaceSelection.mountKey || mounted.surface !== surfaceSelection.mounted) {
      return;
    }
    // 숨긴 동안 도착한 준비도 기록해 둔다 — 같은 표면을 다시 고르면 이 상태로 바로 응답한다.
    mounted.lastReady = { status, contentComplete };
    // 응답은 커밋된 props 가 아니라 최신 선택에 보낸다. 재선택 메시지와 커밋 사이에 준비가
    // 도착하면 재선택 시점엔 lastReady 가 없어 대신 응답도 없으므로, 여기서 새 requestId 에 보낸다.
    const latest = latestSelection.current;
    if (isStandaloneSurfaceKind(surfaceKind) || !latest.surface || latest.mountKey !== mounted.mountKey) return;
    handleTrainingSurfaceReady(
      latest.surface,
      latest.generation,
      latest.requestId,
      status,
      contentComplete,
    );
  }, [handleTrainingSurfaceReady, surfaceKind, surfaceSelection.mountKey, surfaceSelection.mounted]);

  // 재사용한 표면은 이미 준비를 알렸으므로 새 requestId 에 마지막 준비 상태로 대신 응답한다.
  // 응답하지 않으면 호스트의 표면 렌더 제한 시간(10초)이 지나 오류 화면으로 바뀐다.
  useEffect(() => {
    const { generation, requestId, reuseReady, surface } = surfaceSelection;
    if (!reuseReady || !surface || reuseAckGeneration.current === generation) return;
    reuseAckGeneration.current = generation;
    const lastReady = mountedTrainingSurface.current?.lastReady;
    if (!lastReady) return;
    handleTrainingSurfaceReady(surface, generation, requestId, lastReady.status, lastReady.contentComplete);
  }, [handleTrainingSurfaceReady, surfaceSelection]);

  // 단일 현재 표면만 유지한다. 다른 표면·계정 전환은 기존 교체 경계를 따른다.
  const sdkViewer = services.auth.currentUser;
  const approvedSession = sessionAccepted.current && sdkViewer?.isAnonymous !== true
    && (sdkViewer?.uid ?? null) === acceptedUid.current;

  const authorizedSurface = session && (
    <EmbeddedLinkRouter>
    <EmbeddedHeaderSportContext.Provider value={headerSport}>
    <AuthorizedSurface
      key={sdkViewer?.uid ?? "signed-out"}
      surfaceLoading={surfaceLoading}
      activityId={activityId}
      approvedUid={acceptedUid.current}
      bridge={bridge}
      mountedTrainingSurface={isStandaloneSurfaceKind(surfaceKind) ? null : surfaceSelection.mounted}
      onTrainingShellReady={trainingShellReady}
      onTrainingSurfaceReady={trainingSurfaceReady}
      planBackgroundRefreshKey={planBackgroundRefreshKey}
      retryKey={retryKey}
      runStartChannel={runStartChannel}
      surfaceMountKey={surfaceSelection.mountKey}
      selectionRequestId={surfaceSelection.requestId}
      services={services}
      session={session}
      surfaceKind={surfaceKind}
      trainingSurfaceVisible={selectedTrainingSurface !== null}
    />
    </EmbeddedHeaderSportContext.Provider>
    </EmbeddedLinkRouter>
  );
  return (
    <div
      ref={rootRef}
      className="orider-embedded-root"
      data-testid="embedded-bootstrap-root"
      onClickCapture={handleNavigation}
      onClick={handleNavigation}
    >
      {session && approvedSession && (!isActivitySurfaceKind(surfaceKind) || activityId) ? (
        <RetainedSurfaceActivity foreground={hostForeground}
          onVisibilityChange={surfaceLoading.enabled ? surfaceLoading.visibility : undefined}
          contentVisible={isStandaloneSurfaceKind(surfaceKind) || selectedTrainingSurface !== null}
          scrollKey={surfaceScrollKey} scrollReset={scrollReset} onScrollReset={resetListScroll}>
          {surfaceLoading.enabled ? (
            <SurfaceLoadingContext.Provider value={surfaceLoading}>
              <ErrorBoundary key={surfaceRecoveryKey} fallback={() => null}
                onError={error => {
                  surfaceCrashed.current = true;
                  surfaceLoading.error("surface_load_failed", surfaceFailureReason(error));
                }}>
                <div style={{ display: surfaceFailure ? "none" : "contents" }}>{authorizedSurface}</div>
              </ErrorBoundary>
            </SurfaceLoadingContext.Provider>
          ) : authorizedSurface}
        </RetainedSurfaceActivity>
      ) : !surfaceFailure && (
        <div className="orider-embedded-status" role="status" aria-label={t("surfaceStatus.waitingAuthorization")}>
          <div className="orider-embedded-status__pulse" />
        </div>
      )}
      {surfaceFailure && <EmbeddedSurfaceState
        title={t("embeddedFailure.title", { surface: t(`embeddedFailure.surface.${surfaceKind}`) })}
        message={t(surfaceFailure === "unknown" ? "embeddedStatus.unavailable" : `embeddedFailure.${surfaceFailure}`)}
        onRetry={() => retryStandaloneSurface()}
      />}
    </div>
  );
}

export const embeddedContractTestApi = {
  parseAcceptedSession,
  parseAuthorizePayload,
};
