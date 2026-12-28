import { useEmbeddedBackTo, useEmbeddedMode } from "../../embedded/EmbeddedNavigationContext";
import { isProductionWorldEventEnabled, useWorldEvent, type WorldViewport } from "../../features/ride-world/useWorldEvent";
import "../EventControls.css";
import GlossaryProvider from "../../components/common/GlossaryProvider";
import GlossaryText from "../../components/common/GlossaryText";
import { Circle, CircleAlert, Coffee, Eye, Flag, MapPin, Mountain, Timer, Megaphone, Radio, Square, Telescope, Users, X } from "lucide-react";
import "../ExploreReview.css";
import { eventPermissions } from "../../features/event/eventHost";
import { useEffect, useMemo, useRef, useState, type ReactNode, useCallback } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useLocalizedNavigate as useNavigate } from "../../hooks/useLocalizedNavigate";
import { doc, getDoc, getDocs, collection, onSnapshot } from "firebase/firestore";
import { LOCAL_OPERATOR_SNAPSHOT_ENDPOINT, PRODUCTION_OPERATOR_SNAPSHOT_ENDPOINT, subscribeOperatorSnapshot } from "./operatorSnapshotStream";
import { getRuntimeConfig } from "../../services/runtimeConfig";
import { loadPrivateSnapshotWithRetry } from "./privateSnapshotPages";
import { httpsCallable } from "firebase/functions";
import { onAuthStateChanged } from "firebase/auth";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { isEmulatorRuntime } from "../../services/runtimeConfig";
import { logClientError } from "../../services/errorLogger";
import { useAuth } from "../../contexts/AuthContext";
import { useDialog } from "../../contexts/DialogContext";
import RouteMap, { supportsWebGL, type WaypointMarker } from "../../components/RouteMap";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { getMapboxToken } from "../../utils/mapbox";
import EventMap from "../../components/event/EventMap";
import { decodePolyline } from "../../utils/polyline";
import ParticipantTable from "../../components/event/ParticipantTable";
import { localeTag } from "../../utils/localeDate";
import { loadActiveViewerCount } from "../../features/event/viewerPresence";

type CourseWaypoint = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  lane: "KOM" | "AID" | "CUT" | "SEG";
};

const LANE_ICONS: Record<CourseWaypoint["lane"], ReactNode> = {
  KOM: <Mountain size={ICON_SIZE.sm} aria-hidden="true" />,
  AID: <Coffee size={ICON_SIZE.sm} aria-hidden="true" />,
  CUT: <Timer size={ICON_SIZE.sm} aria-hidden="true" />,
  SEG: <Flag size={ICON_SIZE.sm} aria-hidden="true" />,
};

function classifyWaypointLane(type: string, name: string): CourseWaypoint["lane"] {
  const t = type.toUpperCase();
  if (t === "FOOD" || name.includes("보급")) return "AID";
  if (name.includes("정상") || name.includes("KOM") || t === "KOM") return "KOM";
  if (name.includes("컷") || name.includes("CUT") || t === "CUT") return "CUT";
  return "SEG";
}

function parseGpxString(xml: string, idPrefix: string): { latlngs: Array<[number, number]>; waypoints: CourseWaypoint[] } {
  try {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    const latlngs: Array<[number, number]> = [];
    doc.querySelectorAll("trkpt").forEach((pt) => {
      const lat = parseFloat(pt.getAttribute("lat") || "");
      const lng = parseFloat(pt.getAttribute("lon") || "");
      if (Number.isFinite(lat) && Number.isFinite(lng)) latlngs.push([lat, lng]);
    });
    const waypoints: CourseWaypoint[] = [];
    doc.querySelectorAll("wpt").forEach((wpt, i) => {
      const lat = parseFloat(wpt.getAttribute("lat") || "");
      const lng = parseFloat(wpt.getAttribute("lon") || "");
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const name = wpt.querySelector("name")?.textContent?.trim() || "";
      const type = wpt.querySelector("type")?.textContent?.trim() || "GENERIC";
      waypoints.push({
        id: `${idPrefix}-wp-${i}`,
        name: name || `WP${i + 1}`,
        lat,
        lng,
        lane: classifyWaypointLane(type, name),
      });
    });
    return { latlngs, waypoints };
  } catch (err) {
    logClientError("EventDashboard.parseGpxString", err, { idPrefix });
    return { latlngs: [], waypoints: [] };
  }
}

