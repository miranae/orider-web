import { storageDisplayUrl } from "../utils/storageDisplayUrl";
import { useEmbeddedTablet } from "../embedded/useEmbeddedTablet";
import { useEmbeddedContent } from "../embedded/surfaceLoading";
import { useEmbeddedMode } from "../embedded/EmbeddedNavigationContext";
import { useLocation, useSearchParams } from "react-router-dom";
import { lazyWithRetry as lazy } from "../utils/lazyWithRetry";
import "./EventControls.css";
import { Bell, CalendarDays, ChevronDown, Eye, Mountain, Users } from "lucide-react";
import SportIcon from "../components/common/SportIcon";
import "./ExploreReview.css";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { localeTag } from "../utils/localeDate";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { doc, getDoc } from "firebase/firestore";
import { getPublicEvents } from "../services/eventDiscovery";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "../components/redesign";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { decodeTrack, encodePolyline } from "../utils/polyline";
import { getMapboxToken } from "../utils/mapbox";
import { getStorage, ref, getDownloadURL } from "firebase/storage";
import { Button, Card, Chip, DropdownSelect, Input, Text, buttonClass } from "../theme/components";
import { useSearchResultsAnalytics } from "../hooks/useSearchResultsAnalytics";
import type { MapRef } from "react-map-gl/mapbox";
import { MAP_STYLE, DEFAULT_VIEW } from "../utils/mapbox";
import { buildMonthCells, firstPolylinePoint } from "../features/event/discovery/eventViews";
import { ICON_SIZE } from "../theme/tokens/icon";
import TabNav from "../components/TabNav";
import { RacePreview, RaceSection, useRaces } from "../features/race/RaceList";
import "../features/race/RaceList.css";

const MapGL = lazy(() => Promise.all([import("react-map-gl/mapbox"), import("mapbox-gl/dist/mapbox-gl.css")]).then(([module]) => module));
const Marker = lazy(() => import("react-map-gl/mapbox").then(module => ({ default: module.Marker })));
const Popup = lazy(() => import("react-map-gl/mapbox").then(module => ({ default: module.Popup })));

type EventStatus = "OPEN" | "LIVE" | "FINISHED" | "CANCELLED" | "DRAFT" | "UNKNOWN";
type DisplayEventStatus = EventStatus | "PAST";
type EventVisibility = "PUBLIC" | "GROUP" | "PRIVATE" | "UNKNOWN";
const DATE_PRESETS = ["ALL", "WEEKEND", "MONTH"] as const;
type DatePreset = typeof DATE_PRESETS[number];
type EventView = "LIST" | "CALENDAR" | "MAP";
const EVENT_DIFFICULTIES = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"] as const;
type EventDifficulty = typeof EVENT_DIFFICULTIES[number];
const DEFAULT_FILTERS = { status: "ALL", type: "ALL", region: "ALL", date: "ALL", difficulty: "ALL" };
/** 이벤트 화면 위쪽 구분(#2203) — 외부 대회는 races 에서 읽어 화면에서만 함께 보인다. */
export type EventKind = "ALL" | "EVENTS" | "RACES";
export const EVENT_KINDS: readonly EventKind[] = ["ALL", "EVENTS", "RACES"];

const PUBLIC_EVENT_STATUSES = ["OPEN", "LIVE", "FINISHED"] as const;

interface EventInfo {
  id: string;
  name: string;
  type: string;
  status: EventStatus;
  visibility: EventVisibility;
  startTime: number;
  creatorId: string;
  groupId?: string | null;
  registered?: number;
  maxParticipants?: number;
  region?: string;
  meetLocation?: string;
  seriesId?: string;
  round?: number;
  viewerCount?: number;
  followerCount?: number;
  difficulty?: EventDifficulty;
  distance?: number;
  elevationGain?: number;
  courseId?: string;
  /** info.courseGpx 인라인 GPX에서 파싱한 encoded polyline */
  inlinePolyline?: string;
}

const EMPTY_EVENTS: EventInfo[] = [];

// S-3 generateKeywords indexes prefixes of lowercase Unicode letter/number tokens.
function tokenizeEventSearch(text: string) {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(Boolean);
}

const STATUS_TAB_KEYS: Array<{ k: "ALL" | EventStatus; labelKey: string }> = [
  { k: "ALL", labelKey: "discovery.upcoming" },
  { k: "OPEN", labelKey: "status.open" },
  { k: "LIVE", labelKey: "status.live" },
  { k: "FINISHED", labelKey: "discovery.past" },
];

const STATUS_META_KEYS: Record<DisplayEventStatus, { labelKey: string; color: string; chip: "lime" | "aqua" | null }> = {
  LIVE: { labelKey: "status.live", color: "var(--lime)", chip: "lime" },
  OPEN: { labelKey: "status.open", color: "var(--aqua)", chip: "aqua" },
  FINISHED: { labelKey: "status.finished", color: "var(--ink-3)", chip: null },
  PAST: { labelKey: "status.pastDate", color: "var(--ink-3)", chip: null },
  CANCELLED: { labelKey: "status.cancelled", color: "var(--rose)", chip: null },
  DRAFT: { labelKey: "status.draft", color: "var(--ink-3)", chip: null },
  UNKNOWN: { labelKey: "status.unknown", color: "var(--ink-3)", chip: null },
};

/** Past start dates cannot be presented as open for registration. This is display-only. */
export function displayEventStatus(event: Pick<EventInfo, "status" | "startTime">, now = Date.now()): DisplayEventStatus {
  return event.status === "OPEN" && event.startTime > 0 && event.startTime < now ? "PAST" : event.status;
}

export function eventAvailability(events: ReadonlyArray<Pick<EventInfo, "status" | "startTime">>, now = Date.now()) {
  return events.reduce((counts, event) => {
    const status = displayEventStatus(event, now);
    if (status === "LIVE") counts.live += 1;
    if (status === "OPEN") counts.open += 1;
    return counts;
  }, { live: 0, open: 0 });
}

const TYPE_FILTER_KEYS: Array<{ k: string; labelKey: string; icon: ReactNode }> = [
  { k: "ALL", labelKey: "type.all", icon: "" },
  { k: "GRANFONDO", labelKey: "type.granfondo", icon: <Mountain size={ICON_SIZE.md} aria-hidden="true" /> },
  { k: "TOUR", labelKey: "type.tour", icon: <SportIcon sport="bike" size={ICON_SIZE.md} /> },
];

export function registeredEventCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function typeLabelKey(t: string): string {
  if (t === "GRANFONDO") return "type.granfondo";
  if (t === "TOUR") return "type.tour";
  if (t === "GROUP_RIDE") return "type.groupRide";
  return t;
}

function typeIcon(t: string): ReactNode {
  if (t === "GRANFONDO") return <Mountain size={ICON_SIZE.md} aria-hidden="true" />;
  if (t === "TOUR") return <SportIcon sport="bike" size={ICON_SIZE.md} />;
  if (t === "GROUP_RIDE") return <Users size={ICON_SIZE.md} aria-hidden="true" />;
  return <CalendarDays size={ICON_SIZE.md} aria-hidden="true" />;
}

function formatDateTime(ts: number): { date: string; time: string } {
  if (!ts) return { date: "-", time: "" };
  const d = new Date(ts);
  return {
    date: d.toLocaleDateString(localeTag(), { year: "numeric", month: "long", day: "numeric", weekday: "short" }),
    time: d.toLocaleTimeString(localeTag(), { hour: "2-digit", minute: "2-digit", hour12: false }),
  };
}

function dDay(ts: number, now = Date.now()): string {
  if (!ts) return "";
  const diff = ts - now;
  const days = Math.ceil(diff / 86_400_000);
  if (days > 0) return `D-${days}`;
  if (days === 0) return "D-DAY";
  return `D+${-days}`;
}

