import Avatar from "../../components/Avatar";
import { useEmbeddedBackTo, useEmbeddedMode } from "../../embedded/EmbeddedNavigationContext";
import { isLocalWorldEventEnabled, useWorldEvent } from "../../features/ride-world/useWorldEvent";
import "../EventControls.css";
import GlossaryProvider from "../../components/common/GlossaryProvider";
import GlossaryText from "../../components/common/GlossaryText";
import { Eye, Flag, LayoutDashboard, Link2, TrafficCone, X } from "lucide-react";
import "../ExploreReview.css";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { useLocalizedNavigate as useNavigate } from "../../hooks/useLocalizedNavigate";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ensureAppCheckReady, firestore, functions } from "../../services/firebase";
import { logClientError } from "../../services/errorLogger";
import { useDialog } from "../../contexts/DialogContext";
import EventMap from "../../components/event/EventMap";
import { EmptyState, ErrorState, LoadingSkeleton, Resolvable } from "../../components/redesign";
import { Button, Card, IconButton, Switch, Text, Input } from "../../theme/components";
import { buildOriderSharePayload, shareOrCopy } from "../../features/share/oriderShareText";
import { activeViewerCountFromSummary, viewerSessionIdForEvent } from "../../features/event/viewerPresence";
import { createViewerHeartbeatRunner } from "../../features/event/liveViewerRecovery";
import { useAuth } from "../../contexts/AuthContext";
import AppInstallLinks from "../../components/AppInstallLinks";
import {
  classifyFirestoreFatalError,
  executeFirestoreSessionRecovery,
  firestoreRecoveryLogContext,
  prepareFirestoreSessionRecovery,
  shouldAbortForFirestoreRecovery,
} from "../../utils/firestoreSessionRecovery";
import { ICON_SIZE } from "../../theme/tokens/icon";
import EventObserverMap from "../../features/event/observer/EventObserverMap";
import { useWorldSensors } from "../../features/event/observer/useWorldSensors";
import { observerId } from "../../features/event/observer/eventObserver";
import { useEventWorldAccess } from "../../features/event/observer/useEventWorldAccess";
import ObserverSwitch from "../../features/event/observer/ObserverSwitch";
import { toObserverCourse } from "../../features/event/observer/eventObserver";

const WORLD_PRESENCE_GRACE_MS = 3_000;

export interface SnapshotLocation {
  rideKind?: "outdoor" | "virtual";
  uid: string;
  lat: number;
  lng: number;
  speed: number | null;
  distance: number | null;
  status: string;
  displayName: string;
  bib: number | null;
  category: string | null;
  rank: number | null;
  overallRank: number | null;
  lastCp: number | null;
  geohash: string | null;
  /** 활동 운동시간(초). 앱이 publish 한 경우에만 채워짐. null 가능 (옛 스냅샷 호환). */
  durationSec?: number | null;
  /** 심박(bpm). HR 공유 OFF 또는 HRM 미연결 멤버는 null. */
  hr?: number | null;
}

export interface SnapshotData {
  timestamp: number;
  counts: {
    riding: number;
    finished: number;
    dnf: number;
    sos: number;
    offCourse: number;
    total: number;
  };
  checkpoints: Array<{ cpId: string; name: string; passedCount: number }>;
  locations: SnapshotLocation[];
}

interface HighlightItem {
  key: string;
  ts: number;
  bib: number | null;
  name: string;
  color: string;
  message: string;
  sub?: string;
}

const FOLLOW_COLORS = ["var(--lime)", "var(--aqua)", "var(--amber)", "var(--rose)"] as const;

export function normalizeSnapshotData(raw: Partial<SnapshotData>): SnapshotData {
  const locations = Array.isArray(raw.locations) ? raw.locations : [];
  const checkpoints = Array.isArray(raw.checkpoints) ? raw.checkpoints : [];
  return {
    timestamp: typeof raw.timestamp === "number" ? raw.timestamp : Date.now(),
    counts: {
      riding: raw.counts?.riding ?? 0,
      finished: raw.counts?.finished ?? 0,
      dnf: raw.counts?.dnf ?? 0,
      sos: raw.counts?.sos ?? 0,
      offCourse: raw.counts?.offCourse ?? 0,
      total: raw.counts?.total ?? locations.length,
    },
    checkpoints,
    locations,
  };
}