import { EmptyState, ErrorState, LoadingSkeleton, PermissionGate, Resolvable } from "../../components/redesign";
import { Button, Chip, IconButton, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import EventObserverMap from "../../features/event/observer/EventObserverMap";
import ObserverSwitch from "../../features/event/observer/ObserverSwitch";
import { useEventWorldAccess } from "../../features/event/observer/useEventWorldAccess";
import { toObserverCourse } from "../../features/event/observer/eventObserver";

interface EventInfo {
  name: string;
  status: string;
  creatorId: string;
  type: string;
}

interface SnapshotLocation {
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
}

interface SnapshotData {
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
  storage?: "pages";
  pageIds?: string[];
  locationCount?: number;
}

interface AlertItem {
  key: string;
  ts: number;
  emoji: ReactNode;
  color: string;
  message: string;
  sub?: string;
}

function statusChipColor(status: string): string {
  switch (status) {
    case "LIVE": return "var(--lime)";
    case "OPEN": return "var(--aqua)";
    case "FINISHED": return "var(--ink-3)";
    case "CANCELLED": return "var(--rose)";
    default: return "var(--ink-3)";
  }
}

function formatHHMM(ts: number | null | undefined): string {
  if (!ts) return "--:--";
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export default function EventDashboardPage() {
  const services = useFirebaseServices();
  const { auth, firestore: db, functions, getAppCheckToken } = services;
  const { t } = useTranslation("event");
  const { eventId } = useParams<{ eventId: string }>();
  const { user, loading: authLoading, signIn } = useAuth();
  const navigate = useNavigate();
  const dialog = useDialog();
  const [info, setInfo] = useState<{ name: string; status: string; creatorId: string; hostIds: string[] } | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [operationError, setOperationError] = useState<"startEvent" | "finishEvent" | "sendEventAlert" | null>(null);
  const operationGeneration = useRef(0);
  const operationMounted = useRef(false);
  const pendingOperation = useRef<object | null>(null);
  useEffect(() => {
    operationMounted.current = true;
    let observedUser = auth.currentUser;
    const unsubscribe = onAuthStateChanged(auth, next => {
      if (next !== observedUser) {
        observedUser = next; operationGeneration.current++; pendingOperation.current = null;
        setBusy(false); setOperationError(null);
      }
    });
    return () => { operationMounted.current = false; operationGeneration.current++; pendingOperation.current = null; unsubscribe(); };
  }, []);
  const identity = `${eventId}:${user?.uid}`;
  const context = useRef(identity); context.current = identity;
  const [loadedIdentity, setLoadedIdentity] = useState("");
  useEffect(() => {
    setInfo(null); setRole(null); setRoleLoaded(false); setError(null); setLoadedIdentity("");
    if (!eventId || !user || authLoading) return;
    let cancelled = false;
    const unsubscribe = onSnapshot(doc(db, `events/${eventId}`), snap => {
      if (cancelled) return;
      if (!snap.exists()) { setError(t("empty.noResults")); return; }
      const source = snap.data().info ?? {};
      setInfo({ name: source.name ?? "", status: source.status ?? "UNKNOWN", creatorId: source.creatorId ?? "", hostIds: Array.isArray(source.hostIds) ? source.hostIds : [] });
      setLoadedIdentity(identity);
    }, failure => { if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure)); });
    void getDoc(doc(db, `events/${eventId}/participants/${user.uid}`)).then(snap => {
      if (cancelled) return;
      setRole(snap?.exists() ? snap.data()?.role ?? null : null); setRoleLoaded(true);
    }).catch(() => { if (!cancelled) { setRole(null); setRoleLoaded(true); } });
    return () => { cancelled = true; unsubscribe(); };
  }, [eventId, user?.uid, authLoading, identity, t]);
  const permissions = eventPermissions(user?.uid, info, role);
  async function operate(action: "startEvent" | "finishEvent" | "sendEventAlert") {
    if (!user || !eventId || busy || pendingOperation.current || auth.currentUser?.uid !== user.uid || context.current !== identity) return;
    if (action === "sendEventAlert" ? !permissions.canAnnounce : !permissions.canStartFinish) return;
    if (action === "startEvent" ? info?.status !== "OPEN" : action === "finishEvent" && info?.status !== "LIVE") return;
    const operation = { generation: operationGeneration.current, sdkUser: auth.currentUser };
    pendingOperation.current = operation;
    const currentOperation = () => operationMounted.current && pendingOperation.current === operation
      && operationGeneration.current === operation.generation && context.current === identity
      && auth.currentUser === operation.sdkUser && auth.currentUser?.uid === user.uid;
    setBusy(true); setOperationError(null);
    try {
      const message = action === "sendEventAlert" ? await dialog.prompt(t("dashboard.prompt.sendAlert"), { multiline: true }) : null;
      if (action === "sendEventAlert" && !message?.trim()) return;
      if (action !== "sendEventAlert" && !await dialog.confirm(t(action === "finishEvent" ? "dashboard.confirm.finish" : "confirm.startEvent"), { destructive: action === "finishEvent" })) return;
      if (!currentOperation()) return;
      const token = await getAppCheckToken();
      if (!token && !isEmulatorRuntime()) throw new Error("app-check/empty-token");
      if (!currentOperation()) return;
      await httpsCallable(functions, action)({ eventId, ...(message ? { message: message.trim(), severity: "info" } : {}) });
    } catch (failure) {
      if (currentOperation()) { logClientError("EventDashboard.operatorAction", failure, {}); setOperationError(action); }
    } finally {
      if (pendingOperation.current === operation) { pendingOperation.current = null; if (operationMounted.current) setBusy(false); }
    }
  }
  if (authLoading) return <LoadingSkeleton kind="chart" />;
  if (!user) return <PermissionGate title={t("participantsView.loginRequired")} actionLabel={t("common:button.loginGoogle")} onAction={() => { void signIn(); }} />;
  if (error) return <ErrorState title={t("dashboard.errorTitle")} description={error} onRetry={() => window.location.reload()} />;
  if (!info || loadedIdentity !== identity || !roleLoaded) return <LoadingSkeleton kind="chart" />;
  if (!permissions.canEnter) return <PermissionGate title={t("host.permissionDenied")} resolve={{ to: `/event/${eventId}` }} />;
  const operationFeedback = operationError && <div role="alert" className="site-shell py-3">
    <Text as="p" variant="body">{t("dashboard.errorTitle")}</Text>
    <Button size="sm" disabled={busy} onClick={() => void operate(operationError)}>{t("common:button.retry")}</Button>
  </div>;
  if (permissions.canReadData) return <>{operationFeedback}<PrivateEventDashboard key={identity} permissions={permissions} onStart={() => void operate("startEvent")} operatorBusy={busy} /></>;
  return <div className="event-controls-surface explore-editor-surface site-shell py-6" data-testid="O1-role-only">
    {/* 참가자 화면은 제목 옆 작은 아이콘으로 — 시작·종료·전체 공지만 실제 버튼으로 남긴다. */}
    <div className="flex items-center" style={{ gap: "var(--space-1)" }}>
      <Text as="h1" variant="pageTitle">{info.name}</Text>
      <IconButton data-testid="O1-0" variant="ghost" size="sm" aria-label={t("action.participantView")} title={t("action.participantView")}
        icon={<Eye size={ICON_SIZE.sm} />} onClick={() => navigate(`/event/${eventId}`)} />
    </div>
    <Chip>{info.status}</Chip>
    {permissions.canStartFinish && info.status === "OPEN" && <Button disabled={busy} onClick={() => void operate("startEvent")}>{t("button.start")}</Button>}
    {permissions.canStartFinish && info.status === "LIVE" && <Button disabled={busy} onClick={() => void operate("finishEvent")}>{t("button.finish")}</Button>}
    {permissions.canAnnounce && <Button disabled={busy} onClick={() => void operate("sendEventAlert")}>{t("action.sendNotice")}</Button>}
    {operationFeedback}
    <PermissionGate title={t("host.dataPermissionDenied")} />
  </div>;
}

/** 운영자 대시보드 월드 스냅샷 모드. 꺼져 있으면 null(기존 Firestore 전용 화면). */
function operatorWorldMode(): "production" | "local" | null {
  if (isProductionWorldEventEnabled() && getRuntimeConfig().operatorWorldSnapshotsEnabled === true) return "production";
  const local = import.meta.env.DEV && import.meta.env.VITE_ORIDER_OPERATOR_SNAPSHOTS === "1" &&
    isEmulatorRuntime() && getRuntimeConfig().firebaseProjectId?.startsWith("demo-");
  return local ? "local" : null;
}