/** courseGpx 값이 URL이면 fetch 후 polyline 변환 */
async function gpxSourceToPolyline(src: string): Promise<string | null> {
  if (!src) return null;
  try {
    if (/^https?:\/\//i.test(src.trim())) {
      // storage.googleapis.com 는 CORS 미설정 시 fetch 실패 가능 →
      // Firebase Storage SDK 로 토큰화된 URL을 우선 시도, 실패 시 원본 fetch.
      let fetchUrl = src;
      const m = src.match(/^https?:\/\/storage\.googleapis\.com\/[^/]+\/(.+)$/i);
      if (m && m[1]) {
        try {
          const path = decodeURIComponent(m[1]);
          fetchUrl = await getDownloadURL(ref(getStorage(), path));
        } catch {
          fetchUrl = src;
        }
      }
      const res = await fetch(fetchUrl);
      if (!res.ok) return null;
      const xml = await res.text();
      return gpxToPolyline(xml);
    }
    return gpxToPolyline(src);
  } catch {
    return null;
  }
}

/** 인라인 GPX XML → 등간격 sampled encoded polyline */
function gpxToPolyline(gpxXml: string, maxPoints = 200): string | null {
  if (!gpxXml || typeof gpxXml !== "string") return null;
  try {
    const xmlDoc = new DOMParser().parseFromString(gpxXml, "text/xml");
    const trkpts = xmlDoc.querySelectorAll("trkpt");
    if (trkpts.length < 2) return null;
    const points: [number, number][] = [];
    trkpts.forEach((pt) => {
      const lat = parseFloat(pt.getAttribute("lat") || "");
      const lng = parseFloat(pt.getAttribute("lon") || "");
      if (Number.isFinite(lat) && Number.isFinite(lng)) points.push([lat, lng]);
    });
    if (points.length < 2) return null;
    const step = points.length > maxPoints ? Math.ceil(points.length / maxPoints) : 1;
    const sampled: [number, number][] = [];
    for (let i = 0; i < points.length; i += step) sampled.push(points[i]!);
    const lastPoint = points[points.length - 1]!;
    const lastSampledPoint = sampled[sampled.length - 1];
    if (!lastSampledPoint || lastSampledPoint[0] !== lastPoint[0] || lastSampledPoint[1] !== lastPoint[1]) {
      sampled.push(lastPoint);
    }
    return encodePolyline(sampled);
  } catch {
    return null;
  }
}

function toMillis(v: unknown): number {
  if (typeof v === "number") return v;
  if (v && typeof v === "object") {
    const anyV = v as { _seconds?: number; seconds?: number; toMillis?: () => number };
    if (typeof anyV.toMillis === "function") return anyV.toMillis();
    if (typeof anyV._seconds === "number") return anyV._seconds * 1000;
    if (typeof anyV.seconds === "number") return anyV.seconds * 1000;
  }
  return 0;
}

export function isPublicEventInfo(info: Record<string, unknown>, serverAuthorized = false): boolean {
  if (info.kind === "CLUB_MEETING" || info.deletedAt) return false;
  const status = info.status;
  const visibility = info.visibility;
  return (
    PUBLIC_EVENT_STATUSES.includes(status as (typeof PUBLIC_EVENT_STATUSES)[number]) &&
    (visibility === "PUBLIC" || (serverAuthorized && (visibility == null || visibility === "GROUP")))
  );
}

export function matchesDatePreset(startTime: number, preset: DatePreset, now = new Date()): boolean {
  if (preset === "ALL") return true;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  let end: Date;
  if (preset === "MONTH") {
    start.setDate(1);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  } else {
    // 일요일은 다음 주말로 점프하지 않고 현재 주말(어제 토요일)에 포함한다.
    const daysUntilSaturday = start.getDay() === 0 ? -1 : (6 - start.getDay() + 7) % 7;
    const saturday = new Date(start);
    saturday.setDate(start.getDate() + daysUntilSaturday);
    end = new Date(saturday);
    end.setDate(saturday.getDate() + 2);
    start.setTime(saturday.getTime());
  }
  return startTime >= start.getTime() && startTime < end.getTime();
}