/** Format duration in seconds as h:mm:ss or m:ss. Returns "—" for null/zero. */
function formatDuration(sec: number | null | undefined): string {
  if (sec == null || sec <= 0) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function loadFollowedBibs(eventId: string): number[] {
  try {
    const raw = localStorage.getItem(`event-follow:${eventId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((b) => typeof b === "number") : [];
  } catch {
    return [];
  }
}

function saveFollowedBibs(eventId: string, bibs: number[]): void {
  try {
    localStorage.setItem(`event-follow:${eventId}`, JSON.stringify(bibs));
  } catch {
    // ignore
  }
}

/** SOS 하이라이트 생성 여부 — 이전 상태에서 SOS로 전환됐고 음소거되지 않은 경우만. */
export function shouldEmitSosHighlight(prevStatus: string | undefined, status: string, muted: boolean): boolean {
  return status === "SOS" && prevStatus !== undefined && prevStatus !== status && !muted;
}

function loadSosMuted(eventId: string): boolean {
  try {
    return localStorage.getItem(`event-sos-mute:${eventId}`) === "1";
  } catch {
    return false;
  }
}

function saveSosMuted(eventId: string, muted: boolean): void {
  try {
    if (muted) localStorage.setItem(`event-sos-mute:${eventId}`, "1");
    else localStorage.removeItem(`event-sos-mute:${eventId}`);
  } catch {
    // ignore
  }
}

function formatHHMM(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function RiderCard({
  loc,
  totalDistKm,
  color,
  heartRate,
  power,
  onUnfollow,
}: {
  loc: SnapshotLocation;
  totalDistKm: number;
  color: string;
  heartRate: number | null | undefined;
  power: number | null | undefined;
  onUnfollow: () => void;
}) {
  const { t } = useTranslation("event");
  const distKm = loc.distance == null ? null : loc.distance / 1000;
  const pct = totalDistKm > 0 && distKm != null ? Math.min(100, (distKm / totalDistKm) * 100) : 0;
  const statusText =
    loc.status === "FINISHED" ? t("liveView.resultPending") :
    loc.status === "DNF" ? "DNF" :
    loc.status === "SOS" ? "SOS" :
    t("liveView.riding");
  return (
    <Card padding="none"
      style={{ padding: 'var(--space-5)', borderLeft: `3px solid ${color}` }}
    >
      <div className="flex items-center" style={{ gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
        <span aria-hidden="true" className="flex-shrink-0"><Avatar name={loc.displayName} size="lg" /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[length:var(--ft-body-size)] font-semibold truncate" style={{ color: "var(--ink-0)", fontSize: "var(--ft-body-size)" }}>
            {loc.displayName}
          </div>
          <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)", fontFamily: "var(--font-mono)" }}>
            {loc.bib != null ? `#${String(loc.bib).padStart(3, "0")}` : "—"}
            {loc.category ? ` · ${loc.category}` : ""}
          </div>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{t("liveView.rankLabel")}</div>
          <div style={{ fontSize: "var(--fs-xl)", fontFamily: "var(--font-mono)", color, fontWeight: 600 }}>
            {loc.status === "FINISHED" ? "—" : loc.overallRank ?? "—"}
          </div>
        </div>
        <IconButton onClick={onUnfollow} variant="secondary" size="sm" icon={<X size={ICON_SIZE.sm} />}
          aria-label={t("action.unfollowAthlete")} title={t("action.unfollowAthlete")} />
      </div>

      <div style={{ marginBottom: "var(--space-3)" }}>
        <div className="flex justify-between" style={{ fontSize: "var(--ft-body-size)", marginBottom: "var(--space-1-5)" }}>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-2)" }}>
            {distKm?.toFixed(1) ?? "—"} km
          </span>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-3)" }}>
            {totalDistKm > 0 ? `${totalDistKm.toFixed(1)} km` : "—"}
          </span>
        </div>
        <div
          style={{
            height: 6,
            background: "var(--bg-3)",
            borderRadius: "var(--r-sm)",
            overflow: "hidden",
            position: "relative",
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: "100%",
              background: color,
              transition: "width .6s",
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              left: `${pct}%`,
              top: -3,
              transform: "translateX(-50%)",
              width: 12,
              height: 12,
              borderRadius: "50%",
              background: color,
              border: "2px solid var(--bg-1)",
            }}
          />
        </div>
        <div
          style={{
            fontSize: "var(--ft-body-size)",
            color: "var(--ink-3)",
            fontFamily: "var(--font-mono)",
            marginTop: 'var(--space-1)',
            textAlign: "right",
          }}
        >
          {distKm == null ? "—" : pct.toFixed(1)}%
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))",
          gap: 1,
          background: "var(--line-soft)",
          border: "1px solid var(--line-soft)",
          borderRadius: "var(--r-sm)",
          overflow: "hidden",
        }}
      >
        {[
          [t("liveView.speed"), loc.speed != null && loc.speed > 0 ? loc.speed.toFixed(1) : "—", "km/h"],
          [t("liveView.activityTime"), formatDuration(loc.durationSec), t("liveView.durationUnit")],
          [t("liveView.heartRate"), heartRate != null && heartRate > 0 ? String(heartRate) : "—", "bpm"],
          ...(power != null ? [[t("liveView.power"), String(power), "W"] as const] : []),
          [t("liveView.lastCheckpoint"), `${loc.lastCp ?? 0}`, ""],
          [t("liveView.statusLabel"), statusText, ""],
        ].map(([k, v, u]) => (
          <div key={k} style={{ padding: "10px 12px", background: "var(--bg-1)" }}>
            <Text as="div" variant="eyebrow" style={{ marginBottom: 'var(--space-1)' }}>
              <GlossaryText>{k}</GlossaryText>
            </Text>
            <div className="flex items-baseline" style={{ gap: "var(--space-1)" }}>
              <Text variant="dataMedium" style={{ fontSize: "var(--ft-body-size)" }}>
                {v}
              </Text>
              {u && (
                <Text variant="unit" style={{ fontSize: "var(--ft-body-size)" }}>
                  {u}
                </Text>
              )}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export default function EventLivePage() {
  const { t, i18n } = useTranslation("event");
  const { eventId } = useParams<{ eventId: string }>();
  const dialog = useDialog();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const embedded = useEmbeddedMode();
  const backTo = useEmbeddedBackTo();
  const [searchParams] = useSearchParams();
  const highlightBib = searchParams.get("bib") ? Number(searchParams.get("bib")) : null;

  const [eventContext, setEventContext] = useState<{ eventId: string; status: string } | null>(null);
  const [eventName, setEventName] = useState<string>("");
  const [eventStartTime, setEventStartTime] = useState<number | null>(null);
  const [totalDistanceKm, setTotalDistanceKm] = useState<number>(0);
  // 거리를 읽는 코스 문서의 선을 중계 보기에서 함께 쓴다.
  const [courseTrack, setCourseTrack] = useState<{ eventId: string; courseId: string; polyline: string; distanceM: number } | null>(null);
  const [observing, setObserving] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [savedSnapshot, setSnapshot] = useState<SnapshotData | null>(null);
  const snapshotRef = useRef<SnapshotData | null>(null);
  // 「갱신 지연」 문구를 눌러 다시 읽는 중이면 거듭 누름은 무시한다.
  const staleRefreshRef = useRef(false);
  const [searchBib, setSearchBib] = useState(highlightBib?.toString() || "");
  const [followError, setFollowError] = useState<string | null>(null);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [followBibs, setFollowBibs] = useState<number[]>(() => (eventId ? loadFollowedBibs(JSON.stringify([eventId, user ? ["user", user.uid] : ["anonymous"]])) : []));
  const [highlights, setHighlights] = useState<HighlightItem[]>([]);
  const [sosMuted, setSosMuted] = useState(() => (eventId ? loadSosMuted(eventId) : false));
  const [viewerCount, setViewerCount] = useState(0);
  const [viewerRecoveryError, setViewerRecoveryError] = useState<string | null>(null);

  const eventStatus = eventContext?.eventId === eventId ? eventContext?.status : null;
  const trackingEnded = eventStatus === "FINISHED" || eventStatus === "CANCELLED";
  const trackingScope = JSON.stringify([eventId, user ? ["user", user.uid] : ["anonymous"]]);
  const previousTrackingScope = useRef(trackingScope);
  const sameTrackingScope = previousTrackingScope.current === trackingScope;
  useEffect(() => {
    if (previousTrackingScope.current === trackingScope) return;
    previousTrackingScope.current = trackingScope;
    setSearchBib("");
    setFollowBibs(eventId ? loadFollowedBibs(trackingScope) : []);
  }, [trackingScope, eventId]);
  const worldAccess = useEventWorldAccess(observing && savedSnapshot !== null, eventId, user?.uid);
  const worldFrame = useWorldEvent(!trackingEnded && eventStatus ? eventId : undefined, user, selectedUid, undefined, !authLoading, worldAccess.production, undefined, worldAccess.onDenied);
  const guestWorldActive = !user && worldFrame !== null;
  const snapshot = savedSnapshot;
  const mapLocations = savedSnapshot?.locations ?? [];
  const worldPresenceEnabled = isLocalWorldEventEnabled();
  // 운영 월드 접속은 viewer_summary 에 세지 않으므로, 운영에서는 heartbeat 와 요약 구독을 계속 둔다.
  const hasWorldPresence = worldPresenceEnabled && worldFrame !== null;
  const [presenceFallbackEvent, setPresenceFallbackEvent] = useState<string | null>(null);
  const liveReadsEnabled = !!eventStatus && !trackingEnded;
  const liveEventRef = useRef<string | null>(null);
  liveEventRef.current = liveReadsEnabled ? eventId ?? null : null;

  const prevStatusRef = useRef<Map<string, string>>(new Map());
  const prevCpRef = useRef<Map<string, number>>(new Map());
  const sosMutedRef = useRef(sosMuted);

  useEffect(() => {
    if (!worldPresenceEnabled || !eventId || !liveReadsEnabled || hasWorldPresence) {
      setPresenceFallbackEvent(null);
      return;
    }
    const timer = window.setTimeout(() => setPresenceFallbackEvent(eventId), WORLD_PRESENCE_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [worldPresenceEnabled, eventId, liveReadsEnabled, hasWorldPresence]);

  useEffect(() => {
    if (!eventId || !liveReadsEnabled || hasWorldPresence ||
        worldPresenceEnabled && presenceFallbackEvent !== eventId) return;
    let active = true;
    const heartbeat = httpsCallable(functions, "heartbeatEventViewer");
    const sessionId = viewerSessionIdForEvent(eventId);
    const handleViewerError = (source: string, error: unknown, context?: Record<string, unknown>) => {
      if (!active) return prepareFirestoreSessionRecovery(error);
      const recovery = prepareFirestoreSessionRecovery(error);
      logClientError(source, error, {
        eventId,
        ...context,
        ...firestoreRecoveryLogContext(recovery),
      });
      if (recovery.action === "reload-ready") executeFirestoreSessionRecovery(recovery);
      if (recovery.kind && !shouldAbortForFirestoreRecovery(recovery)) {
        setViewerRecoveryError(t("liveView.recoveryGuidance"));
      }
      return recovery;
    };

    const heartbeatRunner = createViewerHeartbeatRunner({
      sendHeartbeat: () => active && liveEventRef.current === eventId ? heartbeat({ eventId, viewerSessionId: sessionId, active: true }) : Promise.resolve(),
      ensureAppCheckReady,
      isVisible: () => active && liveEventRef.current === eventId && !document.hidden,
      onError: (error, phase) => {
        handleViewerError("EventLivePage.viewerHeartbeat", error, { phase });
      },
    });

    // getDocs 폴링은 매번 임시 listen target을 열고 닫는다. Firestore 11.x의
    // 다중 탭 primary 전환과 겹치면 target이 중복 해제되어 AsyncQueue가 영구
    // 실패할 수 있으므로, 화면 수명 동안 하나의 target을 유지한다.
    // viewers 컬렉션을 구독하면 시청자마다 다른 시청자의 heartbeat 를 매번 읽어 읽기가 시청자 수의
    // 제곱으로 늘었다. 서버가 30초에 한 번 세어 쓰는 요약 문서 하나만 구독한다.
    const unsubscribeViewers = onSnapshot(
      doc(firestore, `events/${eventId}/viewer_summary/current`),
      (summary) => {
        if (active && liveEventRef.current === eventId) setViewerCount(activeViewerCountFromSummary(summary.exists() ? summary.data() : null));
      },
      (err) => {
        handleViewerError("EventLivePage.viewerPresence", err);
      },
    );

    const handleUnhandledRejection = (unhandled: PromiseRejectionEvent) => {
      if (!classifyFirestoreFatalError(unhandled.reason)) return;
      handleViewerError("EventLivePage.firestoreUnhandledRejection", unhandled.reason);
    };
    const handleWindowError = (event: ErrorEvent) => {
      const error = event.error ?? event.message;
      if (!classifyFirestoreFatalError(error)) return;
      handleViewerError("EventLivePage.firestoreWindowError", error);
    };
    const handleVisibilityChange = () => {
      if (!document.hidden) void heartbeatRunner.pulse();
    };

    window.addEventListener("unhandledrejection", handleUnhandledRejection);
    window.addEventListener("error", handleWindowError);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void heartbeatRunner.pulse();
    const timer = window.setInterval(() => void heartbeatRunner.pulse(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
      window.removeEventListener("error", handleWindowError);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unsubscribeViewers();
      void ensureAppCheckReady()
        .then(() => heartbeat({ eventId, viewerSessionId: sessionId, active: false }))
        .catch(error => logClientError("EventLivePage.viewerDeactivate", error, { eventId }));
    };
  }, [eventId, liveReadsEnabled, hasWorldPresence, worldPresenceEnabled, presenceFallbackEvent, t]);

  // URL bib 쿼리 → 팔로우 리스트에 자동 추가
  useEffect(() => {
    if (!eventId || !highlightBib) return;
    setFollowBibs((prev) => (prev.includes(highlightBib) ? prev : [...prev, highlightBib]));
  }, [eventId, highlightBib]);

  // 팔로우 저장
  useEffect(() => {
    if (!eventId || !sameTrackingScope) return;
    saveFollowedBibs(trackingScope, followBibs);
  }, [eventId, followBibs, sameTrackingScope, trackingScope]);

  // SOS 알림 음소거 저장 + 최신값 ref 동기화 (폴링 클로저용)
  useEffect(() => {
    sosMutedRef.current = sosMuted;
    if (!eventId) return;
    saveSosMuted(eventId, sosMuted);
  }, [eventId, sosMuted]);

  // 이벤트 메타 로드
  useEffect(() => {
    if (!eventId) return;
    let active = true;
    setEventContext(null);
    setSnapshot(null);
    setLoadError(null);
    setViewerRecoveryError(null);
    setLoading(true);
    (async () => {
      try {
        const snap = await getDoc(doc(firestore, "events", eventId));
        if (!active) return;
        if (snap.exists()) {
          const info = snap.data().info || {};
          setEventContext({ eventId, status: info.status || "UNKNOWN" });
          setEventName(info.name || t("title"));
          if (info.status === "FINISHED" || info.status === "CANCELLED") {
            setLoading(false);
            return;
          }
          const st = info.startTime;
          const startMs = typeof st === "number" ? st :
            st?._seconds ? st._seconds * 1000 :
            st?.seconds ? st.seconds * 1000 :
            typeof st?.toMillis === "function" ? st.toMillis() : null;
          setEventStartTime(startMs ?? null);

          // 첫 코스로 totalDistance
          const courseIds: string[] = Array.isArray(info.courseIds) ? info.courseIds : [];
          if (courseIds.length > 0 && courseIds[0]) {
            try {
              const cs = await getDoc(doc(firestore, "courses", courseIds[0]));
              if (active && cs.exists()) {
                const d = typeof cs.data().distance === "number" ? cs.data().distance : 0;
                setTotalDistanceKm(d / 1000);
                const polyline = cs.data().polyline;
                if (typeof polyline === "string" && polyline) setCourseTrack({ eventId, courseId: courseIds[0], polyline, distanceM: d });
              }
            } catch {
              // ignore
            }
          }
        } else {
          setLoadError(t("participantsView.eventNotFound"));
          setLoading(false);
        }
      } catch (err) {
        if (!active) return;
        logClientError("EventLivePage.loadEvent", err, { eventId });
        setLoadError(err instanceof Error ? err.message : t("liveView.snapshotLoadError"));
        setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [eventId, t]);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  const snapshotRequest = useRef(0);
  const liveSnapshotScope = useRef(trackingScope);
  liveSnapshotScope.current = trackingScope;
  // 팔로우 목록은 하이라이트를 고를 때만 쓴다. 조회 의존성에 넣으면 선수를 더하거나 뺄 때마다 스냅샷을 다시 읽는다.
  const followBibsRef = useRef(followBibs);
  followBibsRef.current = followBibs;
  const fetchSnapshot = useCallback(async () => {
    if (!eventId || !liveReadsEnabled) return;
    const ticket = ++snapshotRequest.current;
    const current = () => liveEventRef.current === eventId && liveSnapshotScope.current === trackingScope
      && ticket === snapshotRequest.current;
    try {
      const latest = await getDoc(doc(firestore, "events", eventId, "snapshots", "public_latest"));
      if (!current()) return;
      if (!latest.exists()) {
        setSnapshot(null);
        setLoadError(null);
        return;
      }
      const data = normalizeSnapshotData(latest.data() as Partial<SnapshotData>);
      setSnapshot(data);
      setLoadError(null);

      const newHighlights: HighlightItem[] = [];
      const tsNow = data.timestamp || Date.now();
      const follows = followBibsRef.current;
      const followSet = new Set(follows);
      const colorFor = (bib: number | null): string => {
        if (bib == null) return "var(--ink-3)";
        const idx = follows.indexOf(bib);
        return idx >= 0 ? FOLLOW_COLORS[idx % FOLLOW_COLORS.length] ?? "var(--lime)" : "var(--ink-3)";
      };
      for (const loc of data.locations ?? []) {
        const prev = prevStatusRef.current.get(loc.uid);
        // 기준 상태는 모든 선수를 남긴다. 팔로우 직후의 첫 변화를 놓치지 않기 위해서다.
        prevStatusRef.current.set(loc.uid, loc.status);
        if (loc.bib == null || !followSet.has(loc.bib)) continue;
        if (prev && prev !== loc.status) {
          if (loc.status === "FINISHED") {
            newHighlights.push({
              key: `${loc.uid}-fin-${tsNow}`,
              ts: tsNow,
              bib: loc.bib,
              name: loc.displayName,
              color: colorFor(loc.bib),
              message: t("liveView.highlight.resultPending", { name: loc.displayName }),
            });
          } else if (loc.status === "DNF") {
            newHighlights.push({
              key: `${loc.uid}-dnf-${tsNow}`,
              ts: tsNow,
              bib: loc.bib,
              name: loc.displayName,
              color: colorFor(loc.bib),
              message: `${loc.displayName} DNF`,
              sub: loc.lastCp ? t("liveView.highlight.abandonedAfterCp", { cp: loc.lastCp }) : undefined,
            });
          } else if (shouldEmitSosHighlight(prev, loc.status, sosMutedRef.current)) {
            newHighlights.push({
              key: `${loc.uid}-sos-${tsNow}`,
              ts: tsNow,
              bib: loc.bib,
              name: loc.displayName,
              color: "var(--rose)",
              message: t("liveView.highlight.sos", { name: loc.displayName }),
              sub: loc.lastCp ? t("liveView.highlight.sosSub", { cp: loc.lastCp }) : undefined,
            });
          }
        }
      }
      for (const cp of data.checkpoints ?? []) {
        const prev = prevCpRef.current.get(cp.cpId) ?? 0;
        if (cp.passedCount > prev && prev > 0) {
          newHighlights.push({
            key: `cp-${cp.cpId}-${tsNow}`,
            ts: tsNow,
            bib: null,
            name: cp.name,
            color: "var(--aqua)",
            message: t("liveView.highlight.cpPassed", { name: cp.name, count: cp.passedCount - prev }),
            sub: t("liveView.highlight.cpTotal", { count: cp.passedCount }),
          });
        }
        prevCpRef.current.set(cp.cpId, cp.passedCount);
      }
      if (newHighlights.length > 0) {
        setHighlights((prev) => [...newHighlights, ...prev].slice(0, 20));
      }
    } catch (err) {
      logClientError("EventLivePage.fetchSnapshot", err, { eventId });
      if (!current()) return;
      const code = (err as { code?: string })?.code;
      if (code === "permission-denied" || code === "unauthenticated") {
        setSnapshot(null); snapshotRef.current = null; setHighlights([]);
        setLoadError(err instanceof Error ? err.message : t("liveView.snapshotLoadError"));
      } else if (!snapshotRef.current) setLoadError(err instanceof Error ? err.message : t("liveView.snapshotLoadError"));
    } finally {
      if (current()) setLoading(false);
    }
  }, [eventId, liveReadsEnabled, guestWorldActive, trackingScope, t]);

  useEffect(() => {
    if (!liveReadsEnabled) return;
    void fetchSnapshot();
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchSnapshot();
    }, 60000);
    return () => clearInterval(interval);
  }, [fetchSnapshot, liveReadsEnabled]);

  useEffect(() => {
    if (!liveReadsEnabled) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const schedule = () => {
      if (timer) clearInterval(timer);
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), typeof document !== "undefined" && document.hidden ? 15000 : 1000);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [liveReadsEnabled]);

  const elapsedLabel = useMemo(() => {
    if (!eventStartTime) return "";
    const diff = Math.max(0, now - eventStartTime);
    const h = Math.floor(diff / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }, [eventStartTime, now]);

  const followedParticipants = useMemo(() => {
    if (!snapshot) return [] as SnapshotLocation[];
    return snapshot.locations.filter((l) => l.bib != null && followBibs.includes(l.bib));
  }, [snapshot, followBibs]);

  const sensors = useWorldSensors(worldFrame, followedParticipants, true);

  const colorByBib = useCallback(
    (bib: number | null): string => {
      if (bib == null) return "var(--ink-3)";
      const idx = followBibs.indexOf(bib);
      return idx >= 0 ? FOLLOW_COLORS[idx % FOLLOW_COLORS.length] ?? "var(--lime)" : "var(--ink-3)";
    },
    [followBibs]
  );

  const observerCourse = useMemo(() => courseTrack && courseTrack.eventId === eventId
    ? toObserverCourse(courseTrack.courseId, eventName, courseTrack.polyline, courseTrack.distanceM) : null, [courseTrack, eventId, eventName]);
  const observerCourseLine = useMemo(() => observerCourse
    ? [observerCourse.points.map(point => [point.lat, point.lon] as [number, number])] : undefined, [observerCourse]);
  const searchedParticipant = snapshot?.locations.find((l) => l.bib != null && String(l.bib) === searchBib.trim());

  useEffect(() => {
    setSelectedUid(searchedParticipant?.uid ?? null);
  }, [searchedParticipant?.uid]);

  const addFollow = () => {
    const n = Number(searchBib.trim());
    if (!Number.isFinite(n)) return;
    if (!snapshot?.locations.some((l) => l.bib === n)) {
      setFollowError(t("liveView.bibNotFound", { bib: searchBib.trim() }));
      return;
    }
    if (!followBibs.includes(n)) setFollowBibs([...followBibs, n]);
    setFollowError(null);
    setSearchBib("");
  };

  const removeFollow = (bib: number) => {
    setFollowBibs(followBibs.filter((b) => b !== bib));
  };

  const handleShare = async () => {
    const url = window.location.href;
    const payload = buildOriderSharePayload({ title: eventName, body: eventName, url, language: i18n.language });
    const result = await shareOrCopy(payload);
    if (result === "copied") await dialog.alert(t("liveView.linkCopied"), { variant: "success" });
    else if (result === "failed") {
      logClientError("EventLivePage.share", new Error("Share unavailable or failed"), { eventId });
      await dialog.alert(t("liveView.shareFailed"), { variant: "danger" });
    }
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto py-8">
        <LoadingSkeleton kind="chart" />
      </div>
    );
  }

  if (viewerRecoveryError || loadError) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <ErrorState
          title={t("liveView.errorTitle")}
          description={viewerRecoveryError ?? loadError ?? t("liveView.snapshotLoadError")}
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }

  if (trackingEnded) {
    return (
      <div className="event-controls-surface explore-editor-surface max-w-xl mx-auto py-16">
        <EmptyState
          icon={<Flag size={ICON_SIZE.xl} style={{ marginInline: "auto" }} />}
          title={eventName || t(eventStatus === "FINISHED" ? "status.finished" : "status.cancelled")}
          description={t("dashboard.trackingEnded")}
          actions={[
            { label: t("participantsView.eventDetailLink"), variant: "secondary", href: `/event/${eventId}` },
            ...(eventStatus === "FINISHED" ? [{ label: t("resultsTitle"), variant: "primary" as const, href: `/event/${eventId}/results` }] : []),
          ]}
        />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <EmptyState
          icon={<TrafficCone size={ICON_SIZE.xl} style={{ marginInline: "auto" }} />}
          title={eventName ? `${eventName}` : t("label.spectatorView")}
          description={t("liveView.notStartedDesc")}
        />
      </div>
    );
  }

  const snapshotAgeMs = snapshot ? Math.max(0, now - snapshot.timestamp) : null;
  const snapshotAgeMinutes = snapshotAgeMs == null ? 0 : Math.floor(snapshotAgeMs / 60000);
  const isSnapshotStale = snapshotAgeMs != null && snapshotAgeMs > 60000;

  return (
    <GlossaryProvider scopeKey="event-editor">
    <div data-testid="D4-2" className="event-controls-surface explore-editor-surface">
      <style>{`@keyframes orp { 0%, 50% { opacity: 1 } 51%, 100% { opacity: 0 } }`}</style>

      {/* Header — full-width, 시안 스타일 */}
      <div
        className="flex items-center flex-wrap"
        style={{
          borderBottom: "1px solid var(--line-soft)",
          padding: "14px 24px",
          gap: 'var(--space-4)',
          background: "linear-gradient(to right, color-mix(in oklch, var(--lime) 4%, var(--bg-0)), var(--bg-0))",
        }}
      >
        <Link
          to={`/event/${eventId}`}
          replace={embedded || undefined}
          onClick={event => { if (backTo(`/event/${eventId}`)) event.preventDefault(); }}
          style={{
            color: "var(--ink-3)",
            fontSize: "var(--ft-body-size)",
            display: "inline-flex",
            alignItems: "center",
            gap: 'var(--space-1)',
          }}
        >
          ← {t("title")}
        </Link>
        <div style={{ width: 1, height: 16, background: "var(--line-soft)" }} aria-hidden="true" />
        <div className="min-w-0">
          <div className="flex items-center" style={{ gap: 'var(--space-2)', marginBottom: "var(--space-0-5)" }}>
            <span
              aria-hidden="true"
              style={{
                width: 7,
                height: 7,
                background: "var(--lime)",
                borderRadius: "50%",
                animation: "orp 1s infinite",
                display: "inline-block",
              }}
            />
            <span
              style={{
                fontSize: "var(--ft-body-size)",
                color: "var(--lime)",
                fontWeight: 500,
              }}
            >
              LIVE · {t("label.spectatorView")}
            </span>
            {snapshot && (
              <span
                style={{
                  marginLeft: "var(--space-2)",
                  fontSize: "var(--ft-body-size)",
                  color: isSnapshotStale ? "var(--amber)" : "var(--ink-3)",
                }}
              >
                {snapshotAgeMinutes <= 0
                  ? t("liveView.updatedJustNow")
                  : t("liveView.updatedMinutesAgo", { count: snapshotAgeMinutes })}
              </span>
            )}
          </div>
          <div className="truncate" style={{ fontSize: "var(--ft-body-size)", fontWeight: 600, color: "var(--ink-0)" }}>
            {eventName}
          </div>
        </div>
        <div className="flex items-center" style={{ gap: 'var(--space-3)', marginLeft: "auto" }}>
          <div aria-live="polite" style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}><Eye size={ICON_SIZE.sm} aria-hidden="true" /> {t("viewer.count", { count: viewerCount })}</div>
          {elapsedLabel && (
            <div style={{ textAlign: "right", fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>
              <div>{t("label.elapsed")}</div>
              <div
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--ft-body-size)",
                  color: "var(--ink-0)",
                  fontWeight: 500,
                }}
              >
                {elapsedLabel}
              </div>
            </div>
          )}
          {/* 공유·호스트 뷰는 작은 아이콘으로 — 큰 글자 버튼을 두지 않는다. */}
          <div data-testid="event-live-header-actions" className="flex items-center" style={{ gap: "var(--space-1)" }}>
            <IconButton variant="ghost" size="sm" aria-label={t("button.share")} title={t("button.share")}
              icon={<Link2 size={ICON_SIZE.sm} />} onClick={handleShare} />
            <IconButton variant="ghost" size="sm" aria-label={t("label.hostView")} title={t("label.hostView")}
              icon={<LayoutDashboard size={ICON_SIZE.sm} />} onClick={() => navigate(`/event/${eventId}/host`)} />
          </div>
        </div>
      </div>
      {isSnapshotStale && (
        <div
          className="site-shell"
          style={{
            marginTop: "var(--space-2)",
            padding: "0 24px",
          }}
        >
          <div
            style={{
              padding: "8px 12px",
              borderRadius: "var(--r-sm)",
              background: "color-mix(in oklch, var(--amber) 10%, var(--bg-2))",
              color: "var(--ink-1)",
              fontSize: "var(--ft-body-size)",
            }}
          >
            <Resolvable resolve={{ onClick: () => {
              if (staleRefreshRef.current) return;
              staleRefreshRef.current = true;
              void fetchSnapshot().finally(() => { staleRefreshRef.current = false; });
            } }}>{t("liveView.staleWarning")}</Resolvable>
          </div>
        </div>
      )}

      <div className="site-shell" style={{ padding: "22px 24px 40px" }}>
        {/* 팔로우 헤더 */}
        <div className="flex items-end justify-between flex-wrap" style={{ gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
          <div>
            <Text as="div" variant="eyebrow" style={{ marginBottom: "var(--space-1-5)" }}>
              {t("liveView.followingCount", { count: followedParticipants.length })}
            </Text>
            <h2 style={{ fontSize: "var(--fs-xl)", letterSpacing: "-0.02em", margin: 0, color: "var(--ink-0)" }}>
              {t("label.followedAthletes")}
            </h2>
          </div>
          <div className="flex items-center" style={{ gap: 'var(--space-2)' }}>
            <Input
              type="text"
              placeholder={t("liveView.bibPlaceholder")}
              value={searchBib}
              onChange={(e) => {
                setSearchBib(e.target.value);
                setFollowError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") addFollow();
              }}
              aria-label={t("liveView.bibSearchLabel")}
              style={{
                padding: "7px 12px",
                fontSize: "var(--ft-body-size)",
                background: "var(--bg-2)",
                border: "1px solid var(--line-soft)",
                borderRadius: "var(--r-sm)",
                color: "var(--ink-0)",
                width: 140,
              }}
            />
            <Button
              type="button"
              onClick={addFollow}
              disabled={!searchBib.trim()} variant="primary" size="sm" className="disabled:opacity-50"
            >
              + {t("action.addAthlete")}
            </Button>
          </div>
        </div>
        {followError && (
          <div style={{ marginTop: "calc(-1 * var(--space-3))", marginBottom: "var(--space-4)", fontSize: "var(--ft-body-size)", color: "var(--rose)", textAlign: "right" }}>
            {followError}
          </div>
        )}

        {/* 검색 결과 (미팔로우 선수일 때만 카드 표시) */}
        {searchedParticipant && searchedParticipant.bib != null && !followBibs.includes(searchedParticipant.bib) && (
          <Card padding="none" className="flex items-center justify-between"
            style={{
              padding: "var(--space-3)",
              marginBottom: 'var(--space-4)',
              gap: 'var(--space-3)',
              borderColor: "color-mix(in oklch, var(--aqua) 30%, transparent)",
            }}
          >
            <div className="min-w-0">
              <div className="text-[length:var(--ft-body-size)] font-semibold" style={{ color: "var(--ink-0)" }}>
                #{String(searchedParticipant.bib).padStart(3, "0")} {searchedParticipant.displayName}
                {searchedParticipant.category && (
                  <span className="font-normal" style={{ color: "var(--ink-3)", marginLeft: "var(--space-1-5)", fontSize: "var(--ft-body-size)" }}>
                    ({searchedParticipant.category})
                  </span>
                )}
              </div>
              <div className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-2)", marginTop: "var(--space-0-5)", fontFamily: "var(--font-mono)" }}>
                {searchedParticipant.status !== "FINISHED" && searchedParticipant.overallRank != null ? `${t("liveView.highlight.overallRank", { rank: searchedParticipant.overallRank })} · ` : ""}
                {t("liveView.lastCheckpoint")} {searchedParticipant.lastCp ?? 0} · {searchedParticipant.distance == null ? "—" : (searchedParticipant.distance / 1000).toFixed(1)}km · {searchedParticipant.speed?.toFixed(1) ?? "—"}km/h
              </div>
            </div>
            <Button type="button" onClick={addFollow} variant="primary" size="sm">
              {t("action.followAthlete")}
            </Button>
          </Card>
        )}

        {/* RiderCard 그리드 */}
        {followedParticipants.length === 0 ? (
          <Card padding="none"
            style={{ padding: 'var(--space-7)', textAlign: "center", marginBottom: "var(--space-7)", color: "var(--ink-3)" }}
          >
            <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-2)", marginBottom: "var(--space-1-5)" }}>{t("liveView.noFollowing")}</div>
            <div style={{ fontSize: "var(--ft-body-size)" }}>{t("liveView.noFollowingHint")}</div>
          </Card>
        ) : (
          <div
            className="event-live-grid"
            style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "var(--space-3)", marginBottom: "var(--space-7)" }}
          >
            {followedParticipants.map((loc) => (
              <RiderCard
                key={loc.uid}
                loc={loc}
                totalDistKm={totalDistanceKm}
                color={colorByBib(loc.bib)}
                // 월드를 받는 동안에는 지난 스냅샷 값을 남기지 않는다.
                heartRate={worldFrame ? sensors.get(observerId(loc, true))?.hr : loc.hr}
                power={sensors.get(observerId(loc, true))?.power}
                onUnfollow={() => loc.bib != null && removeFollow(loc.bib)}
              />
            ))}
          </div>
        )}

        {/* 코스 위치 카드 */}
        <Card padding="none" style={{ padding: 0, marginBottom: 'var(--space-4)', overflow: "hidden" }}>
          <div
            className="flex items-center justify-between flex-wrap"
            style={{ padding: "14px 20px", borderBottom: "1px solid var(--line-soft)", gap: 'var(--space-3)' }}
          >
            <div>
              <div style={{ fontSize: "var(--ft-body-size)", fontWeight: 500, color: "var(--ink-0)", marginBottom: "var(--space-0-5)" }}>
                {t("label.courseLocation")}
              </div>
              <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>
                {followedParticipants.length > 0 ? t("liveView.followingLiveLocation") : t("liveView.allLiveLocation")}
              </div>
            </div>
            <ObserverSwitch on={observing} onChange={setObserving} />
            {followedParticipants.length > 0 && (
              <div className="flex flex-wrap" style={{ gap: 'var(--space-3)', fontSize: "var(--ft-body-size)" }}>
                {followedParticipants.map((p) => (
                  <span key={p.uid} className="inline-flex items-center" style={{ gap: "var(--space-1)" }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: colorByBib(p.bib),
                        display: "inline-block",
                      }}
                    />
                    <span style={{ color: "var(--ink-2)" }}>{p.displayName}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
          {observing ? (
            <EventObserverMap
              byBib
              locations={followedParticipants.length > 0 ? followedParticipants : mapLocations}
              takenAtMs={snapshot.timestamp}
              worldFrame={worldFrame}
              selectedUid={selectedUid}
              onSelectParticipant={setSelectedUid}
              course={observerCourse}
              courseLatlngs={observerCourseLine}
              live={eventStatus === "LIVE"}
              onLogError={(source, error, context) => logClientError(source, error, context)}
            />
          ) : (
            <div style={{ height: 340 }}>
              <EventMap
                locations={followedParticipants.length > 0 ? followedParticipants : mapLocations}
                selectedUid={selectedUid}
                onSelectParticipant={setSelectedUid}
                onLogError={(source, error, context) => logClientError(source, error, context)}
              />
            </div>
          )}
        </Card>

        {/* 최근 하이라이트 */}
        <Card padding="none" style={{ padding: 'var(--space-5)' }}>
          <div className="flex items-start justify-between" style={{ marginBottom: 'var(--space-3)', gap: 'var(--space-3)' }}>
            <div>
              <div className="text-[length:var(--ft-body-size)] font-semibold" style={{ color: "var(--ink-0)" }}>{t("label.recentHighlights")}</div>
              <div className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-0-5)" }}>
                {t("liveView.highlightsDesc")}
              </div>
            </div>
            <Switch
              checked={sosMuted}
              onChange={(e) => setSosMuted(e.target.checked)}
              label={t("liveView.sosMuteToggle")}
            />
          </div>
          {highlights.length === 0 ? (
            <p className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-3)" }}>{t("liveView.noHighlights")}</p>
          ) : (
            <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {highlights.map((h, i) => {
                return (
                  <li
                    key={h.key}
                    className="flex"
                    style={{
                      gap: 'var(--space-3)',
                      padding: "12px 0",
                      borderTop: i === 0 ? "none" : "1px solid var(--line-soft)",
                    }}
                  >
                    <span aria-hidden="true" className="inline-flex self-start rounded-full flex-shrink-0" style={{ borderLeft: `3px solid ${h.color}` }}><Avatar name={h.name} size="md" /></span>
                    <div className="flex-1 min-w-0">
                      <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-0)", marginBottom: "var(--space-0-5)" }}>
                        {h.message}
                      </div>
                      {h.sub && <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{h.sub}</div>}
                    </div>
                    <div
                      style={{
                        fontSize: "var(--ft-body-size)",
                        color: "var(--ink-3)",
                        fontFamily: "var(--font-mono)",
                        flexShrink: 0,
                      }}
                    >
                      {formatHHMM(h.ts)}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {!authLoading && !user && <Card padding="none" style={{ padding: "var(--space-5)", marginTop: "var(--space-4)", borderColor: "color-mix(in oklch, var(--aqua) 30%, var(--line-soft))" }}>
        <Text as="div" variant="eyebrow">{t("liveView.guestCta.eyebrow")}</Text>
        <div className="text-[length:var(--ft-body-size)] font-semibold" style={{ color: "var(--ink-0)", margin: "var(--space-1) 0 var(--space-2)" }}>{t("liveView.guestCta.title")}</div>
        <p style={{ color: "var(--ink-3)", fontSize: "var(--ft-body-size)", marginBottom: "var(--space-3)" }}>{t("liveView.guestCta.description")}</p>
        <AppInstallLinks compact appStoreLabel={t("resultsView.nextAction.ios")} playStoreLabel={t("resultsView.nextAction.android")} />
      </Card>}

      <style>{`
        @media (max-width: 900px) {
          .event-live-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </div>
    </GlossaryProvider>
  );
}