function PrivateEventDashboard({ permissions, onStart, operatorBusy }: { permissions: ReturnType<typeof eventPermissions>; onStart: () => void; operatorBusy: boolean }) {
  const services = useFirebaseServices();
  const { auth, firestore: db, functions, getAppCheckToken } = services;
  const { t } = useTranslation("event");
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const embedded = useEmbeddedMode();
  const backTo = useEmbeddedBackTo();
  const { user, loading: authLoading, signIn } = useAuth();
  const dialog = useDialog();

  const STATUS_LABELS: Record<string, string> = {
    DRAFT: t("status.draft"),
    OPEN: t("status.open"),
    LIVE: t("status.live"),
    FINISHED: t("status.finished"),
    CANCELLED: t("status.cancelled"),
  };

  const STATUS_META: Record<
    "RIDING" | "FINISHED" | "DNF" | "SOS" | "OFFCOURSE",
    { label: string; color: string; emoji: ReactNode }
  > = {
    RIDING: { label: t("dashboard.status.riding"), color: "var(--lime)", emoji: <Circle size={ICON_SIZE.sm} aria-hidden="true" /> },
    FINISHED: { label: t("dashboard.status.resultPending"), color: "var(--aqua)", emoji: <Square size={ICON_SIZE.sm} aria-hidden="true" /> },
    DNF: { label: t("stats.dnf"), color: "var(--ink-3)", emoji: <X size={ICON_SIZE.sm} aria-hidden="true" /> },
    SOS: { label: t("dashboard.status.sos"), color: "var(--rose)", emoji: <CircleAlert size={ICON_SIZE.sm} aria-hidden="true" /> },
    OFFCOURSE: { label: t("dashboard.status.offCourse"), color: "var(--amber)", emoji: <CircleAlert size={ICON_SIZE.sm} aria-hidden="true" /> },
  };

  const [eventInfo, setEventInfo] = useState<EventInfo | null>(null);
  const [registeredCount, setRegisteredCount] = useState<number>(0);
  const [savedSnapshot, setSnapshot] = useState<SnapshotData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  // 개인 연결 끊김으로 월드에 다시 연결하는 중(마지막 화면 유지, P11).
  const [worldReconnecting, setWorldReconnecting] = useState(false);
  // 월드 첫 스냅샷을 기다리는 중. 운영 컨트롤은 막지 않고 지도·표 영역에만 상태를 보인다.
  const [worldConnecting, setWorldConnecting] = useState(false);
  // 「스냅샷 로딩 실패」 문구를 누르면 라이브 스냅샷을 다시 구독한다.
  const [snapshotAttempt, setSnapshotAttempt] = useState(0);
  const [authEpoch, setAuthEpoch] = useState(0);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [finishing, setFinishing] = useState(false);
  const finishGeneration = useRef(0);
  const finishMounted = useRef(false);
  const pendingFinish = useRef<{ uid: string; eventId: string; generation: number } | null>(null);
  const finishContext = useRef({ uid: user?.uid, eventId });
  if (finishContext.current.uid !== user?.uid || finishContext.current.eventId !== eventId) {
    finishContext.current = { uid: user?.uid, eventId };
    finishGeneration.current += 1;
  }

  useEffect(() => {
    finishMounted.current = true;
    let observedUid = auth.currentUser?.uid;
    const unsubscribe = onAuthStateChanged(auth, next => {
      if (next?.uid !== observedUid) {
        observedUid = next?.uid;
        finishGeneration.current += 1;
        pendingFinish.current = null;
        setFinishing(false);
        setEventInfo(null);
        setLoadError(null);
        setSnapshot(null);
        setSnapshotError(null);
        setSelectedUid(null);
        setAlerts([]);
        prevStatusRef.current.clear();
        prevCpRef.current.clear();
        setLoading(true);
        setAuthEpoch(epoch => epoch + 1);
      }
    });
    return () => {
      finishMounted.current = false;
      finishGeneration.current += 1;
      pendingFinish.current = null;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    pendingFinish.current = null;
    setFinishing(false);
  }, [eventId, user?.uid]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [coursePolylines, setCoursePolylines] = useState<string[]>([]);
  const [courseLatlngs, setCourseLatlngs] = useState<Array<Array<[number, number]>>>([]);
  const [courseWaypoints, setCourseWaypoints] = useState<CourseWaypoint[]>([]);
  const [viewerCount, setViewerCount] = useState(0);
  const eventStatus = eventInfo?.status;
  const trackingEnded = eventStatus === "FINISHED" || eventStatus === "CANCELLED";
  const [viewport, setViewport] = useState<WorldViewport>();
  const [observing, setObserving] = useState(false);
  const [markerMapFailed, setMarkerMapFailed] = useState(false);
  // 중계 화면이 사라지는 동안(지도 실패·스냅샷 없음)에는 연결도 닫는다.
  const worldAccess = useEventWorldAccess(observing && savedSnapshot !== null && !markerMapFailed, eventId, user?.uid);
  const worldFrame = useWorldEvent(!trackingEnded && eventStatus ? eventId : undefined, user, selectedUid, viewport, undefined,
    undefined, false, worldAccess.production, undefined, worldAccess.onDenied);
  const snapshot = savedSnapshot;
  const mapLocations = savedSnapshot?.locations ?? [];
  // 운영자 월드 모드(#4078)에서는 스냅샷 출처(월드·Firestore 폴백)와 관계없이 같은 지도(EventMap)에 참가자 마커를 그린다.
  // WebGL 미지원·Mapbox 토큰 없음·렌더 실패면 기존 코스 지도(RouteMap, 자체 폴백)로 돌아간다.
  const [webglSupported] = useState(supportsWebGL);
  const markerMap = (Boolean(worldFrame) || operatorWorldMode() !== null) && webglSupported && Boolean(getMapboxToken()) && !markerMapFailed;

  const prevStatusRef = useRef<Map<string, string>>(new Map());
  const prevCpRef = useRef<Map<string, number>>(new Map());
  // 코스 로딩 race 방지 — onSnapshot이 빠르게 재발사될 때 이전 IIFE의 setState를 무효화
  const courseLoadAbortRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!eventId || !eventStatus || trackingEnded) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        if (document.hidden) return;
        const count = await loadActiveViewerCount(db, eventId);
        if (!cancelled) setViewerCount(count);
      } catch (err) {
        logClientError("EventDashboardPage.loadViewerCount", err, { eventId });
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [eventId, eventStatus, trackingEnded, db]);

  useEffect(() => {
    if (!eventId) return;
    let active = true;
    setEventInfo(null);
    setLoadError(null);
    // 이벤트 문서는 참가 카운터만 바뀌어도 다시 온다. 코스 정보가 같으면 코스를 다시 읽지 않는다.
    let loadedCourseKey: string | null = null;
    const unsub = onSnapshot(
      doc(db, `events/${eventId}`),
      (snap) => {
        if (!active) return;
        if (!snap.exists()) {
          setLoadError(t("empty.noResults"));
          return;
        }
        const d = snap.data();
        const info = d.info || {};
        setLoadError(null);
        setEventInfo({
          name: info.name || t("noName"),
          status: info.status || "UNKNOWN",
          creatorId: info.creatorId || "",
          type: info.type || "TOUR",
        });
        // 카운터가 있으면 사용, 없으면(레거시 이벤트) participants 서브컬렉션에서 1회 집계
        if (typeof d.counters?.totalRegistered === "number") {
          setRegisteredCount(d.counters.totalRegistered);
        } else {
          (async () => {
            try {
              const partsSnap = await getDocs(collection(db, `events/${eventId}/participants`));
              setRegisteredCount(partsSnap.size);
            } catch (err) {
              logClientError("EventDashboard.countParticipants", err, { eventId });
            }
          })();
        }
        // 코스 로드 — 1) info.courseGpx (인라인 GPX 문자열) 2) info.courseIds[] (참조)
        const inlineGpx: string = typeof info.courseGpx === "string" ? info.courseGpx : "";
        const courseIds: string[] = Array.isArray(info.courseIds) ? info.courseIds : [];
        const cps: Array<{ cpId?: string; name?: string; lat?: number; lng?: number }> = Array.isArray(info.checkpoints)
          ? info.checkpoints
          : [];
        const courseKey = JSON.stringify([inlineGpx, courseIds, cps]);
        if (courseKey === loadedCourseKey) return;
        loadedCourseKey = courseKey;
        // 직전 IIFE 무효화
        courseLoadAbortRef.current();
        let cancelled = false;
        courseLoadAbortRef.current = () => { cancelled = true; };
        (async () => {
          try {
            const latlngsAcc: Array<Array<[number, number]>> = [];
            const polylinesAcc: string[] = [];
            const wpsAcc: CourseWaypoint[] = [];

            if (inlineGpx) {
              const { latlngs, waypoints } = parseGpxString(inlineGpx, "inline");
              if (latlngs.length > 0) latlngsAcc.push(latlngs);
              wpsAcc.push(...waypoints);
            }

            if (courseIds.length > 0) {
              const courses = await Promise.all(
                courseIds.map(async (cid) => {
                  const cs = await getDoc(doc(db, `courses/${cid}`));
                  // 캐시에서 온 값이면 다음 이벤트 문서 갱신 때 서버에서 다시 확인한다.
                  if (cs.metadata?.fromCache && !cancelled) loadedCourseKey = null;
                  if (!cs.exists()) return { polyline: "", id: cid };
                  const data = cs.data();
                  return {
                    id: cid,
                    polyline: typeof data.polyline === "string" ? data.polyline : "",
                  };
                })
              );
              for (const c of courses) {
                if (c.polyline) polylinesAcc.push(c.polyline);
              }
            }

            // info.checkpoints[] 위치를 SEG 마커로 합침
            cps.forEach((c, i) => {
              if (typeof c.lat === "number" && typeof c.lng === "number") {
                wpsAcc.push({
                  id: c.cpId || `cp-${i}`,
                  name: c.name || `CP${i + 1}`,
                  lat: c.lat,
                  lng: c.lng,
                  lane: classifyWaypointLane("", c.name || ""),
                });
              }
            });

            if (cancelled) return;
            setCoursePolylines(polylinesAcc);
            setCourseLatlngs(latlngsAcc);
            setCourseWaypoints(wpsAcc);
          } catch (err) {
            if (!cancelled) loadedCourseKey = null;
            logClientError("EventDashboard.loadCourse", err, { eventId });
          }
        })();
      },
      (err) => {
        if (!active) return;
        logClientError("EventDashboard.eventSnapshot", err, { eventId });
        setLoadError(err.message ?? t("dashboard.errorLoadEvent"));
      }
    );
    return () => {
      active = false;
      unsub();
      courseLoadAbortRef.current();
    };
  }, [authEpoch, eventId, t]);

  useEffect(() => {
    if (!eventId || !eventStatus) return;
    if (trackingEnded) {
      setSnapshot(null);
      setSnapshotError(null);
      setLoading(false);
      return;
    }
    let revision = 0;
    let active = true;
    const snapshotUid = user?.uid;
    const snapshotGeneration = finishGeneration.current;
    const isCurrentSnapshot = () => active && snapshotGeneration === finishGeneration.current
      && auth.currentUser?.uid === snapshotUid;
    setSnapshot(null);
    setSnapshotError(null);
    setLoading(true);
    const latestRef = doc(db, `events/${eventId}/snapshots/latest`);
    const readPage = async (id: string): Promise<SnapshotLocation[]> => {
      const page = await getDoc(doc(db, `events/${eventId}/snapshots/${id}`));
      if (!page.exists()) throw new Error("이벤트 위치 페이지가 누락됨");
      return (page.data().locations ?? []) as SnapshotLocation[];
    };
    const receive = (snapshot: SnapshotData | null) => {
        if (!isCurrentSnapshot()) return;
        if (snapshot) {
          const currentRevision = ++revision;
          void (async () => {
            const { snapshot: raw, locations } = await loadPrivateSnapshotWithRetry(
              snapshot, readPage, async () => {
                const latest = await getDoc(latestRef);
                return latest.exists() ? latest.data() as SnapshotData : null;
              },
            );
            if (currentRevision !== revision || !isCurrentSnapshot()) return;
            // 출처(월드·Firestore)와 관계없이 체크포인트가 빠진 스냅샷도 렌더 중 예외 없이 그린다.
            const data: SnapshotData = {
              ...raw,
              checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints : [],
              locations: locations.map((l) => ({
                ...l,
                status: (l.status || "").toUpperCase(),
              })),
            };
            setSnapshot(data);
            setSnapshotError(null);

            const newAlerts: AlertItem[] = [];
            const now = data.timestamp || Date.now();
            for (const loc of data.locations ?? []) {
              const prev = prevStatusRef.current.get(loc.uid);
              const bibLabel = loc.bib != null ? `#${String(loc.bib).padStart(3, "0")}` : "";
              if (prev && prev !== loc.status) {
                if (loc.status === "FINISHED") {
                  newAlerts.push({
                    key: `${loc.uid}-fin-${now}`,
                    ts: now,
                    emoji: <Square size={ICON_SIZE.sm} aria-hidden="true" />,
                    color: "var(--aqua)",
                    message: t("dashboard.alert.resultPending", { bib: bibLabel, name: loc.displayName }),
                  });
                } else if (loc.status === "DNF") {
                  newAlerts.push({
                    key: `${loc.uid}-dnf-${now}`,
                    ts: now,
                    emoji: <X size={ICON_SIZE.sm} aria-hidden="true" />,
                    color: "var(--ink-3)",
                    message: t("dashboard.alert.dnf", { bib: bibLabel, name: loc.displayName }),
                    sub: loc.lastCp ? t("dashboard.alert.dnfSub", { cp: loc.lastCp }) : undefined,
                  });
                } else if (loc.status === "SOS") {
                  newAlerts.push({
                    key: `${loc.uid}-sos-${now}`,
                    ts: now,
                    emoji: <CircleAlert size={ICON_SIZE.sm} aria-hidden="true" />,
                    color: "var(--rose)",
                    message: t("dashboard.alert.sos", { bib: bibLabel, name: loc.displayName }),
                    sub: loc.lastCp ? t("dashboard.alert.sosSub", { cp: loc.lastCp }) : t("dashboard.alert.locationConfirmed"),
                  });
                } else if (loc.status === "OFF_COURSE") {
                  newAlerts.push({
                    key: `${loc.uid}-off-${now}`,
                    ts: now,
                    emoji: <CircleAlert size={ICON_SIZE.sm} aria-hidden="true" />,
                    color: "var(--amber)",
                    message: t("dashboard.alert.offCourse", { bib: bibLabel, name: loc.displayName }),
                    sub: loc.lastCp ? t("dashboard.alert.offCourseSub", { cp: loc.lastCp }) : undefined,
                  });
                }
              }
              prevStatusRef.current.set(loc.uid, loc.status);
            }
            for (const cp of data.checkpoints ?? []) {
              const prev = prevCpRef.current.get(cp.cpId) ?? 0;
              const delta = cp.passedCount - prev;
              if (delta > 0 && prev > 0) {
                newAlerts.push({
                  key: `cp-${cp.cpId}-${now}`,
                  ts: now,
                  emoji: <MapPin size={ICON_SIZE.sm} aria-hidden="true" />,
                  color: "var(--lime)",
                  message: t("dashboard.alert.cpPassed", { count: delta, name: cp.name }),
                  sub: t("dashboard.alert.cpTotal", { count: cp.passedCount }),
                });
              }
              prevCpRef.current.set(cp.cpId, cp.passedCount);
            }
            if (newAlerts.length > 0) {
              setAlerts((prev) => [...newAlerts, ...prev].slice(0, 30));
            }
          })().catch((err: unknown) => {
            if (currentRevision !== revision || !isCurrentSnapshot()) return;
            logClientError("EventDashboard.snapshotPages", err, { eventId });
            setSnapshot(null);
            setSnapshotError(t("dashboard.errorLoadSnapshot"));
          });
        } else {
          revision++;
          setSnapshot(null);
          setAlerts([]);
          setSnapshotError(null);
        }
        setLoading(false);
    };
    const snapshotFailed = (err: Error) => {
        if (!isCurrentSnapshot()) return;
        revision++;
        logClientError("EventDashboard.liveSnapshot", err, { eventId });
        setSnapshot(null);
        setAlerts([]);
        prevStatusRef.current.clear();
        prevCpRef.current.clear();
        setSnapshotError(err.message ?? t("dashboard.errorLoadSnapshot"));
        setLoading(false);
    };
    const fallback = () => onSnapshot(latestRef, snap => receive(snap.exists() ? snap.data() as SnapshotData : null), snapshotFailed);
    // 출처 단일화(#4049): 월드가 정상이면 화면 전체를 월드가 전달한 Functions 정본 스냅샷으로, 장애면 Firestore onSnapshot으로만 그린다.
    const mode = operatorWorldMode();
    const reconnecting = (retrying: boolean) => { if (isCurrentSnapshot()) setWorldReconnecting(retrying); };
    const worldOptions = mode === "production"
      ? { endpoint: PRODUCTION_OPERATOR_SNAPSHOT_ENDPOINT, appCheck: (refresh?: boolean) => getAppCheckToken(refresh), reconnecting }
      : mode === "local" ? { endpoint: LOCAL_OPERATOR_SNAPSHOT_ENDPOINT, reconnecting } : null;
    if (worldOptions && user) {
      // 첫 월드 스냅샷 전에도 운영 화면(종료·알림 등)은 바로 쓸 수 있게 로딩을 풀고, 지도·표에만 연결 상태를 보인다.
      setLoading(false);
      setWorldConnecting(true);
    }
    const unsub = worldOptions && user ? subscribeOperatorSnapshot<SnapshotData>(
      eventId, user, snapshot => { if (isCurrentSnapshot()) setWorldConnecting(false); receive(snapshot); },
      () => snapshotFailed(new Error(t("dashboard.errorLoadSnapshot"))),
      fallback, worldOptions,
      (source, error, context) => logClientError(source, error, context, services, user),
    ) : fallback();
    return () => { active = false; revision++; unsub(); setWorldReconnecting(false); setWorldConnecting(false); };
  }, [authEpoch, eventId, eventStatus, trackingEnded, t, user, snapshotAttempt, db, services]);

  const handleFinishEvent = useCallback(async () => {
    if (!permissions.canStartFinish || !eventId || !user || finishing || pendingFinish.current || auth.currentUser?.uid !== user.uid) return;
    const context = { uid: user.uid, eventId, generation: finishGeneration.current };
    const currentFinish = () => finishMounted.current && pendingFinish.current === context
      && finishGeneration.current === context.generation && finishContext.current.uid === context.uid
      && finishContext.current.eventId === context.eventId && auth.currentUser?.uid === context.uid;
    pendingFinish.current = context;
    setFinishing(true);
    try {
      if (!(await dialog.confirm(t("dashboard.confirm.finish"), { destructive: true })) || !currentFinish()) return;
      const token = await getAppCheckToken();
      if (!token && !isEmulatorRuntime()) throw new Error("app-check/empty-token");
      if (!currentFinish()) return;
      const finishEvent = httpsCallable(functions, "finishEvent");
      await finishEvent({ eventId });
      if (currentFinish()) navigate(`/event/${eventId}/results`);
    } catch (err) {
      if (!currentFinish()) return;
      logClientError("EventDashboard.handleFinishEvent", err, { eventId });
      void dialog.alert(t("dashboard.error.finish"), { variant: "danger" });
    } finally {
      if (pendingFinish.current === context) {
        pendingFinish.current = null;
        if (finishMounted.current && finishGeneration.current === context.generation) setFinishing(false);
      }
    }
  }, [dialog, eventId, finishing, navigate, t, user, permissions.canStartFinish]);

  const handleSendAlert = useCallback(async () => {
    if (!eventId || !permissions.canAnnounce) return;
    const message = await dialog.prompt(t("dashboard.prompt.sendAlert"), { multiline: true });
    if (!message || !message.trim()) return;
    try {
      const sendEventAlert = httpsCallable(functions, "sendEventAlert");
      await sendEventAlert({ eventId, message: message.trim(), severity: "info" });
      void dialog.alert(t("dashboard.success.alertSent"), { variant: "success" });
    } catch (err) {
      logClientError("EventDashboard.handleSendAlert", err, { eventId });
      void dialog.alert(t("dashboard.error.alertFailed"), { variant: "danger" });
    }
  }, [dialog, eventId, t, permissions.canAnnounce]);

  const categories = useMemo(() => {
    if (!snapshot) return [] as string[];
    const set = new Set<string>();
    for (const loc of snapshot.locations) {
      if (loc.category) set.add(loc.category);
    }
    return Array.from(set).sort();
  }, [snapshot]);

  const combinedRoute = useMemo<[number, number][] | undefined>(() => {
    const out: [number, number][] = [];
    for (const enc of coursePolylines) {
      if (!enc) continue;
      const pts = decodePolyline(enc);
      if (pts.length > 0) out.push(...pts);
    }
    for (const track of courseLatlngs) {
      if (track.length > 0) out.push(...track);
    }
    return out.length > 0 ? out : undefined;
  }, [coursePolylines, courseLatlngs]);

  // 코스가 여러 갈래면 한 줄로 잇지 못하므로 위치를 코스에 맞추지 않는다.
  const observerCourse = useMemo(() => {
    const tracks = [...coursePolylines.filter(Boolean), ...courseLatlngs.filter(track => track.length > 1)];
    return tracks.length === 1 ? toObserverCourse(`${eventId}:${combinedRoute?.length ?? 0}`, eventInfo?.name ?? "", tracks[0]!) : null;
  }, [coursePolylines, courseLatlngs, combinedRoute, eventId, eventInfo?.name]);
  const filteredLocations = useMemo(() => {
    if (!snapshot) return [] as SnapshotLocation[];
    if (categoryFilter === "ALL") return snapshot.locations;
    return snapshot.locations.filter((l) => l.category === categoryFilter);
  }, [snapshot, categoryFilter]);

  const filteredCounts = useMemo(() => {
    const c = { riding: 0, finished: 0, dnf: 0, sos: 0, offCourse: 0, total: filteredLocations.length };
    for (const l of filteredLocations) {
      if (l.status === "RIDING") c.riding++;
      else if (l.status === "FINISHED") c.finished++;
      else if (l.status === "DNF") c.dnf++;
      else if (l.status === "SOS") c.sos++;
      else if (l.status === "OFF_COURSE") c.offCourse++;
    }
    return c;
  }, [filteredLocations]);

  const routeMap = (
    <RouteMap
      latlng={combinedRoute}
      height="h-full"
      interactive
      rounded={false}
      waypoints={courseWaypoints.map<WaypointMarker>((w) => ({
        lat: w.lat,
        lon: w.lng,
        name: w.name,
        icon: LANE_ICONS[w.lane],
      }))}
    />
  );

  // 지도가 마커 지도일 때만 중계 보기를 연다. 지도 대체·종료 상태는 그대로다.
  const broadcasting = observing && markerMap && !trackingEnded && snapshot !== null;

  if (authLoading) {
    return (
      <div className="flex items-center justify-center" style={{ height: "60vh" }}>
        <LoadingSkeleton kind="chart" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <PermissionGate title={t("participantsView.loginRequired")} actionLabel={t("common:button.loginGoogle")} onAction={() => { void signIn(); }} />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <ErrorState title={t("dashboard.errorTitle")} description={loadError} onRetry={() => window.location.reload()} />
      </div>
    );
  }

  if (loading || !eventInfo) {
    return (
      <div className="max-w-4xl mx-auto py-8">
        <LoadingSkeleton kind="chart" />
      </div>
    );
  }


  return (
    <GlossaryProvider scopeKey="event-editor">
    <div data-testid="O1-3" className="event-controls-surface explore-editor-surface event-dashboard-shell" style={{ display: "flex", flexDirection: "column", height: "calc(100dvh - 64px)" }}>
      {/* Header */}
      <div
        className="flex items-center flex-wrap"
        style={{ gap: 'var(--space-4)', padding: "14px 24px", borderBottom: "1px solid var(--line-soft)", flexShrink: 0 }}
      >
        <Button
          type="button"
          onClick={() => {
            const to = `/event/${eventId}`;
            if (!backTo(to)) navigate(to, embedded ? { replace: true } : undefined);
          }}
          style={{
            background: "none",
            border: "none",
            color: "var(--ink-3)",
            fontSize: "var(--ft-body-size)",
            display: "inline-flex",
            alignItems: "center",
            gap: 'var(--space-1)',
            cursor: "pointer",
            padding: 0,
          }}
        >
          ← {t("title")}
        </Button>
        <div style={{ width: 1, height: 16, background: "var(--line-soft)" }} />
        <div className="min-w-0">
          <Text as="div" variant="eyebrow" style={{ color: "var(--ink-3)" }}>{t("dashboardTitle")}</Text>
          <div className="flex items-center" style={{ gap: 'var(--space-2)' }}>
            <Chip
              style={{ color: statusChipColor(eventInfo.status), borderColor: "var(--line-soft)", fontWeight: 600 }}
            >
              {STATUS_LABELS[eventInfo.status] ?? eventInfo.status}
            </Chip>
            <h1 className="text-[length:var(--fs-md)] font-semibold truncate" style={{ color: "var(--ink-0)", margin: 0, fontSize: "var(--ft-body-size)" }}>
              {eventInfo.name}
            </h1>
            {!trackingEnded && <span style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>· {worldReconnecting && `${t("dashboard.worldReconnecting")} · `}{t("dashboard.lastUpdated", { time: timeAgo(snapshot?.timestamp, t) })}</span>}
          </div>
        </div>
        <div data-testid="O1-0" className="flex items-center flex-wrap" style={{ gap: 'var(--space-2)', marginLeft: "auto" }}>
          {markerMap && !trackingEnded && snapshot && <ObserverSwitch on={observing} onChange={setObserving} />}
          {!trackingEnded && <Chip aria-live="polite"><Eye size={ICON_SIZE.sm} aria-hidden="true" /> {t("viewer.count", { count: viewerCount })}</Chip>}
          {/* 관전자 뷰는 보조 동작이라 작은 아이콘으로 둔다. */}
          {!trackingEnded && <IconButton variant="ghost" size="sm" aria-label={t("action.spectatorView")} title={t("action.spectatorView")}
            icon={<Telescope size={ICON_SIZE.sm} />} onClick={() => eventId && window.open(`/live/${eventId}`, "_blank", "noopener")} />}
          <Button
            type="button"
            onClick={() => navigate(`/event/${eventId}/host/participants`)} variant="secondary" size="sm"
          >
            <Users size={ICON_SIZE.sm} aria-hidden="true" /> {t("participants")}
          </Button>
          {permissions.canAnnounce && (
            <Button
              type="button"
              onClick={handleSendAlert} variant="secondary" size="sm"
            >
              <Megaphone size={ICON_SIZE.sm} aria-hidden="true" /> {t("action.sendNotice")}
            </Button>
          )}
          {permissions.canStartFinish && eventInfo.status === "OPEN" && <Button disabled={operatorBusy} onClick={onStart}>{t("button.start")}</Button>}
          {permissions.canStartFinish && eventInfo.status === "LIVE" && (
            <Button
              type="button"
              onClick={handleFinishEvent}
              disabled={finishing} variant="secondary" size="sm"
              style={{ color: "var(--rose)", borderColor: "color-mix(in oklch, var(--rose) 40%, transparent)" }}
            >
              <Square size={ICON_SIZE.sm} aria-hidden="true" /> {finishing ? t("dashboard.finishing") : t("button.finish")}
            </Button>
          )}
        </div>
      </div>

      {trackingEnded && <div role="status" className="event-tracking-ended">
        <Text as="p" variant="body">{t("dashboard.trackingEnded")}</Text>
        {eventStatus === "FINISHED" && <Button variant="secondary" size="sm" onClick={() => navigate(`/event/${eventId}/results`)}>{t("resultsTitle")}</Button>}
      </div>}

      {snapshotError && (
        <div role="alert" style={{ padding: "var(--space-2) var(--space-4)", color: "var(--rose)" }}>
          <Resolvable resolve={{ onClick: () => setSnapshotAttempt((n) => n + 1) }}>{t("dashboard.errorLoadSnapshot")}: {snapshotError}</Resolvable>
        </div>
      )}

      {categories.length > 0 && (
        <div
          className="flex items-center flex-wrap"
          style={{ gap: "var(--space-1-5)", padding: "var(--space-2) var(--space-4)", borderBottom: "1px solid var(--line-soft)", flexShrink: 0 }}
        >
          <Text variant="eyebrow">{t("label.categories")}</Text>
          <Button
            type="button"
            onClick={() => setCategoryFilter("ALL")}
            aria-pressed={categoryFilter === "ALL"} variant="secondary" size="sm"
            style={{
              background: categoryFilter === "ALL" ? "var(--bg-3)" : "transparent",
              color: categoryFilter === "ALL" ? "var(--ink-0)" : "var(--ink-3)",
              fontWeight: categoryFilter === "ALL" ? 600 : 400,
            }}
          >
            {t("filter.all")}
          </Button>
          {categories.map((cat) => (
            <Button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              aria-pressed={categoryFilter === cat} variant="secondary" size="sm"
              style={{
                background: categoryFilter === cat ? "var(--bg-3)" : "transparent",
                color: categoryFilter === cat ? "var(--ink-0)" : "var(--ink-3)",
                fontWeight: categoryFilter === cat ? 600 : 400,
              }}
            >
              {cat}
            </Button>
          ))}
        </div>
      )}

      {/* Body — 3 columns */}
      <div
        className="event-dashboard-body"
        style={{
          display: "grid",
          gridTemplateColumns: trackingEnded && alerts.length === 0 ? "280px 1fr" : "280px 1fr 320px",
          flex: 1,
          overflow: "hidden",
        }}
      >
        {/* Left: status + checkpoints */}
        <aside style={{ borderRight: "1px solid var(--line-soft)", padding: "var(--space-4)", overflowY: "auto" }}>
          {(!trackingEnded || snapshot) && <Text as="div" variant="eyebrow" style={{ marginBottom: "var(--space-2)" }}>
            {t("dashboard.statusTitle", { category: categoryFilter === "ALL" ? t("filter.all") : categoryFilter })}
          </Text>}
          {snapshot ? (
            <>
              <StatusRow kind="RIDING" count={filteredCounts.riding} total={filteredCounts.total} statusMeta={STATUS_META} />
              <StatusRow kind="FINISHED" count={filteredCounts.finished} total={filteredCounts.total} statusMeta={STATUS_META} />
              <StatusRow kind="DNF" count={filteredCounts.dnf} total={filteredCounts.total} statusMeta={STATUS_META} />
              <StatusRow kind="SOS" count={filteredCounts.sos} total={filteredCounts.total} statusMeta={STATUS_META} />
              <StatusRow kind="OFFCOURSE" count={filteredCounts.offCourse} total={filteredCounts.total} statusMeta={STATUS_META} />
            </>
          ) : !trackingEnded ? (
            <p style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{t("dashboard.snapshotUnavailable")}</p>
          ) : null}

          {/* 전체 강조 */}
          <div
            style={{
              marginTop: trackingEnded ? 0 : "var(--space-3)",
              padding: "10px 14px",
              background: "color-mix(in oklch, var(--lime) 6%, var(--bg-2))",
              border: "1px solid color-mix(in oklch, var(--lime) 30%, var(--line-soft))",
              borderRadius: "var(--r-sm)",
            }}
          >
            <div className="flex items-center">
              <span style={{ flex: 1, fontSize: "var(--ft-body-size)", color: "var(--ink-1)", fontWeight: 500 }}>{t("label.totalParticipants")}</span>
              <Text variant="num" style={{ fontSize: "var(--fs-xl)", fontWeight: 600, color: "var(--ink-0)" }}>
                {trackingEnded || categoryFilter === "ALL" ? registeredCount : filteredCounts.total}
              </Text>
            </div>
          </div>

          <Text as="div" variant="eyebrow" style={{ marginTop: 22, marginBottom: "var(--space-2)" }}><GlossaryText>{t("checkpoints")}</GlossaryText></Text>
          {snapshot?.checkpoints?.length ? (
            snapshot.checkpoints.map((cp) => {
              const total = filteredCounts.total || snapshot.counts?.total || 1;
              const pct = Math.min(100, Math.round((cp.passedCount / total) * 100));
              return (
                <div key={cp.cpId} style={{ padding: "8px 0", borderTop: "1px solid var(--line-soft)" }}>
                  <div className="flex items-center" style={{ gap: 'var(--space-2)', fontSize: "var(--ft-body-size)" }}>
                    <span className="truncate" style={{ flex: 1, color: "var(--ink-2)" }}><GlossaryText>{cp.name}</GlossaryText></span>
                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-0)" }}>{cp.passedCount}</span>
                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-3)", fontSize: "var(--ft-body-size)", width: 30, textAlign: "right" }}>
                      {pct}%
                    </span>
                  </div>
                  <div style={{ height: 2, background: "var(--bg-3)", borderRadius: "var(--r-sm)", overflow: "hidden", marginTop: 'var(--space-1)' }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: "var(--aqua)" }} />
                  </div>
                </div>
              );
            })
          ) : (
            <p style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{t("dashboard.noCheckpointData")}</p>
          )}
        </aside>

        {/* Center: map + table */}
        <section style={{ display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0 }}>
          <div className={broadcasting ? "event-dashboard-observer" : undefined} style={{ flex: 1, minHeight: 300, position: "relative" }}>
            {markerMap ? (
              <ErrorBoundary fallback={() => routeMap} onError={error => { logClientError("EventDashboard.markerMap", error, { eventId }, services, user); setMarkerMapFailed(true); }}>
                {broadcasting ? <EventObserverMap
                  fill
                  operator
                  locations={mapLocations}
                  takenAtMs={snapshot.timestamp}
                  worldFrame={worldFrame}
                  selectedUid={selectedUid}
                  onSelectParticipant={setSelectedUid}
                  course={observerCourse}
                  courseLatlngs={combinedRoute ? [combinedRoute] : undefined}
                  waypoints={courseWaypoints.map((point, index) => ({ ...point, id: String(index) }))}
                  live={eventStatus === "LIVE"}
                  onWorldViewport={worldFrame ? setViewport : undefined}
                  onFatalMapError={() => setMarkerMapFailed(true)}
                  onLogError={(source, error, context) => logClientError(source, error, context, services, user)}
                /> : <EventMap
                  locations={mapLocations}
                  selectedUid={selectedUid}
                  onSelectParticipant={setSelectedUid}
                  courseLatlngs={combinedRoute ? [combinedRoute] : undefined}
                  waypoints={courseWaypoints.map((point, index) => ({ ...point, id: String(index) }))}
                  onWorldViewport={worldFrame ? setViewport : undefined}
                  followSelected
                  pendingFinish
                  onFatalMapError={() => setMarkerMapFailed(true)}
                  onLogError={(source, error, context) => logClientError(source, error, context, services, user)}
                />}
              </ErrorBoundary>
            ) : routeMap}
            {!trackingEnded && !broadcasting && <div
              style={{
                position: "absolute",
                top: 12,
                left: 12,
                display: "flex",
                alignItems: "center",
                gap: "var(--space-1-5)",
                background: "color-mix(in srgb, var(--bg-0) 70%, var(--lime) 8%)",
                padding: "4px 10px",
                borderRadius: "var(--r-sm)",
                fontSize: "var(--ft-body-size)",
                color: "var(--lime)",
                fontWeight: 600,
                pointerEvents: "none",
              }}
            >
              {!trackingEnded && <span style={{ width: 6, height: 6, background: "var(--lime)", borderRadius: "50%", animation: "rd-pulse 1s infinite" }} />}
              {`LIVE · ${t("live")}`}
            </div>}
            {!trackingEnded && !broadcasting && <div
              style={{
                position: "absolute",
                top: 12,
                right: 12,
                fontSize: "var(--ft-body-size)",
                color: "var(--ink-3)",
                fontFamily: "var(--font-mono)",
                background: "color-mix(in srgb, var(--bg-0) 60%, var(--lime) 8%)",
                padding: "4px 10px",
                borderRadius: "var(--r-sm)",
                pointerEvents: "none",
              }}
            >
              {t("dashboard.lastUpdated", { time: snapshot?.timestamp ? new Date(snapshot.timestamp).toLocaleTimeString(localeTag(), { hour12: false }) : "--:--:--" })}
            </div>}
          </div>
          {(!trackingEnded || snapshot) && <div style={{ height: broadcasting ? 200 : 300, borderTop: "1px solid var(--line-soft)", flexShrink: 0, overflow: "hidden" }}>
            {!snapshot ? (
              <div className="flex items-center justify-center h-full">
                <EmptyState icon={<Radio size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />} title={t(trackingEnded ? "dashboard.trackingEnded"
                  : worldReconnecting ? "dashboard.worldReconnecting" : worldConnecting ? "dashboard.worldConnecting" : "dashboard.snapshotUnavailable")} compact />
              </div>
            ) : filteredLocations.length === 0 ? (
              <div className="flex items-center justify-center h-full">
                <EmptyState icon={<Users size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />} title={t("dashboard.noParticipantsMatch")} compact />
              </div>
            ) : (
              <ParticipantTable
                locations={filteredLocations}
                pendingFinish
                selectedUid={selectedUid}
                onSelectParticipant={setSelectedUid}
              />
            )}
          </div>}
        </section>

        {/* Right: alert feed */}
        {(!trackingEnded || alerts.length > 0) && <aside style={{ borderLeft: "1px solid var(--line-soft)", padding: "var(--space-4)", overflowY: "auto" }}>
          <Text as="div" variant="eyebrow" style={{ marginBottom: "var(--space-2)" }}>{t(trackingEnded ? "dashboard.eventAlerts" : "dashboard.liveAlerts")}</Text>
          {alerts.length === 0 ? (
            <p style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{t("dashboard.noAlertsYet")}</p>
          ) : (
            <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {alerts.map((a) => (
                <li
                  key={a.key}
                  style={{
                    display: "flex",
                    gap: "var(--space-2)",
                    padding: "10px 0",
                    borderBottom: "1px solid var(--line-soft)",
                  }}
                >
                  <div
                    aria-hidden="true"
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "var(--r-sm)",
                      background: `color-mix(in oklch, ${a.color} 14%, var(--bg-2))`,
                      color: a.color,
                      display: "grid",
                      placeItems: "center",
                      flexShrink: 0,
                      marginTop: "var(--space-0-5)",
                      fontSize: "var(--ft-body-size)",
                    }}
                  >
                    {a.emoji}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-0)", marginBottom: "var(--space-0-5)" }}>{a.message}</div>
                    {a.sub && <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{a.sub}</div>}
                  </div>
                  <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)", fontFamily: "var(--font-mono)", flexShrink: 0 }}>
                    {formatHHMM(a.ts)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>}
      </div>

      {/* 좁은 뷰포트에서 3컬럼 → 1컬럼 스택 */}
      <style>{`
        @media (max-width: 1100px) {
          .event-dashboard-body {
            grid-template-columns: 1fr !important;
            overflow: visible !important;
          }
          .event-dashboard-shell { height: auto !important; }
          .event-dashboard-observer { min-height: min(74vh, 38rem) !important; }
          .event-dashboard-body > section {
            order: -1;
            min-height: 60vh;
          }
        }
        @media (max-width: 1100px) and (max-height: 32rem) {
          .event-dashboard-observer { min-height: calc(100vh - var(--space-4)) !important; }
        }
      `}</style>
    </div>
    </GlossaryProvider>
  );
}