export default function EventsPage() {
  const { t } = useTranslation("event");
  const embedded = useEmbeddedMode();
  const tablet = useEmbeddedTablet();
  const { pathname, state: locationState } = useLocation();
  const [params, setParams] = useSearchParams();
  const query = params.get("q")?.trim() ?? "";
  const searchWords = useMemo(() => tokenizeEventSearch(query), [query]);
  const statusFilter = STATUS_TAB_KEYS.find(({ k }) => k === params.get("status")?.toUpperCase())?.k ?? "ALL";
  const publicList = statusFilter === "FINISHED" ? "past" : "upcoming";
  const [search, setSearch] = useState({ query, publicList, draft: query, cursor: undefined as string | undefined });
  const sameSearch = search.query === query && search.publicList === publicList;
  if (!sameSearch) setSearch({ query, publicList, draft: search.query === query ? search.draft : query, cursor: undefined });
  const pageCursor = sameSearch ? search.cursor : undefined;
  const setPageCursor = (cursor: string | undefined) => setSearch(current => ({ ...current, cursor }));
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 900px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const update = () => setIsMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const STATUS_TABS = STATUS_TAB_KEYS.map(({ k, labelKey }) => ({ k, label: t(labelKey) }));
  const TYPE_FILTERS = TYPE_FILTER_KEYS.map(({ k, labelKey, icon }) => ({ k, label: t(labelKey), icon }));
  const { user, loading: authLoading, signIn } = useAuth();
  // 임베드(앱 탐색 탭)는 별도 Firebase app 을 쓴다 — 싱글턴 대신 주입된 인스턴스(#847).
  const services = useFirebaseServices();
  const { firestore } = services;
  const [loadedEvents, setEvents] = useState<EventInfo[]>(EMPTY_EVENTS);
  const [coursePolylines, setCoursePolylines] = useState<Record<string, string>>({});
  const [courseThumbs, setCourseThumbs] = useState<Record<string, string>>({});
  const viewer = services.auth.currentUser;
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [pageError, setPageError] = useState<unknown>(null);
  const [pageAttempt, setPageAttempt] = useState(0);
  const pageScope = useMemo(() => ({ services, viewer, pageCursor, pageAttempt, query, publicList }), [services, viewer, pageCursor, pageAttempt, query, publicList]);
  const pageScopeRef = useRef(pageScope);
  pageScopeRef.current = pageScope;
  const [resolvedPageScope, setResolvedPageScope] = useState<typeof pageScope | null>(null);
  const loading = resolvedPageScope !== pageScope;
  const events = loading ? EMPTY_EVENTS : loadedEvents;
  const [participation, setParticipation] = useState<{ scope: typeof pageScope; key: string; ids: Set<string>; unknown: Set<string> } | null>(null);
  const typeFilter = TYPE_FILTER_KEYS.find(({ k }) => k === params.get("type")?.toUpperCase())?.k ?? "ALL";
  const requestedRegion = params.get("region")?.trim() || "ALL";
  const regionFilter = requestedRegion.toLowerCase();
  const datePreset = DATE_PRESETS.find(preset => preset === params.get("date")?.toUpperCase()) ?? "ALL";
  const difficultyFilter = EVENT_DIFFICULTIES.find(difficulty => difficulty === params.get("difficulty")?.toUpperCase()) ?? "ALL";
  const updateFilters = (changes: Partial<typeof DEFAULT_FILTERS & { q: string }>) => {
    // 같은 화면의 메뉴 검색은 라우터가 다시 그리기 전에 브라우저 주소에 반영될 수 있다.
    const current = window.location.pathname === pathname ? new URLSearchParams(window.location.search) : params;
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) {
      if (!value || (key !== "q" && value === "ALL")) next.delete(key);
      else next.set(key, value);
    }
    if (next.toString() !== current.toString()) setParams(next, {
      replace: embedded, preventScrollReset: true, state: changes.q === undefined ? locationState : null,
    });
  };
  const [view, setView] = useState<EventView>("LIST");
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [mapEventId, setMapEventId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [kind, setKind] = useState<EventKind>("ALL");
  const races = useRaces();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const current = () => !cancelled && pageScopeRef.current === pageScope && services.auth.currentUser === viewer;
    setEvents(EMPTY_EVENTS);
    setParticipation(null);
    setCoursePolylines({});
    setCourseThumbs({});
    setPageError(null);
    setNextCursor(null);
    (async () => {
      try {
        const [keyword, ...remainingWords] = searchWords;
        if (query && !keyword) return;
        const snap = await getPublicEvents(publicList, pageCursor, services, keyword);
        if (!current()) return;
        setNextCursor(snap.nextCursor);
        const list: EventInfo[] = [];
        snap.forEach((doc) => {
          const d = doc.data();
          const info = d.info || {};
          // 공개 목록 방어선: 서버 쿼리와 같은 조건을 클라이언트에서도 한 번 더 확인한다.
          if (!isPublicEventInfo(info, true) || (info.status === "FINISHED") !== (publicList === "past")) return;
          if (remainingWords.length) {
            const words = tokenizeEventSearch(`${info.name ?? ""} ${info.region ?? ""}`);
            if (!remainingWords.every(word => words.some(candidate => candidate.startsWith(word)))) return;
          }
          list.push({
            id: doc.id,
            name: info.name || t("noName"),
            type: info.type || "TOUR",
            status: (info.status as EventStatus) || "UNKNOWN",
            visibility: (info.visibility as EventVisibility) || "UNKNOWN",
            startTime: toMillis(info.startTime),
            creatorId: info.creatorId || "",
            groupId: info.groupId || null,
            region: info.region || undefined,
            meetLocation: info.meetLocation || d.schedule?.meetLocation || undefined,
            seriesId: typeof info.seriesId === "string" ? info.seriesId : undefined,
            round: typeof info.round === "number" ? info.round : undefined,
            viewerCount: typeof d.counters?.viewerCount === "number" ? d.counters.viewerCount : undefined,
            followerCount: typeof d.counters?.followerCount === "number" ? d.counters.followerCount : undefined,
            difficulty: EVENT_DIFFICULTIES.includes(info.difficulty) ? info.difficulty : undefined,
            registered: registeredEventCount(d.counters?.totalRegistered),
            maxParticipants: info.settings?.maxParticipants ?? info.maxParticipants,
            distance: typeof info.distance === "number" ? info.distance / 1000 : undefined,
            elevationGain: typeof info.elevationGain === "number" ? info.elevationGain : undefined,
            courseId: Array.isArray(info.courseIds) && info.courseIds.length > 0 ? info.courseIds[0] : undefined,
            // courseIds가 없고 인라인 GPX만 있는 시드 이벤트 — 클라에서 파싱해 폴리라인 추출
            inlinePolyline:
              (!Array.isArray(info.courseIds) || info.courseIds.length === 0) &&
              typeof info.courseGpx === "string" &&
              info.courseGpx.length > 0
                ? gpxToPolyline(info.courseGpx) ?? undefined
                : undefined,
          });
        });
        setEvents(list);
        // 기본 목록은 지도 미리보기와 내 참가 여부를 기다리지 않는다.
        setResolvedPageScope(pageScope);

        // courseGpx가 URL인 이벤트 — 비동기 fetch 후 inlinePolyline 채워 setEvents 업데이트
        const resultIds = new Set(list.map(event => event.id));
        const urlGpxEvents = snap.docs.filter((d) => {
          const info = d.data().info || {};
          const cg: string = typeof info.courseGpx === "string" ? info.courseGpx : "";
          const noCourseIds = !Array.isArray(info.courseIds) || info.courseIds.length === 0;
          return resultIds.has(d.id) && noCourseIds && cg && /^https?:\/\//i.test(cg.trim());
        });
        if (urlGpxEvents.length > 0) {
          (async () => {
            const updates = await Promise.all(
              urlGpxEvents.map(async (d) => {
                const url: string = d.data().info?.courseGpx ?? "";
                const poly = await gpxSourceToPolyline(url);
                return { id: d.id, polyline: poly };
              })
            );
            if (!current()) return;
            const polyMap = new Map(updates.filter((u) => u.polyline).map((u) => [u.id, u.polyline as string]));
            if (polyMap.size > 0) {
              setEvents((prev) =>
                prev.map((e) => (polyMap.has(e.id) ? { ...e, inlinePolyline: polyMap.get(e.id) } : e))
              );
            }
          })();
        }

        // 코스 polyline 일괄 fetch — 카드 썸네일용
        const distinctCourseIds = Array.from(
          new Set(list.map((e) => e.courseId).filter((id): id is string => !!id))
        );
        if (distinctCourseIds.length > 0) {
          const polyMap: Record<string, string> = {};
          const thumbMap: Record<string, string> = {};
          await Promise.all(
            distinctCourseIds.map(async (cid) => {
              try {
                const cs = await getDoc(doc(firestore, "courses", cid));
                if (cs.exists()) {
                  const data = cs.data();
                  // CF가 생성한 mapImageUrl 우선
                  if (typeof data.mapImageUrl === "string" && data.mapImageUrl) {
                    thumbMap[cid] = data.mapImageUrl;
                  }
                  // 폴백용 polyline도 같이 저장
                  if (typeof data.polyline === "string" && data.polyline) {
                    polyMap[cid] = data.polyline;
                  } else if (typeof data.thumbnailTrack === "string" && data.thumbnailTrack) {
                    polyMap[cid] = data.thumbnailTrack;
                  }
                }
              } catch {
                // ignore
              }
            })
          );
          if (!current()) return;
          setCoursePolylines(polyMap);
          setCourseThumbs(thumbMap);
        }


      } catch (err) {
        logClientError("EventsPage.loadEvents", err, {}, services, viewer, "", current);
        if (current()) setPageError(err);
      } finally {
        if (current()) setResolvedPageScope(pageScope);
      }
    })();
    return () => { cancelled = true; };
  }, [firestore, services, viewer, pageCursor, pageScope, publicList, query, searchWords]);

  const participationKey = JSON.stringify(events.map(event => event.id));
  useEffect(() => {
    let cancelled = false;
    if (!user || user.isAnonymous || viewer?.uid !== user.uid || loading) return;
    const ids = JSON.parse(participationKey) as string[];
    const current = () => !cancelled && pageScopeRef.current === pageScope && services.auth.currentUser === viewer;
    void Promise.all(ids.map(async eventId => {
      try {
        const snapshot = await getDoc(doc(firestore, "events", eventId, "participants", user.uid));
        return { eventId, status: snapshot.exists() ? "joined" : "absent" };
      } catch (error) {
        logClientError("EventsPage.loadMyEvents", error, { eventId }, services, viewer, eventId);
        return { eventId, status: "unknown" };
      }
    })).then(results => {
      if (!current()) return;
      const joined = new Set<string>();
      const unknown = new Set<string>();
      for (const { eventId, status } of results) {
        if (status === "joined") joined.add(eventId);
        if (status === "unknown") unknown.add(eventId);
      }
      setParticipation({ scope: pageScope, key: participationKey, ids: joined, unknown });
    });
    return () => { cancelled = true; };
  }, [firestore, services, user, viewer, participationKey, loading, pageScope]);
  const currentParticipation = !loading && participation?.scope === pageScope && participation.key === participationKey ? participation : null;

  const filtered = useMemo(() => {
    return events
      .filter((e) => statusFilter === "ALL" || displayEventStatus(e, now) === statusFilter)
      .filter((e) => typeFilter === "ALL" || e.type === typeFilter)
      .filter((e) => regionFilter === "all" || e.region?.trim().toLowerCase() === regionFilter)
      .filter((e) => matchesDatePreset(e.startTime, datePreset, new Date(now)))
      .filter((e) => difficultyFilter === "ALL" || e.difficulty === difficultyFilter);
  }, [datePreset, difficultyFilter, events, now, regionFilter, statusFilter, typeFilter]);
  useSearchResultsAnalytics({
    category: "event", query, ready: !loading && !pageError && !pageCursor,
    count: filtered.length, hasMore: !!nextCursor,
  });

  const regions = useMemo(
    () => Array.from(new Set(events.map((event) => event.region?.trim()).filter((region): region is string => !!region)))
      .sort((a, b) => a.localeCompare(b, localeTag())),
    [events],
  );
  const selectedRegion = regionFilter === "all" ? "ALL"
    : regions.find(region => region.toLowerCase() === regionFilter) ?? requestedRegion;
  const regionOptions = regions.includes(selectedRegion) || selectedRegion === "ALL" ? regions : [...regions, selectedRegion];

  const { live: liveCount, open: openCount } = useMemo(() => eventAvailability(events, now), [events, now]);
  const signedIn = user != null && !user.isAnonymous;
  const myCount = !user || user.isAnonymous ? 0
    : currentParticipation && !currentParticipation.unknown.size ? currentParticipation.ids.size : "—";
  // 로그아웃 방문자에게 "내 이벤트 0" 은 의미가 없고, 진행·모집이 모두 0 이면 아래 안내 문구가 같은 사실을 말한다.
  const summaryItems = [
    { lbl: t("status.live"), val: liveCount, sub: t("summary.liveNow"), dot: "var(--lime)" },
    { lbl: t("status.open"), val: openCount, sub: t("summary.canRegister"), dot: "var(--aqua)" },
    ...(signedIn ? [{ lbl: t(isMobile ? "summary.myEventsShort" : "summary.myEvents"), val: myCount, sub: t("summary.thisSeason"), dot: "var(--ink-2)" }] : []),
  ];
  const showSummary = events.length > 0 && (signedIn || liveCount + openCount > 0);
  const activeAdvancedCount = [typeFilter, selectedRegion, datePreset, difficultyFilter].filter((value) => value !== "ALL").length;
  const calendarCells = useMemo(() => buildMonthCells(filtered, calendarMonth), [calendarMonth, filtered]);
  const monthEvents = useMemo(() => calendarCells.filter(cell => cell.inMonth).flatMap(cell => cell.events), [calendarCells]);
  const mapEvents = useMemo(() => filtered.map((event) => {
    const polyline = (event.courseId ? coursePolylines[event.courseId] : undefined) ?? event.inlinePolyline;
    return { event, point: firstPolylinePoint(polyline) };
  }), [coursePolylines, filtered]);
  const mapBounds = useMemo<[[number, number], [number, number]] | undefined>(() => {
    const points = mapEvents.flatMap(({ point }) => point ? [point] : []);
    if (!points.length) return undefined;
    return [[Math.min(...points.map(point => point[1])), Math.min(...points.map(point => point[0]))],
      [Math.max(...points.map(point => point[1])), Math.max(...points.map(point => point[0]))]];
  }, [mapEvents]);

  const eventMapRef = useRef<MapRef>(null);
  const currentMapBounds = useRef(mapBounds);
  currentMapBounds.current = mapBounds;
  const fitCurrentMapBounds = useCallback(() => {
    if (currentMapBounds.current) eventMapRef.current?.fitBounds(currentMapBounds.current, { padding: 48, maxZoom: 10, duration: 0 });
  }, []);
  const mapBoundsKey = mapBounds?.flat().join(",");
  const mapFilterKey = [statusFilter, typeFilter, regionFilter, datePreset, difficultyFilter].join("|");
  useEffect(() => {
    if (view === "MAP" && mapBoundsKey) fitCurrentMapBounds();
  }, [fitCurrentMapBounds, mapBoundsKey, mapFilterKey, view]);

  const advancedFilters = (
    <>
      <div className="event-type-filters" role="group" aria-label={t("filter.typeLabel")}>
        {TYPE_FILTERS.map((item) => {
          const active = typeFilter === item.k;
          return <Chip key={item.k} selectable selected={active} onClick={() => updateFilters({ type: item.k })}>
            {item.icon && <span aria-hidden="true">{item.icon}</span>} {item.label}
          </Chip>;
        })}
      </div>
      {regionOptions.length > 0 && <div data-testid="E3-1-1"><DropdownSelect label={t("filter.region")} value={selectedRegion} onChange={region => updateFilters({ region })}
        options={[{ value: "ALL", label: t("filter.allRegions") }, ...regionOptions.map(region => ({ value: region, label: region }))]} /></div>}
      <div className="event-date-filters" role="group" aria-label={t("filter.dateLabel")}>
        {DATE_PRESETS.map((preset) => <Chip key={preset} selectable selected={datePreset === preset} onClick={() => updateFilters({ date: preset })}>
          {t(`filter.date.${preset.toLowerCase()}`)}
        </Chip>)}
      </div>
      <DropdownSelect label={t("filter.difficulty")} value={difficultyFilter} onChange={difficulty => updateFilters({ difficulty })}
        options={[{ value: "ALL", label: t("filter.allDifficulties") }, ...EVENT_DIFFICULTIES.map(difficulty => ({ value: difficulty, label: t(`difficulty.${difficulty.toLowerCase()}`) }))]} />
    </>
  );

  useEmbeddedContent("events", { loading, error: pageError, inlineRefreshError: true });
  return (
    <div className="event-controls-surface explore-events-surface space-y-4" style={{ paddingBottom: 40 }}>
      {isMobile ? (
        <header className="event-mobile-heading">
          <div>
            <Text as="h1" variant="pageTitle" className="explore-page-title">{t("title")}</Text>
            <p>{t("page.subtitleMobile")}</p>
          </div>
          {user && (
            <Link data-testid="E3-0-1" to="/event/create" className={buttonClass({ variant: "primary", size: "sm" })}>
              + {t("button.create")}
            </Link>
          )}
        </header>
      ) : (
        <PageHeader data-testid="E3-0"
          title={t("title")}
          subtitle={t("page.subtitle")}
          right={
            user ? (
              <Link to="/event/create" className={buttonClass({ variant: "primary", size: "sm" })}>
                + {t("button.create")}
              </Link>
            ) : !authLoading ? (
              <Button variant="secondary" size="sm" onClick={() => { void signIn(); }}>
                {t("guest.signInCta")}
              </Button>
            ) : null
          }
        />
      )}

      {!authLoading && !user && (
        <Card padding="none" style={{ padding: "var(--space-5)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-4)", flexWrap: "wrap" }}>
          <div>
            <Text as="div" variant="eyebrow">{t("organizer.eyebrow")}</Text>
            <div className="text-[length:var(--fs-md)] font-semibold" style={{ color: "var(--ink-0)", marginTop: "var(--space-1)" }}>{t("organizer.title")}</div>
            <div className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-1)" }}>{t("organizer.description")}</div>
          </div>
          <span data-testid="E3-5"><Link data-testid="E3-5-1" to="/explore/events/organize" className={buttonClass({ variant: "primary", size: "sm" })}>{t("organizer.cta")}</Link></span>
        </Card>
      )}

      <TabNav appearance="segmented" aria-label={t("race.kindLabel")} activeTab={kind}
        tabs={EVENT_KINDS.map((id) => ({ id, label: t(`race.kind.${id.toLowerCase()}`) }))}
        onChange={(id) => setKind(id as EventKind)} />

      {kind === "RACES" ? (
        <RaceSection races={races.races} loading={races.loading} error={races.error} onRetry={races.retry} />
      ) : <>
      {kind === "ALL" && <RacePreview races={races.races} onShowAll={() => setKind("RACES")} />}

      {/* 요약 strip — 진행중/모집중 (+로그인 시 내 참가) */}
      {showSummary && (
        <div
          className="event-summary"
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${summaryItems.length}, 1fr)`,
            gap: 1,
            background: "var(--line-soft)",
            border: "1px solid var(--line-soft)",
            borderRadius: "var(--r-md)",
            overflow: "hidden",
          }}
        >
          {summaryItems.map((s) => (
            <div
              key={s.lbl}
              style={{
                padding: "var(--space-4)",
                background: "var(--bg-1)",
                display: "flex",
                alignItems: "center",
                gap: "var(--space-3)",
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: s.dot, flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text as="div" variant="eyebrow" style={{ marginBottom: 'var(--space-1)', wordBreak: "keep-all" }}>{s.lbl}</Text>
                <div style={{ display: "flex", alignItems: "baseline", gap: 'var(--space-2)', flexWrap: "wrap" }}>
                  <Text variant="dataMedium" style={{ color: "var(--ink-0)" }}>{s.val}</Text>
                  <span className="event-summary__sub" style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)" }}>{s.sub}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {publicList === "upcoming" && events.length > 0 && liveCount + openCount === 0 && (
        <Text as="p" variant="body" tone="secondary" className="event-availability-note">{t("availability.title")} · {t("availability.pastList")}</Text>
      )}

      {/* 필터 행 */}
      <div data-testid="E3-1" className="event-filter-toolbar">
        {/* 상태 탭 — 코치·탐색 상단 탭과 같은 밑줄 탭(TabNav, 2026-11-04) */}
        <div className="event-status-filters">
          <TabNav aria-label={t("filter.statusLabel")} tabs={STATUS_TABS.map(tab => ({ id: tab.k, label: tab.label }))} activeTab={statusFilter}
            onChange={status => updateFilters({ status })} />
        </div>

        <form data-testid="E3-1-3" role="search" className="event-search" onSubmit={event => {
          event.preventDefault();
          const draft = search.draft.trim();
          setSearch({ query, publicList, draft, cursor: undefined });
          updateFilters({ q: draft });
        }}>
          <Input type="search" aria-label={t("filter.searchPlaceholder")} placeholder={t("filter.searchPlaceholder")}
            value={search.draft} onChange={event => {
              const draft = event.currentTarget.value;
              setSearch(current => ({ ...current, draft }));
            }}
            onKeyDown={event => {
              if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
            }} />
          <Button type="submit" variant="secondary">{t("button.search")}</Button>
        </form>

        <details className="event-advanced-filters">
          <summary>{t("filter.more")}{activeAdvancedCount > 0 && <span className="event-filter-count">{activeAdvancedCount}</span>}<ChevronDown className="event-filter-chevron" size={ICON_SIZE.md} aria-hidden="true" /></summary>
          <div className="event-advanced-filters__body">{advancedFilters}</div>
        </details>

        {events.length > 0 && <div className="event-result-count">
          {t("resultCount", { shown: filtered.length, total: events.length })}
        </div>}
      </div>

      <div className="flex items-center justify-between flex-wrap" style={{ gap: "var(--space-2)" }}>
        <div className="flex" role="group" aria-label={t("view.label")} style={{ gap: "var(--space-1)" }}>
          {(["LIST", "CALENDAR", "MAP"] as const).map((item) => (
            <Chip data-testid="E3-0-2" key={item} selectable selected={view === item} onClick={() => setView(item)}>
              {t(`view.${item.toLowerCase()}`)}
            </Chip>
          ))}
        </div>
        {events.length > 0 && <span data-testid="E3-1-2" className="event-view-count">{t("resultCount", { shown: filtered.length, total: events.length })}</span>}
        {view === "CALENDAR" && (
          <div className="flex items-center" style={{ gap: "var(--space-2)" }}>
            <Button data-testid="E3-3-1" size="sm" dense aria-label={t("view.previousMonth")} onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))}>←</Button>
            <strong>{calendarMonth.toLocaleDateString(localeTag(), { year: "numeric", month: "long" })}</strong>
            <Button size="sm" dense aria-label={t("view.nextMonth")} onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))}>→</Button>
          </div>
        )}
      </div>

      {!loading && (nextCursor || pageCursor) && !pageError && <div>
        <p role="status">{t("discovery.partial")}</p>
        {pageCursor && <Button size="sm" variant="secondary" onClick={() => setPageCursor(undefined)}>{t("discovery.first")}</Button>}
        {nextCursor && <Button size="sm" variant="secondary" onClick={() => setPageCursor(nextCursor)}>{t("message.next")}</Button>}
      </div>}

      {/* 리스트 — 2컬럼 그리드 */}
      {loading ? <LoadingSkeleton kind="list" count={6} />
        : pageError ? <ErrorState title={t("dashboard.errorLoadEvent")} onRetry={() => { setPageCursor(undefined); setPageAttempt(value => value + 1); }} />
        : query && filtered.length === 0 ? (
        <div data-testid="E3-2.empty">
          <EmptyState title={t("empty.noResults")}
            actions={events.length ? [{ label: t("button.resetFilters"), variant: "primary", onClick: () => updateFilters(DEFAULT_FILTERS) }] : undefined} />
        </div>
      ) : events.length === 0 ? (
        <EmptyState
          icon={<CalendarDays size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />}
          title={nextCursor || pageCursor ? t("discovery.emptyPage") : t("empty.noEvents")}
          description={!nextCursor && !pageCursor && user ? t("empty.createFirst") : undefined}
          actions={!nextCursor && !pageCursor && user ? [{ label: t("button.create"), variant: "primary", href: "/event/create" }] : undefined}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<SportIcon sport="bike" size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />}
          title={t("empty.noMatch")}
          description={t("empty.adjustFilters")}
          actions={[
            { label: t("button.resetFilters"), variant: "primary" as const, onClick: () => updateFilters(DEFAULT_FILTERS) },
            ...(user ? [{ label: t("button.create"), variant: "secondary" as const, href: "/event/create" }] : []),
          ]}
        />
      ) : view === "CALENDAR" ? (
        <>
        <div data-testid="E3-3" className="event-calendar" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", border: "1px solid var(--line-soft)", borderRadius: "var(--r-md)", overflow: "hidden" }}>
          {calendarCells.slice(0, 7).map(cell => <div key={cell.date.getDay()} className="event-calendar-weekday" aria-label={cell.date.toLocaleDateString(localeTag(), { weekday: "long" })}>{cell.date.toLocaleDateString(localeTag(), { weekday: "short" })}</div>)}
          {calendarCells.map((cell) => (
            <div key={cell.date.toISOString()} aria-current={cell.date.toDateString() === new Date(now).toDateString() ? "date" : undefined} className="event-calendar-day" aria-label={cell.date.toLocaleDateString(localeTag(), { year: "numeric", month: "long", day: "numeric", weekday: "long" })} style={{ minHeight: 112, padding: "var(--space-2)", borderRight: "1px solid var(--line-soft)", borderBottom: "1px solid var(--line-soft)", opacity: cell.inMonth ? 1 : 0.45 }}>
              <Text as="div" variant="eyebrow">{cell.date.getDate()}</Text>
              {cell.events.length > 0 && <span className="event-calendar-count" aria-label={t("view.dayEventCount", { count: cell.events.length })}>{cell.events.length}</span>}
              <div className="event-calendar-cell-events flex flex-col" style={{ gap: "var(--space-1)", marginTop: "var(--space-1)" }}>
                {cell.events.map((event) => <Link key={event.id} to={`/event/${event.id}`} aria-label={event.name} title={event.name} className="event-calendar-event text-[length:var(--fs-xs)] truncate" style={{ color: displayEventStatus(event, now) === "LIVE" ? "var(--lime)" : displayEventStatus(event, now) === "OPEN" ? "var(--aqua)" : "var(--ink-3)" }}>{event.name}</Link>)}
              </div>
            </div>
          ))}
        </div>
        <section className="event-calendar-agenda" aria-label={t("view.monthEvents", { count: monthEvents.length })}>
          <Text as="h2" variant="title">{calendarMonth.toLocaleDateString(localeTag(), { year: "numeric", month: "long" })}</Text>
          <Text as="p" variant="body" tone="secondary">{t("view.monthEvents", { count: monthEvents.length })}</Text>
          {monthEvents.length ? <ul>
            {monthEvents.map(event => <li key={event.id}>
              <Link className="event-calendar-agenda-title" to={`/event/${event.id}`}>{event.name}</Link>
              <div className="event-calendar-agenda-meta">
                <time dateTime={new Date(event.startTime).toISOString()}>{new Date(event.startTime).toLocaleDateString(localeTag(), { month: "short", day: "numeric", weekday: "short" })}</time>
                <Chip>{t(STATUS_META_KEYS[displayEventStatus(event, now)].labelKey)}</Chip>
                <Link to={`/event/${event.id}`} aria-label={`${event.name} · ${t("action.viewDetails")}`}>{t("action.viewDetails")}</Link>
              </div>
            </li>)}
          </ul> : <Text as="p" variant="body" tone="secondary">{t("view.noMonthEvents")}</Text>}
        </section>
        </>
      ) : view === "MAP" ? (
        <Card padding="none" style={{ overflow: "hidden" }}>
          {mapEvents.some(({ point }) => !point) && <Text as="p" variant="body" tone="secondary" style={{ padding: "var(--space-3) var(--space-4)", margin: 0 }}>{t("view.noCoordinates", { count: mapEvents.filter(({ point }) => !point).length })}</Text>}
          <div data-testid="E3-4" style={{ height: 560 }}>
            <ErrorBoundary fallback={() => <ErrorState compact />}><Suspense fallback={<LoadingSkeleton kind="chart" />}><MapGL ref={eventMapRef} onLoad={fitCurrentMapBounds} initialViewState={mapBounds ? { bounds: mapBounds, fitBoundsOptions: { padding: 48, maxZoom: 10 } } : DEFAULT_VIEW} mapStyle={MAP_STYLE} mapboxAccessToken={getMapboxToken()} style={{ width: "100%", height: "100%" }}>
              {mapEvents.map(({ event, point }) => point && <Marker key={event.id} latitude={point[0]} longitude={point[1]} anchor="bottom"><button type="button" aria-label={event.name} onClick={(click) => { click.stopPropagation(); setMapEventId(event.id); }} style={{ border: 0, background: "var(--lime)", color: "var(--primary-fg)", borderRadius: "50%", width: 32, height: 32, cursor: "pointer" }}><SportIcon sport="bike" size={ICON_SIZE.md} /></button></Marker>)}
              {(() => { const selected = mapEvents.find(({ event }) => event.id === mapEventId); return selected?.point ? <Popup closeOnClick={false} latitude={selected.point[0]} longitude={selected.point[1]} onClose={() => setMapEventId(null)} maxWidth="min(320px, calc(100% - var(--space-4)))" style={{ minWidth: 180 }} offset={36}><div style={{ minWidth: 0, overflowWrap: "anywhere" }}><strong>{selected.event.name}</strong><div style={{ color: "var(--ink-3)", margin: "var(--space-1) 0" }}>{selected.event.meetLocation || selected.event.region || t("view.routeStart")}</div><Link data-testid="E3-4-1" to={`/event/${selected.event.id}`}>{t("action.viewDetails")} →</Link></div></Popup> : null; })()}
            </MapGL></Suspense></ErrorBoundary>
          </div>
        </Card>
      ) : (
        <div data-testid="E3-2"
          className="event-grid"
          style={{
            display: "grid",
            gridTemplateColumns: tablet ? "minmax(0, 1fr)" : "repeat(2, 1fr)",
            gap: "var(--space-3)",
          }}
        >
          {filtered.map((e) => (
            <EventCard
              key={e.id}
              event={e}
              now={now}
              isMine={currentParticipation?.unknown.has(e.id) ? undefined : currentParticipation?.ids.has(e.id)}
              mapImageUrl={e.courseId ? courseThumbs[e.courseId] : undefined}
              polyline={(e.courseId ? coursePolylines[e.courseId] : undefined) ?? e.inlinePolyline}
              t={t}
            />
          ))}
        </div>
      )}
      </>}

      <style>{`
        .explore-events-surface [data-testid="E3-4"] .mapboxgl-map { font-family: inherit; }
        .explore-events-surface [data-testid="E3-4"] .mapboxgl-popup-content { font-family: inherit; font-size: var(--ft-body-size); line-height: var(--ft-body-line-height); padding: var(--space-4) var(--space-7) var(--space-4) var(--space-4); border-radius: var(--r-md); }
        .explore-events-surface [data-testid="E3-4"] .mapboxgl-popup-close-button { width: var(--space-6); height: var(--space-6); padding: 0; display: grid; place-items: center; font: inherit; color: var(--ink-2); border-radius: var(--r-sm); }
        .event-calendar-agenda, .event-calendar-count { display: none; }
        .event-mobile-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding-block: 0 var(--space-2); }
        .event-mobile-heading h1 { margin: 0; }
        .event-mobile-heading p { margin: var(--space-1) 0 0; color: var(--ink-2); font-size: var(--fs-xs); }
        .event-mobile-heading a { flex-shrink: 0; }
        .event-filter-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); padding-top: var(--space-1); }
        .event-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2); flex: 1 1 16rem; min-width: 0; }
        .event-card__title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; overflow: hidden; line-height: 1.35; }
        .event-status-filters { min-width: 0; }
        .event-advanced-filters { position: relative; margin-left: auto; }
        .event-advanced-filters[open] { flex-basis: 100%; order: 1; }
        .event-advanced-filters summary { display: flex; align-items: center; gap: var(--space-1); min-height: 40px; padding: 0 var(--space-2); border: 1px solid var(--line-soft); border-radius: var(--r-md); color: var(--ink-1); font-size: var(--fs-xs); cursor: pointer; list-style: none; }
        .event-advanced-filters summary::-webkit-details-marker { display: none; }
        .event-filter-count { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 var(--space-1); border-radius: 999px; background: var(--accent-soft-bg); color: var(--accent); font-family: var(--font-mono); }
        .event-advanced-filters__body { display: flex; flex-wrap: wrap; gap: var(--space-2); padding: var(--space-3) 0; }
        .event-type-filters, .event-date-filters { display: flex; flex-wrap: wrap; gap: var(--space-1); }
        .event-result-count, .event-view-count { color: var(--ink-3); font: var(--fs-xs) var(--font-mono); }
        .event-result-count { margin-left: 0; }
        .event-view-count { display: none; }
        @media (max-width: 900px) {
          .event-grid { grid-template-columns: 1fr !important; }
        }
        @media (max-width: 900px) {
          .explore-events-surface .event-mobile-heading { flex-direction: column; align-items: stretch; gap: var(--space-3); }
          .explore-events-surface .event-mobile-heading > a { align-self: flex-start; }
          .event-summary { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
          .event-summary > div { padding: var(--space-2) !important; gap: var(--space-1) !important; }
          .event-summary__sub { display: none; }
          .event-filter-toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2); }
          .event-search { grid-column: 1 / -1; grid-row: 2; }
          .event-advanced-filters { margin-left: 0; }
          .event-advanced-filters[open] { grid-column: 1 / -1; }
          .event-advanced-filters__body select { width: 100%; }
          .event-result-count { display: none; }
          .event-view-count { display: inline; margin-left: auto; }
        }
        @media (max-width: 36rem) {
          .event-filter-toolbar { grid-template-columns: minmax(0, 1fr); }
          .event-advanced-filters { justify-self: start; }
          .explore-events-surface .event-summary > div { padding: var(--space-2) !important; }
          .explore-events-surface .event-summary > div > span { display: none; }
          .explore-events-surface .event-summary .ds-text--eyebrow { word-break: normal !important; overflow-wrap: normal; hyphens: none; min-height: calc(var(--ft-body-size) * 2.8); line-height: 1.4; }
        }
        @media (max-width: 767px) {
          .event-card { grid-template-columns: minmax(0, 1fr) !important; }
          .event-card__cover { min-height: 128px !important; height: 128px; }
          .event-card__content { padding: var(--space-3) !important; }
          .explore-events-surface .event-calendar { width: 100%; min-width: 0; grid-template-columns: repeat(7, minmax(0, 1fr)) !important; }
          .explore-events-surface .event-calendar-weekday { min-width: 0; padding: var(--space-2) var(--space-0-5); }
          .explore-events-surface .event-calendar-day { min-width: 0; min-height: calc(var(--space-4) * 4) !important; padding: var(--space-1) !important; }
          .explore-events-surface .event-calendar-cell-events { display: none; }
          .explore-events-surface .event-calendar-count { display: inline-flex; justify-content: center; min-width: var(--space-4); margin-top: var(--space-1); padding: 0 var(--space-0-5); border-radius: var(--r-xs); background: var(--accent-soft-bg); color: var(--accent); font-size: var(--ft-body-size); }
          .explore-events-surface .event-calendar-agenda { display: block; }
          .event-calendar-agenda h2, .event-calendar-agenda p { margin: 0 0 var(--space-2); }
          .event-calendar-agenda ul { list-style: none; padding: 0; margin: 0; }
          .event-calendar-agenda li { padding: var(--space-3) 0; border-top: 1px solid var(--line-soft); }
          .event-calendar-agenda-title { display: block; overflow-wrap: anywhere; font-size: var(--ft-subtitle-size); color: var(--ink-0); font-weight: 600; }
          .event-calendar-agenda-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-2); font-size: var(--ft-body-size); color: var(--ink-2); }
          .explore-events-surface [data-testid="E3-4"] { height: min(60dvh, calc(var(--space-8) * 8)) !important; }
          .explore-events-surface .event-calendar-event { display: block; min-width: 0; max-width: 100%; padding: var(--space-0-5); border-radius: var(--r-xs); background: var(--bg-2); }
        }
      `}</style>
    </div>
  );
}

const COVER_BG: Record<DisplayEventStatus | "DEFAULT", string> = {
  LIVE: "linear-gradient(135deg, color-mix(in oklch, var(--lime) 35%, var(--bg-2)), color-mix(in oklch, var(--lime) 8%, var(--bg-2)))",
  OPEN: "linear-gradient(135deg, color-mix(in oklch, var(--aqua) 35%, var(--bg-2)), color-mix(in oklch, var(--aqua) 8%, var(--bg-2)))",
  FINISHED: "linear-gradient(135deg, color-mix(in oklch, var(--ink-3) 25%, var(--bg-2)), color-mix(in oklch, var(--ink-3) 6%, var(--bg-2)))",
  PAST: "linear-gradient(135deg, color-mix(in oklch, var(--ink-3) 25%, var(--bg-2)), color-mix(in oklch, var(--ink-3) 6%, var(--bg-2)))",
  CANCELLED: "linear-gradient(135deg, color-mix(in oklch, var(--rose) 25%, var(--bg-2)), color-mix(in oklch, var(--rose) 6%, var(--bg-2)))",
  DRAFT: "linear-gradient(135deg, color-mix(in oklch, var(--amber) 25%, var(--bg-2)), color-mix(in oklch, var(--amber) 6%, var(--bg-2)))",
  UNKNOWN: "var(--bg-2)",
  DEFAULT: "var(--bg-2)",
};

/** Mapbox Static Images API URL — CF가 생성하는 mapImageUrl과 동일 스타일 */
function buildMapboxStaticUrl(polyline: string): string | null {
  const mapboxToken = getMapboxToken();
  if (!mapboxToken || !polyline) return null;
  try {
    const encoded = encodeURIComponent(polyline);
    return (
      `https://api.mapbox.com/styles/v1/mapbox/outdoors-v12/static/` +
      `path-3+FC5200-0.8(${encoded})/auto/400x288@2x` +
      `?access_token=${mapboxToken}&padding=40`
    );
  } catch {
    return null;
  }
}

function MapThumbnail({ polyline, accent }: { polyline: string; accent: string }) {
  // viewBox 200x144에 polyline 정규화
  const points = decodeTrack(polyline);
  if (points.length < 2) return null;
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const W = 200;
  const H = 144;
  const PAD = 14;
  const dLat = Math.max(1e-6, maxLat - minLat);
  const dLng = Math.max(1e-6, maxLng - minLng);
  // 위도 1도 ≈ 111km, 경도 1도 ≈ 111km × cos(lat) — 한국 중부 ≈ cos(37°) ≈ 0.8
  const aspect = (dLng * Math.cos((minLat + maxLat) / 2 * Math.PI / 180)) / dLat;
  const targetAspect = (W - PAD * 2) / (H - PAD * 2);
  let scaleX: number, scaleY: number;
  if (aspect > targetAspect) {
    scaleX = (W - PAD * 2) / dLng;
    scaleY = scaleX / Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
  } else {
    scaleY = (H - PAD * 2) / dLat;
    scaleX = scaleY * Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
  }
  const offsetX = (W - dLng * scaleX) / 2;
  const offsetY = (H - dLat * scaleY) / 2;
  const project = ([lat, lng]: [number, number]): [number, number] => [
    offsetX + (lng - minLng) * scaleX,
    H - (offsetY + (lat - minLat) * scaleY),
  ];
  // 샘플링 — 200pt 이상이면 등간격 down-sample
  const step = points.length > 200 ? Math.ceil(points.length / 200) : 1;
  const sampled: [number, number][] = [];
  for (let i = 0; i < points.length; i += step) sampled.push(project(points[i]!));
  const lastProjected = project(points[points.length - 1]!);
  const lastSampled = sampled[sampled.length - 1];
  if (!lastSampled || lastSampled[0] !== lastProjected[0] || lastSampled[1] !== lastProjected[1]) {
    sampled.push(lastProjected);
  }
  const d = sampled.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const start = sampled[0]!;
  const end = sampled[sampled.length - 1]!;
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${W} ${H}`}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
      preserveAspectRatio="none"
    >
      {/* 그리드 패턴 */}
      <defs>
        <pattern id="gridPat" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 L 0 0 0 20" fill="none" stroke="var(--grid-soft)" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="url(#gridPat)" />
      {/* 케이싱 */}
      <path d={d} stroke="color-mix(in srgb, var(--bg-0) 60%, transparent)" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {/* 메인 */}
      <path d={d} stroke={accent} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {/* Start/End */}
      <circle cx={start[0]} cy={start[1]} r="3" fill={accent} stroke="var(--primary-fg)" strokeWidth="1" />
      <circle cx={end[0]} cy={end[1]} r="3" fill="#fff" stroke="var(--primary-fg)" strokeWidth="1" />
    </svg>
  );
}

function CoverIllustration() {
  return (
    <svg
      aria-hidden="true"
      role="presentation"
      viewBox="0 0 200 144"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0.42 }}
      preserveAspectRatio="none"
    >
      <path d="M0 110 Q 30 95, 60 100 T 120 82 T 180 62 L 200 52 L 200 144 L 0 144 Z" fill="#000" opacity="0.22" />
      <path d="M0 88 Q 30 78, 60 80 T 130 58 T 200 42" stroke="#fff" strokeOpacity="0.7" strokeWidth="1.5" fill="none" strokeDasharray="2,3" />
      <circle cx="30" cy="88" r="3" fill="#fff" />
      <circle cx="170" cy="50" r="3" fill="#fff" />
    </svg>
  );
}

function EventCard({
  event,
  now,
  isMine,
  polyline,
  mapImageUrl,
  t,
}: {
  event: EventInfo;
  now: number;
  isMine?: boolean;
  polyline?: string;
  mapImageUrl?: string;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const displayStatus = displayEventStatus(event, now);
  const metaRaw = STATUS_META_KEYS[displayStatus] ?? STATUS_META_KEYS.UNKNOWN;
  const meta = { label: t(metaRaw.labelKey), color: metaRaw.color, chip: metaRaw.chip };
  const { date, time } = formatDateTime(event.startTime);
  const dDayLabel = (displayStatus === "OPEN" || displayStatus === "LIVE") ? dDay(event.startTime, now) : "";
  const fillPct =
    event.maxParticipants && event.registered != null
      ? Math.round((event.registered / event.maxParticipants) * 100)
      : null;
  const isFinished = displayStatus === "FINISHED" || displayStatus === "PAST";
  const isLive = event.status === "LIVE";
  const imageUrl = mapImageUrl || (polyline ? buildMapboxStaticUrl(polyline) : null);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const usableImageUrl = imageUrl && imageUrl !== failedImageUrl ? imageUrl : null;
  const hasRouteVisual = Boolean(usableImageUrl || polyline);
  const startDate = new Date(event.startTime);

  return (
    <Link data-testid="E3-2-1" to={`/event/${event.id}`} className="block" style={{ color: "inherit", textDecoration: "none" }}>
      <Card data-testid={isMine ? "E3-2-2" : undefined} variant="bare" padding="none" className="event-card" style={{
        padding: 0,
        overflow: "hidden",
        display: "grid",
        gridTemplateColumns: "200px 1fr",
        gap: 0,
        opacity: isFinished ? 0.72 : 1,
        transition: "opacity .15s",
        borderColor: isMine ? "color-mix(in oklch, var(--lime) 30%, var(--line-soft))" : undefined,
      }}>
      {/* 커버: 1) CF mapImageUrl 2) Mapbox Static API (실시간) 3) SVG 폴백 4) 일러스트 */}
      <div className="event-card__cover" style={{ position: "relative", background: COVER_BG[displayStatus] ?? COVER_BG.DEFAULT, minHeight: 144 }}>
        {(() => {
          if (usableImageUrl) {
            return (
              <>
                <CoverIllustration />
                <img
                  src={storageDisplayUrl(usableImageUrl)}
                  alt=""
                  loading="lazy"
                  onError={() => setFailedImageUrl(usableImageUrl)}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    opacity: 0.92,
                  }}
                />
              </>
            );
          }
          if (polyline) {
            return (
              <MapThumbnail
                polyline={polyline}
                accent={
                  displayStatus === "LIVE"
                    ? "var(--lime)"
                    : displayStatus === "OPEN"
                      ? "var(--aqua)"
                      : isFinished
                        ? "var(--ink-3)"
                        : "var(--lime)"
                }
              />
            );
          }
          return <CoverIllustration />;
        })()}
        <div style={{ position: "absolute", top: 10, left: 10, display: "flex", gap: "var(--space-1-5)" }}>
          <span
            style={{
              fontSize: "var(--ft-body-size)",
              fontFamily: "var(--font-mono)",
              padding: "3px 7px",
              background: "color-mix(in srgb, var(--bg-0) 55%, transparent)",
              color: "var(--ink-0)",
              borderRadius: "var(--r-xs)",
              fontWeight: 500,
              display: "inline-flex",
              alignItems: "center",
              gap: 'var(--space-1)',
            }}
          >
            <span aria-hidden="true">{typeIcon(event.type)}</span> {t(typeLabelKey(event.type))}
          </span>
        </div>
        {isLive && (
          <div
            style={{
              position: "absolute",
              top: 10,
              right: 10,
              display: "flex",
              alignItems: "center",
              gap: "var(--space-1)",
              background: "var(--lime)",
              color: "var(--primary-fg)",
              padding: "3px 7px",
              borderRadius: "var(--r-xs)",
              fontSize: "var(--ft-body-size)",
              fontWeight: 700,
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--primary-fg)", animation: "rd-pulse 1s infinite" }} />
            LIVE
          </div>
        )}
        {event.region && (
          <div
            style={{
              position: "absolute",
              bottom: 10,
              left: 10,
              fontSize: "var(--ft-body-size)",
              color: "var(--ink-0)",
              background: "color-mix(in srgb, var(--bg-0) 55%, transparent)",
              padding: "3px 7px",
              borderRadius: "var(--r-xs)",
              fontFamily: "var(--font-mono)",
            }}
          >
            {event.region}
          </div>
        )}
        {!hasRouteVisual && event.startTime > 0 && <div aria-hidden="true" style={{ position: "absolute", right: "var(--space-3)", bottom: "var(--space-2)", display: "flex", flexDirection: "column", alignItems: "flex-end", color: "var(--ink-1)" }}>
          <span style={{ fontSize: "var(--ft-body-size)" }}>{t("cover.startDate")}</span>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--fs-2xl)", fontWeight: 600, letterSpacing: "-0.04em", lineHeight: 1 }}>{String(startDate.getMonth() + 1).padStart(2, "0")}.{String(startDate.getDate()).padStart(2, "0")}</span>
        </div>}
      </div>

      {/* 콘텐츠 */}
      <div className="event-card__content" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: "var(--space-2)", minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-2)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              className="event-card__title"
              style={{ fontSize: "var(--fs-lg)", fontWeight: 650, color: "var(--ink-0)", letterSpacing: "-0.01em", marginBottom: 'var(--space-1)' }}
            >
              {event.name}
            </div>
            <div
              className="flex items-center"
              style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)", gap: "var(--space-1-5)" }}
            >
              <CalendarDays size={ICON_SIZE.sm} aria-hidden="true" />
              <span style={{ fontFamily: "var(--font-mono)" }}>
                {date}
                {time && ` · ${time}`}
              </span>
            </div>
          </div>
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <Chip
              style={{
                fontSize: "var(--ft-body-size)",
                color: meta.color,
                borderColor: meta.chip ? `color-mix(in oklch, ${meta.color} 40%, var(--line-soft))` : "var(--line-soft)",
                whiteSpace: "nowrap",
              }}
            >
              {meta.label}
            </Chip>
            {dDayLabel && (
              <div style={{ fontSize: "var(--ft-body-size)", fontFamily: "var(--font-mono)", color: "var(--ink-2)", marginTop: 'var(--space-1)' }}>
                {dDayLabel}
              </div>
            )}
          </div>
        </div>

        {(event.seriesId || event.difficulty || event.viewerCount != null || event.followerCount != null) && <div className="flex flex-wrap" style={{ gap: "var(--space-1)" }}>
          {event.seriesId && <Chip style={{ fontSize: "var(--ft-body-size)" }}>{t("series.round", { round: event.round ?? 1 })}</Chip>}
          {event.difficulty && <Chip style={{ fontSize: "var(--ft-body-size)" }}>{t(`difficulty.${event.difficulty.toLowerCase()}`)}</Chip>}
          {event.viewerCount != null && <Chip style={{ fontSize: "var(--ft-body-size)" }}><Eye size={ICON_SIZE.sm} aria-hidden="true" /> {t("viewer.count", { count: event.viewerCount })}</Chip>}
          {event.followerCount != null && <Chip style={{ fontSize: "var(--ft-body-size)" }}><Bell size={ICON_SIZE.sm} aria-hidden="true" /> {t("follow.count", { count: event.followerCount })}</Chip>}
        </div>}

        {/* 메트릭 행 — 데이터 있을 때만 */}
        {(event.distance != null || event.elevationGain != null || event.maxParticipants != null) && (
          <div style={{ display: "flex", gap: 'var(--space-6)', fontSize: "var(--ft-body-size)", color: "var(--ink-2)", flexWrap: "wrap" }}>
            {event.distance != null && (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)" }}>
                <SportIcon sport="bike" size={ICON_SIZE.sm} />
                <span style={{ fontFamily: "var(--font-mono)" }}>{event.distance.toFixed(1)} km</span>
              </div>
            )}
            {event.elevationGain != null && (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)" }}>
                <Mountain size={ICON_SIZE.sm} aria-hidden="true" />
                <span style={{ fontFamily: "var(--font-mono)" }}>↑ {event.elevationGain}m</span>
              </div>
            )}
            {event.maxParticipants != null && (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)" }}>
                <Users size={ICON_SIZE.sm} aria-hidden="true" />
                <span style={{ fontFamily: "var(--font-mono)" }}>
                  {event.registered ?? "—"}
                  <span style={{ color: "var(--ink-3)" }}>/{event.maxParticipants === 0 ? t("capacity.unlimited") : event.maxParticipants}</span>
                </span>
              </div>
            )}
          </div>
        )}

        {fillPct != null && displayStatus === "OPEN" && (
          <div>
            <div style={{ height: 3, background: "var(--bg-3)", borderRadius: "var(--r-xs)", overflow: "hidden" }}>
              <div
                style={{
                  width: `${Math.min(fillPct, 100)}%`,
                  height: "100%",
                  background: fillPct > 80 ? "var(--amber)" : "var(--lime)",
                }}
              />
            </div>
            <div style={{ fontSize: "var(--ft-body-size)", color: "var(--ink-3)", marginTop: 'var(--space-1)', fontFamily: "var(--font-mono)" }}>
              {t("fillRate", { pct: fillPct })}{fillPct > 80 ? ` · ${t("closingSoon")}` : ""}
            </div>
          </div>
        )}
      </div>
      </Card>
    </Link>
  );
}