type StatusMetaMap = Record<
  "RIDING" | "FINISHED" | "DNF" | "SOS" | "OFFCOURSE",
  { label: string; color: string; emoji: ReactNode }
>;

function StatusRow({
  kind,
  count,
  total,
  statusMeta,
}: {
  kind: keyof StatusMetaMap;
  count: number;
  total: number;
  statusMeta: StatusMetaMap;
}) {
  const m = statusMeta[kind];
  const pct = total ? Math.round((count / total) * 100) : 0;
  return (
    <div
      style={{
        padding: "10px 14px",
        borderRadius: "var(--r-sm)",
        background: "var(--bg-2)",
        border: "1px solid var(--line-soft)",
        marginBottom: "var(--space-1-5)",
      }}
    >
      <div className="flex items-center" style={{ gap: 'var(--space-2)', marginBottom: "var(--space-1-5)" }}>
        <span aria-hidden="true" style={{ color: m.color }}>{m.emoji}</span>
        <span style={{ flex: 1, fontSize: "var(--ft-body-size)", color: "var(--ink-1)" }}><GlossaryText>{m.label}</GlossaryText></span>
        <Text variant="num" style={{ fontSize: "var(--fs-lg)", color: "var(--ink-0)", fontWeight: 600 }}>{count}</Text>
      </div>
      <div style={{ height: 2, background: "var(--bg-3)", borderRadius: "var(--r-sm)", overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: m.color }} />
      </div>
    </div>
  );
}

function timeAgo(ts: number | null | undefined, t: (key: string, opts?: Record<string, unknown>) => string): string {
  if (!ts) return "-";
  const diff = Date.now() - ts;
  if (diff < 60_000) return t("dashboard.timeAgo.justNow");
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return t("dashboard.timeAgo.minutesAgo", { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t("dashboard.timeAgo.hoursAgo", { count: hours });
  return new Date(ts).toLocaleDateString(localeTag());
}
