import "../features/courses/course-review.css";
import InfoTip from "../components/InfoTip";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { COURSE_SPORT_CHOICES, courseSportsForChoice, type CourseSportChoice } from "../features/courses/courseSports";
import { localeTag } from "../utils/localeDate";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { firestore, functions } from "../services/firebase";
import { track, trackActivationStep } from "../services/analytics";
import { logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import RouteMap from "../components/RouteMap";
import ElevationChart from "../components/ElevationChart";
import { EmptyState, Resolvable } from "../components/redesign";
import { Alert, Button, Card, Field, Input, buttonClass, Textarea, Switch } from "../theme/components";
import { useUnsavedChangesGuard } from "../hooks/useUnsavedChangesGuard";
import RouteBuilderMap from "../components/course/RouteBuilderMap";
import { MAX_BUILDER_WAYPOINTS, tryAddWaypoint, undoWaypoint, type Waypoint } from "../features/courseBuilder/routeBuilder";
import {
  COURSE_BUILDER_ENABLED,
  CourseRoutingError,
  requestCourseRoute,
  routeHasElevation,
  type CourseRoutingProfile,
  type CourseRoutingResult,
} from "../services/courseRouting";
import { downloadGpx, routeToGpx } from "../utils/routeGpx";
import {
  buildElevationProfile,
  computeStatsFromStreams,
  computeTrackStats,
  parseGpx,
  parseGpxName,
  toElevationChartData,
  type ParsedGpx,
} from "../features/courseEngine";

/** Keep one radio tab stop; arrow keys select without toggling an active choice off. */
function handleCourseRadioKey(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]:not(:disabled)'));
  const active = (event.target as HTMLElement).closest<HTMLButtonElement>('button[role="radio"]');
  const index = active ? controls.indexOf(active) : -1;
  if (index < 0 || !controls.length) return;
  event.preventDefault();
  event.stopPropagation();
  const target = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1
    : (index + (["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) + controls.length) % controls.length;
  controls[target]!.focus();
  if (controls[target]!.getAttribute("aria-checked") !== "true") controls[target]!.click();
}

// ── Types ────────────────────────────────────────────────────────────

interface ActivityItem {
  id: string;
  description: string;
  startTime: number;
  summary: {
    distance: number;
    ridingTimeMillis: number;
    elevationGain: number;
  };
  thumbnailTrack: string;
}

interface StreamData {
  latlng?: [number, number][];
  altitude?: number[];
  distance?: number[];
  time?: number[];
}

type CreateMode = "activity" | "section" | "gpx" | "builder";

/** 라우팅 제공자가 프로필별 경로를 주지 못하는 동안 쓰는 고정값. */
const BUILDER_ROUTING_PROFILE: CourseRoutingProfile = "road";

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * 활동 스트림(고도·누적거리 배열)의 통계를 화면 표시 형태로 옮긴다.
 * 계산 자체는 코스엔진이 담당하므로 GPX·이벤트 상세와 같은 기준을 쓴다.
 */
function computeStats(
  altitude: number[],
  distance: number[],
): { distance: number; elevationGain: number; avgGrade: number; maxGrade: number } {
  const stats = computeStatsFromStreams(altitude, distance);
  return {
    distance: stats.distanceM,
    elevationGain: stats.elevationGainM,
    avgGrade: stats.avgGradePct,
    maxGrade: stats.maxGradePct,
  };
}

function StatsPanel({ stats, hideGrades = false }: { stats: ReturnType<typeof computeStats>; hideGrades?: boolean }) {
  const { t } = useTranslation("course");
  return (
    <div className={`grid grid-cols-2 ${hideGrades ? "" : "sm:grid-cols-4"} gap-y-4 gap-x-6`}>
      <div className="border-l-2 border-[var(--lime)] pl-3">
        <div className="text-[length:var(--fs-xs)] text-[var(--ink-2)]">{t("distance")}</div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {(stats.distance / 1000).toFixed(2)} <span className="text-[length:var(--fs-sm)] font-normal text-[var(--ink-2)]">km</span>
        </div>
      </div>
      <div className="border-l-2 border-[var(--lime)] pl-3">
        <div className="text-[length:var(--fs-xs)] text-[var(--ink-2)]">{t("elevationGainShort")}</div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {stats.elevationGain} <span className="text-[length:var(--fs-sm)] font-normal text-[var(--ink-2)]">m</span>
        </div>
      </div>
      {!hideGrades && <div className="border-l-2 border-[var(--line)] pl-3">
        <div className="text-[length:var(--fs-xs)] text-[var(--ink-2)]">{t("averageGrade")}</div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {stats.avgGrade} <span className="text-[length:var(--fs-sm)] font-normal text-[var(--ink-2)]">%</span>
        </div>
      </div>}
      {!hideGrades && <div className="border-l-2 border-[var(--line)] pl-3">
        <div className="text-[length:var(--fs-xs)] text-[var(--ink-2)]">{t("maxGrade")}</div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {stats.maxGrade} <span className="text-[length:var(--fs-sm)] font-normal text-[var(--ink-2)]">%</span>
        </div>
      </div>}
    </div>
  );
}

// ── Main Component ───────────────────────────────────────────────────

export default function CreateCoursePage() {
  const { t } = useTranslation("course");
  const { t: tActivity } = useTranslation("activity");
  const { user, loading: authLoading, signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activityId = searchParams.get("activityId");
  const modeParam = searchParams.get("mode");

  // Determine initial mode
  const initialMode: CreateMode = modeParam === "section"
    ? "section"
    : modeParam === "gpx"
      ? "gpx"
      : modeParam === "builder" && COURSE_BUILDER_ENABLED
        ? "builder"
        : activityId
          ? "activity"
          : "gpx";

  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [builderPoints, setBuilderPoints] = useState<Waypoint[]>([]);
  const builderPointsRef = useRef<Waypoint[]>([]);
  const [builderRoute, setBuilderRoute] = useState<CourseRoutingResult | null>(null);
  const [routing, setRouting] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [avoidHighways, setAvoidHighways] = useState(true);
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const routeRequestRef = useRef(0);

  // Activity streams
  const [selectedActivity, setSelectedActivity] = useState<ActivityItem | null>(null);
  const [streams, setStreams] = useState<StreamData | null>(null);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  // 불러오기 실패(GPS 없음이 아님)일 때만 오류 문구를 눌러 다시 불러온다. 늦은 응답은 최신 요청만 반영한다.
  const [streamRetryable, setStreamRetryable] = useState(false);
  const streamLoadGenRef = useRef(0);

  // Range selection (section mode)
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // GPX upload
  const [gpxXml, setGpxXml] = useState<string | null>(null);
  const [gpxFileName, setGpxFileName] = useState<string>("");
  const [gpxLatlng, setGpxLatlng] = useState<[number, number][] | null>(null);
  const [gpxParsed, setGpxParsed] = useState<ParsedGpx | null>(null);

  // Form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  // 노면/난이도 — 생성 시 입력(기존엔 편집 후에만 설정 가능했음, #489). 빈 값 허용.
  const [surface, setSurface] = useState<"" | "paved" | "gravel" | "mixed">("");
  // 종목 태그(#2230) — 기본 "둘 다"(칸 없음). 한 종목에만 맞는 코스일 때만 고른다.
  const [sportChoice, setSportChoice] = useState<CourseSportChoice>("both");
  const [difficulty, setDifficulty] = useState<number | null>(null);

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdCourseId, setCreatedCourseId] = useState<string | null>(null);

  // ── Load activity streams ──
  const loadActivityStreams = useCallback(async (aid: string) => {
    const gen = ++streamLoadGenRef.current;
    const isCurrent = () => gen === streamLoadGenRef.current;
    setLoadingStreams(true);
    setStreams(null);
    setStreamError(null);
    setStreamRetryable(false);

    try {
      const actDoc = await getDoc(doc(firestore, "activities", aid));
      if (!isCurrent()) return;
      if (actDoc.exists()) {
        const d = actDoc.data();
        setSelectedActivity({
          id: actDoc.id,
          description: d.description ?? tActivity("noName"),
          startTime: d.startTime ?? d.createdAt ?? Date.now(),
          summary: d.summary ?? { distance: 0, ridingTimeMillis: 0, elevationGain: 0 },
          thumbnailTrack: d.thumbnailTrack ?? "",
        });
      }

      let data: StreamData | null = null;
      const stravaId = aid.startsWith("strava_")
        ? parseInt(aid.replace("strava_", ""), 10)
        : null;

      if (stravaId) {
        const fn = httpsCallable(functions, "stravaGetActivityStreams");
        const result = await fn({ stravaActivityId: stravaId });
        data = result.data as StreamData;
      } else {
        const fn = httpsCallable(functions, "getActivityStreamsForSegment");
        const result = await fn({ activityId: aid });
        data = result.data as StreamData;
      }

      if (!isCurrent()) return;
      if (!data?.latlng || data.latlng.length === 0) {
        setStreamError(t("error.noStreamData"));
        return;
      }

      setStreams(data);
      setRangeStart(0);
      setRangeEnd(data.latlng.length - 1);
    } catch (err: unknown) {
      logClientError("CreateCoursePage.loadStreams", err, { activityId: aid });
      if (!isCurrent()) return;
      const fbErr = err as { code?: string; message?: string };
      setStreamError(t("error.streamLoadFailed", { message: fbErr.message ?? String(err) }));
      setStreamRetryable(true);
    } finally {
      if (isCurrent()) setLoadingStreams(false);
    }
  }, [t, tActivity]);

  // 계정이 바뀌면 이전 계정으로 나간 불러오기 결과를 버린다.
  useEffect(() => { streamLoadGenRef.current += 1; }, [user?.uid]);

  useEffect(() => {
    if (!user || !activityId || mode === "gpx" || mode === "builder") return;
    if (selectedActivity?.id === activityId && streams?.latlng?.length) return;
    loadActivityStreams(activityId);
  }, [user, activityId, mode, selectedActivity?.id, streams?.latlng?.length, loadActivityStreams]);

  // ── Keyboard arrows for range (section mode) ──
  useEffect(() => {
    if (mode !== "section" || createdCourseId || !streams?.latlng) return;
    const maxIdx = streams.latlng.length - 1;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      e.preventDefault();
      const delta = e.key === "ArrowLeft" ? -1 : 1;

      if (e.shiftKey) {
        setRangeEnd((prev) => Math.max(0, Math.min(maxIdx, prev + delta)));
      } else {
        setRangeStart((prev) => Math.max(0, Math.min(maxIdx, prev + delta)));
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mode, createdCourseId, streams]);

  // ── GPX file handler ──
  const handleGpxFile = (file: File) => {
    setGpxFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const xml = reader.result as string;
      setGpxXml(xml);

      // 파싱은 코스엔진이 담당한다. 이벤트 상세와 같은 파서를 쓰므로 두 화면의 거리·고도 값이
      // 어긋나지 않고, `<ele>` 결손 여부(hasElevation)도 함께 받는다.
      try {
        const parsed = parseGpx(xml);
        setGpxLatlng(parsed.latlng);
        setGpxParsed(parsed);

        const gpxName = parseGpxName(xml);
        if (gpxName && !name) setName(gpxName);
      } catch (err) {
        // preview 실패해도 업로드는 가능
        logClientError("CreateCoursePage.parseGpx", err, { fileName: file.name });
      }
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.name.endsWith(".gpx")) {
      handleGpxFile(file);
    }
  };

  // ── Computed ──
  const lowIdx = Math.min(rangeStart, rangeEnd);
  const highIdx = Math.max(rangeStart, rangeEnd);

  const sectionStats = useMemo(() => {
    if (mode !== "section" || !streams?.altitude || !streams?.distance) return null;
    if (lowIdx === highIdx) return null;
    const altSlice = streams.altitude.slice(lowIdx, highIdx + 1);
    const distSlice = streams.distance.slice(lowIdx, highIdx + 1);
    return computeStats(altSlice, distSlice);
  }, [mode, streams, lowIdx, highIdx]);

  // GPX 통계는 엔진이 계산한 값을 화면 표시 형태로만 옮긴다.
  const gpxStats = useMemo(() => gpxParsed ? {
    distance: gpxParsed.stats.distanceM,
    elevationGain: gpxParsed.stats.elevationGainM,
    avgGrade: gpxParsed.stats.avgGradePct,
    maxGrade: gpxParsed.stats.maxGradePct,
  } : null, [gpxParsed]);

  const activityStats = useMemo(() => {
    if (mode !== "activity" || !streams?.altitude || !streams?.distance) return null;
    return computeStats(streams.altitude, streams.distance);
  }, [mode, streams]);

  // 고도가 실제로 들어 있는가 — 저장 가능 여부와 경사 통계 노출을 함께 결정한다.
  const builderRouteHasElevation = useMemo(
    () => (builderRoute ? routeHasElevation(builderRoute) : false),
    [builderRoute],
  );

  const builderStats = useMemo(() => {
    if (!builderRoute) return null;
    // 거리·획득고도는 라우팅 제공자 값을 그대로 쓴다(재계산 값과 섞으면 표시가 어긋난다).
    // 경사는 고도 표본이 있을 때만 계산한다.
    const base = {
      distance: Math.round(builderRoute.distanceM),
      elevationGain: Math.round(builderRoute.ascentM ?? 0),
      avgGrade: 0,
      maxGrade: 0,
    };
    if (!builderRouteHasElevation) return base;
    const points = builderRoute.geometry.coordinates.map(([lon, lat, ele]) => ({ lat, lon, ele: ele ?? 0 }));
    const stats = computeTrackStats(points);
    return { ...base, avgGrade: stats.avgGradePct, maxGrade: stats.maxGradePct };
  }, [builderRoute, builderRouteHasElevation]);

  // 빌더 고도 프로필 — 봉우리를 보존해 축약한다.
  const builderProfileData = useMemo(() => {
    if (!builderRoute || !builderRouteHasElevation) return [];
    const points = builderRoute.geometry.coordinates.map(([lon, lat, ele]) => ({ lat, lon, ele: ele ?? 0 }));
    return toElevationChartData(buildElevationProfile(points));
  }, [builderRoute, builderRouteHasElevation]);
  const currentStats = mode === "section"
    ? sectionStats
    : mode === "activity"
      ? activityStats
      : mode === "builder"
        ? builderStats
        : gpxStats;

  const elevationData = useMemo(() => {
    const alt = streams?.altitude;
    const dist = streams?.distance;
    if (!alt || !dist) return [];
    return alt.map((elev, i) => ({ distance: dist[i] ?? 0, elevation: elev }));
  }, [streams]);

  const markerPosition = useMemo<[number, number] | null>(() => {
    if (hoverIndex == null || !streams?.latlng) return null;
    return streams.latlng[hoverIndex] ?? null;
  }, [hoverIndex, streams]);

  const rangeValidation = useMemo(() => {
    const errors: string[] = [];
    if (mode === "section" && streams?.latlng) {
      const pointCount = highIdx - lowIdx + 1;
      if (pointCount < 10) errors.push(t("creation.pointsNeeded", { count: pointCount }));
      if (sectionStats && sectionStats.distance < 100) {
        errors.push(t("creation.distanceNeeded", { distance: sectionStats.distance }));
      }
    }
    return errors;
  }, [mode, streams, lowIdx, highIdx, sectionStats, t]);

  const isFormValid = name.length >= 2 && name.length <= 50 && rangeValidation.length === 0;
  const rangeChanged = streams?.latlng ? rangeStart !== 0 || rangeEnd !== streams.latlng.length - 1 : false;
  const isDirty = !createdCourseId && (
    mode !== initialMode || builderPoints.length > 0 || !avoidHighways ||
    Boolean(name.trim()) ||
    Boolean(description.trim()) ||
    Boolean(surface) ||
    sportChoice !== "both" ||
    difficulty !== null ||
    Boolean(gpxXml) ||
    rangeChanged
  );
  const { requestLeave, guardDialog } = useUnsavedChangesGuard({
    dirty: isDirty && !submitting,
    title: t("unsaved.title"),
    message: t("unsaved.message"),
    stayLabel: t("unsaved.stay"),
    leaveLabel: t("unsaved.leave"),
  });
  const leavePage = () => requestLeave(() => navigate(-1));

  const calculateBuilderRoute = async () => {
    const requiredPoints = 2;
    if (builderPoints.length < requiredPoints) return;
    const requestId = ++routeRequestRef.current;
    setRouting(true); setBuilderError(null);
    try {
      const route = await requestCourseRoute(functions, {
        waypoints: builderPoints.map(({ lat, lng }) => ({ lat, lon: lng })),
        // 라우팅 제공자(OSRM)가 인스턴스당 프로필 하나만 서비스해서 노면별 경로 차이를
        // 만들지 못한다. 동작하지 않는 선택지를 화면에 두지 않기로 했으므로 고정값을 보낸다.
        // 프로필별 인스턴스가 생기면 선택 UI 를 되살린다.
        profile: BUILDER_ROUTING_PROFILE,
        avoidHighways,
      });
      if (requestId === routeRequestRef.current) setBuilderRoute(route);
    } catch (err) {
      if (requestId === routeRequestRef.current) {
        const reason = err instanceof CourseRoutingError ? err.reason : undefined;
        setBuilderError(reason ? t(`builder.error.${reason}`) : t("builder.routeFailed"));
      }
    } finally { if (requestId === routeRequestRef.current) setRouting(false); }
  };

  const invalidateBuilderRoute = () => {
    routeRequestRef.current += 1;
    setRouting(false);
    setBuilderRoute(null);
    setBuilderError(null);
  };

  const addBuilderPoint = (point: Waypoint): boolean => {
    const result = tryAddWaypoint(builderPointsRef.current, point);
    if (!result.changed) return false;
    builderPointsRef.current = result.points;
    invalidateBuilderRoute();
    setBuilderPoints(result.points);
    return true;
  };

  const handleRangeChange = useCallback((s: number, e: number) => {
    setRangeStart(s);
    setRangeEnd(e);
  }, []);

  // ── Submit ──
  const handleSubmit = async () => {
    // 빌더 경로는 고도가 실제로 들어 있을 때만 저장한다. 계약 버전을 올리지 않았으므로
    // 배포 후에도 최대 24시간 동안 캐시에 남은 옛 2D 응답이 올 수 있는데, 그대로 저장하면
    // 고도 표본이 전부 0 이 되어 코스·클라이밍 통계가 영구히 오염된다.
    if (mode === "builder" && !builderRouteHasElevation) {
      setSubmitError(t("builder.saveNeedsElevation"));
      return;
    }
    if (!isFormValid || submitting) return;
    setSubmitting(true);
    setSubmitError(null);

    // submit 메타: 시도하는 코스의 거리/고도 — funnel 분석 시 어떤 규모의 코스가
    // 실패율 높은지 파악. currentStats 는 미리 계산된 값 (mode 별 분기 끝남).
    const submitMeta = {
      mode,
      distance_km: currentStats ? Math.round(currentStats.distance / 100) / 10 : 0,
      elevation_m: currentStats?.elevationGain ?? 0,
      avg_grade_pct: currentStats?.avgGrade ?? 0,
    };
    track("course_create_submit", submitMeta);

    try {
      let result: { courseId: string };

      if (mode === "activity" && selectedActivity) {
        const fn = httpsCallable<unknown, { courseId: string }>(functions, "createCourseFromActivity");
        const res = await fn({
          activityId: selectedActivity.id,
          name,
          description,
          surface: surface || null,
          sports: courseSportsForChoice(sportChoice),
          difficulty,
        });
        result = res.data;
      } else if (mode === "section" && selectedActivity) {
        const fn = httpsCallable<unknown, { courseId: string }>(functions, "createCourseFromSection");
        const res = await fn({
          activityId: selectedActivity.id,
          startIndex: lowIdx,
          endIndex: highIdx,
          name,
          description,
          surface: surface || null,
          sports: courseSportsForChoice(sportChoice),
          difficulty,
        });
        result = res.data;
      } else if (mode === "builder" && builderRoute) {
        const fn = httpsCallable<unknown, { courseId: string }>(functions, "createCourseFromGpx");
        const res = await fn({
          gpxXml: routeToGpx(name, builderRoute.geometry.coordinates),
          name,
          description,
          surface: surface || null,
          sports: courseSportsForChoice(sportChoice),
          difficulty,
        });
        result = res.data;
      } else if (mode === "gpx" && gpxXml) {
        const fn = httpsCallable<unknown, { courseId: string }>(functions, "createCourseFromGpx");
        const res = await fn({
          gpxXml,
          name,
          description,
          surface: surface || null,
          sports: courseSportsForChoice(sportChoice),
          difficulty,
        });
        result = res.data;
      } else {
        setSubmitError(t("error.missingData"));
        // GPX 모드인데 데이터 누락(파일 미파싱 등)도 임포트 실패로 집계 — 성공률 지표 누락 방지.
        if (mode === "gpx") {
          track("or_route_import_complete", { status: "fail", count: 0 });
        }
        setSubmitting(false);
        return;
      }

      setCreatedCourseId(result.courseId);
      track("course_create_ok", {
        ...submitMeta,
        course_id: result.courseId,
      });
      trackActivationStep(user?.uid ?? null, "first_course_create", {
        course_id: result.courseId,
        mode,
      });
      // E5 or_route_import_complete (웹 대칭) — GPX 임포트 경로 완주만 측정(앱과 동일 이벤트명).
      //  activity/section 모드는 "임포트"가 아닌 기존 데이터 기반 생성이라 제외.
      if (mode === "gpx") {
        track("or_route_import_complete", { status: "ok", count: 1 });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("error.createFailed");
      setSubmitError(msg);
      track("course_create_fail", { ...submitMeta, err: msg });
      if (mode === "gpx") {
        track("or_route_import_complete", { status: "fail", count: 0 });
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ── Auth guard ──
  if (authLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 border-4 border-[var(--lime)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <EmptyState
          icon="🔒"
          title={t("createAuth.title")}
          description={t("createAuth.description")}
          actions={[
            { label: t("createAuth.login"), variant: "primary", onClick: () => { void signIn(); } },
            { label: t("button.courseList"), variant: "secondary", href: "/explore/courses" },
          ]}
        />
      </div>
    );
  }

  // ── Success ──
  if (createdCourseId) {
    return (
      <div className="space-y-6">
        <Card padding="none" className="p-8 text-center">
          <div className="relative inline-flex items-center justify-center mb-6">
            <span className="absolute w-16 h-16 rounded-full bg-[var(--color-success)]/30 animate-ping" />
            <span className="relative w-16 h-16 rounded-full bg-[var(--color-success)] flex items-center justify-center">
              <svg className="w-8 h-8 text-[var(--ink-0)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </span>
          </div>
          <h2 className="text-[length:var(--fs-xl)] font-bold mb-2">{t("creation.success")}</h2>
          <p className="text-[var(--ink-2)] text-[length:var(--fs-sm)] mb-6">{t("creation.successDesc")}</p>
          <div className="flex gap-3 justify-center">
            <Link
              to={`/course/${createdCourseId}`}
              className="px-6 py-2.5 bg-[var(--lime)] text-[var(--bg-0)] font-medium rounded-[var(--r-lg)] hover:opacity-90 transition-opacity"
            >
              {t("button.viewCourse")}
            </Link>
            <Link
              to="/explore/courses"
              className="px-6 py-2.5 bg-[var(--bg-2)] text-[var(--ink-1)] font-medium rounded-[var(--r-lg)] hover:bg-[var(--bg-3)] transition-colors"
            >
              {t("button.courseList")}
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  // ── Main Render ──
  return (
    <div className="course-create-surface space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[length:var(--fs-2xl)] font-bold">{t("createTitle")}</h1>
          {selectedActivity && mode !== "gpx" && mode !== "builder" && (
            <p className="text-[var(--ink-2)] text-[length:var(--fs-sm)] mt-1">
              {selectedActivity.description} · {new Date(selectedActivity.startTime).toLocaleDateString(localeTag())}
            </p>
          )}
        </div>
        <button
          onClick={leavePage}
          className={buttonClass({ variant: "ghost", className: "text-[length:var(--fs-sm)] text-[var(--ink-2)] hover:text-[var(--ink-0)] transition-colors" })}
        >
          {t("button.cancel")}
        </button>
      </div>

      {/* Mode tabs */}
      <div className="course-create-modes flex gap-1 bg-[var(--bg-2)] rounded-[var(--r-lg)] p-1">
        {activityId && (
          <>
            <button
              onClick={() => setMode("activity")}
              className={buttonClass({ variant: mode === "activity" ? "primary" : "secondary", className: "flex-1" })} aria-pressed={mode === "activity"}
            >
              {t("creation.activityMode")}
            </button>
            <button
              onClick={() => setMode("section")}
              className={buttonClass({ variant: mode === "section" ? "primary" : "secondary", className: "flex-1" })} aria-pressed={mode === "section"}
            >
              {t("creation.sectionMode")}
            </button>
          </>
        )}
        <button
          onClick={() => setMode("gpx")}
          className={buttonClass({ variant: mode === "gpx" ? "primary" : "secondary", className: "flex-1" })} aria-pressed={mode === "gpx"}
        >
          {t("creation.gpxMode")}
        </button>
        {COURSE_BUILDER_ENABLED && (
          <button onClick={() => setMode("builder")} className={buttonClass({ variant: mode === "builder" ? "primary" : "secondary", className: "flex-1" })} aria-pressed={mode === "builder"}>
            {t("builder.mode")}
          </button>
        )}
      </div>

      {/* ── Activity / Section Mode ── */}
      {mode !== "gpx" && mode !== "builder" && (
        <>
          {/* Loading */}
          {loadingStreams && (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <div className="w-8 h-8 border-4 border-[var(--lime)] border-t-transparent rounded-full animate-spin" />
              <p className="text-[length:var(--fs-sm)] text-[var(--ink-2)]">{t("gpx.loading")}</p>
            </div>
          )}

          {/* Error */}
          {!loadingStreams && streamError && (
            <div className="space-y-4">
              <Alert variant="danger"><Resolvable resolve={streamRetryable && activityId ? { onClick: () => { void loadActivityStreams(activityId); } } : undefined}>{streamError}</Resolvable></Alert>
              <button
                onClick={leavePage}
                className={buttonClass({ variant: "ghost", className: "px-4 py-2 text-[length:var(--fs-sm)] text-[var(--ink-2)] hover:text-[var(--ink-0)] transition-colors" })}
              >
                &larr; {t("button.goBack")}
              </button>
            </div>
          )}

          {/* No activity selected */}
          {!loadingStreams && !streamError && !activityId && (
            <div className="text-center py-16">
              {/* 문구를 누르면 내 활동 목록으로 — 거기서 활동을 골라 코스를 만든다. */}
              <p className="text-[var(--ink-2)]"><Resolvable resolve={{ to: "/athlete/me/activities" }}>{t("empty.noActivity")}</Resolvable></p>
              <button onClick={leavePage} className={buttonClass({ variant: "ghost", className: "mt-4 px-4 py-2 text-[length:var(--fs-sm)] text-[var(--lime)] hover:underline" })}>
                &larr; {t("button.goBack")}
              </button>
            </div>
          )}

          {/* Stream loaded */}
          {!loadingStreams && streams && (
            <>
              {/* Map */}
              {(streams.latlng?.length ?? 0) > 0 && (
                <RouteMap
                  latlng={streams.latlng!}
                  height="h-[32rem]"
                  interactive
                  rounded
                  highlightRange={mode === "section" ? { startIndex: rangeStart, endIndex: rangeEnd } : undefined}
                  onHighlightRangeChange={mode === "section" ? handleRangeChange : undefined}
                  markerPosition={markerPosition}
                />
              )}

              {/* Elevation chart (section mode) */}
              {mode === "section" && elevationData.length > 0 && (
                <Card padding="none" className="p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-[length:var(--fs-xs)] text-[var(--ink-2)] font-medium">
                      {t("gpx.dragHint")}
                    </div>
                  </div>
                  <ElevationChart
                    data={elevationData}
                    height={200}
                    rangeMode
                    range={[rangeStart, rangeEnd]}
                    onRangeChange={(range) => handleRangeChange(range[0], range[1])}
                    onHoverIndex={setHoverIndex}
                  />
                </Card>
              )}

              {/* Elevation chart (activity mode - read only) */}
              {mode === "activity" && elevationData.length > 0 && (
                <Card padding="none" className="p-4">
                  <ElevationChart
                    data={elevationData}
                    height={160}
                    onHoverIndex={setHoverIndex}
                  />
                </Card>
              )}
            </>
          )}
        </>
      )}

      {mode === "gpx" && <p className="text-[length:var(--ft-body-size)]"><InfoTip title="GPX" content={t("metrics.gpxHelp")}>{t("creation.gpxMode")}</InfoTip></p>}
      {/* ── GPX Upload Mode ── */}
      {mode === "gpx" && (
        <>
          {!gpxXml ? (
            <div
              onDrop={handleDrop}
              onDragOver={(e) => e.preventDefault()}
              className="border-2 border-dashed border-[var(--line)] rounded-[var(--r-lg)] p-12 text-center hover:border-[var(--lime)]/60 transition-colors"
            >
              <svg className="w-12 h-12 mx-auto text-[var(--ink-3)] mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
              </svg>
              <p className="text-[length:var(--fs-sm)] text-[var(--ink-1)] mb-2">{t("gpx.dropHere")}</p>
              <label className={buttonClass({variant:"primary",className:"cursor-pointer"})}>
                {t("gpx.selectFile")}
                <input
                  type="file"
                  accept=".gpx"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleGpxFile(file);
                  }}
                />
              </label>
              <p className="text-[length:var(--fs-xs)] text-[var(--ink-3)] mt-2">{t("gpx.note")}</p>
            </div>
          ) : (
            <>
              {/* GPX loaded */}
              <Alert variant="success">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[length:var(--fs-sm)]">
                    {t("gpx.loaded", { filename: gpxFileName, pointCount: gpxLatlng?.length ?? 0 })}
                  </span>
                  <Button variant="ghost" size="sm"
                    onClick={() => {
                      setGpxXml(null);
                      setGpxLatlng(null);
                      setGpxParsed(null);
                      setGpxFileName("");
                    }}
                  >
                    {t("button.reselect")}
                  </Button>
                </div>
              </Alert>

              {/* GPX Map preview */}
              {gpxLatlng && gpxLatlng.length > 0 && (
                <RouteMap
                  latlng={gpxLatlng}
                  height="h-[32rem]"
                  interactive
                  rounded
                />
              )}
            </>
          )}
        </>
      )}

      {mode === "builder" && (
        <Card padding="none" className="p-4 space-y-4">
          <div><h2 className="font-semibold">{t("builder.title")}</h2><p className="text-[length:var(--fs-sm)] text-[var(--ink-3)]">{t("builder.description", { max: MAX_BUILDER_WAYPOINTS })}</p></div>
          <div className="flex min-h-11 items-center gap-3 text-[length:var(--ft-body-size)]">
            <Switch id="builder-avoid-highways" aria-label={t("builder.avoidHighways")} checked={avoidHighways} onChange={(event) => { setAvoidHighways(event.target.checked); invalidateBuilderRoute(); }} />
            <label htmlFor="builder-avoid-highways">{t("builder.avoidHighways")}</label>
          </div>
          <p id="builder-map-instructions" className="text-[length:var(--fs-sm)] text-[var(--ink-2)]">{t("builder.instructions")}</p>
          <RouteBuilderMap labels={{ region: t("builder.mapRegion"), unavailable: t("builder.mapUnavailable"), waypoint: t("builder.waypoint") }} waypoints={builderPoints} route={builderRoute?.geometry.coordinates ?? []} onAdd={addBuilderPoint} />
          <div className="course-builder-coordinates flex flex-wrap items-end gap-2" aria-label={t("builder.coordinateEntry")}>
            <Field label={t("builder.latitude")} htmlFor="builder-latitude">
              <Input id="builder-latitude" aria-describedby="builder-latitude-example" inputMode="decimal" mono value={manualLat} onChange={(e) => setManualLat(e.target.value)} placeholder="37.5665" />

            </Field>
            <Field label={t("builder.longitude")} htmlFor="builder-longitude">
              <Input id="builder-longitude" aria-describedby="builder-longitude-example" inputMode="decimal" mono value={manualLng} onChange={(e) => setManualLng(e.target.value)} placeholder="126.9780" />

            </Field>
            <Button onClick={() => { if (!manualLat.trim() || !manualLng.trim() || !addBuilderPoint({ lat: Number(manualLat), lng: Number(manualLng) })) { setBuilderError(t("builder.invalidCoordinate")); return; } setManualLat(""); setManualLng(""); }}>{t("builder.addCoordinate")}</Button>
          </div>
          <div className="course-builder-coordinate-hints">
            <p id="builder-latitude-example">{t("builder.latitudeHint")}</p>
            <p id="builder-longitude-example">{t("builder.longitudeHint")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { builderPointsRef.current = undoWaypoint(builderPointsRef.current); setBuilderPoints(builderPointsRef.current); invalidateBuilderRoute(); }} disabled={!builderPoints.length}>{t("builder.undo")}</Button>
            <Button onClick={() => { builderPointsRef.current = []; setBuilderPoints([]); invalidateBuilderRoute(); }} disabled={!builderPoints.length}>{t("builder.clear")}</Button>
            <Button onClick={() => void calculateBuilderRoute()} disabled={builderPoints.length < 2 || routing}>{routing ? t("builder.routing") : builderError ? t("builder.retry") : t("builder.calculate")}</Button>
            <Button onClick={() => builderRoute && downloadGpx(routeToGpx(name, builderRoute.geometry.coordinates))} disabled={!builderRoute}>{t("builder.export")}</Button>
          </div>
          <div role={builderError ? "alert" : "status"} aria-live="polite" className="text-[length:var(--fs-sm)] text-[var(--ink-2)]">
            {builderError || (builderRoute ? t("builder.stats", { distance: (builderRoute.distanceM / 1000).toFixed(1), minutes: Math.round(builderRoute.durationSeconds / 60), ascent: Math.round(builderRoute.ascentM ?? 0) }) : t("builder.pointCount", { count: builderPoints.length, max: MAX_BUILDER_WAYPOINTS }))}
          </div>
          {builderRoute && (builderProfileData.length > 0 ? (
            <div>
              <div className="mb-1 text-[length:var(--fs-sm)] font-medium">{t("builder.elevationProfile")}</div>
              <ElevationChart data={builderProfileData} height={160} />
              <p className="text-[length:var(--fs-xs)] text-[var(--ink-3)]">{t("builder.elevationEstimated")}</p>
            </div>
          ) : (
            <p className="text-[length:var(--fs-sm)] text-[var(--ink-3)]" role="status">
              {t("builder.elevationMissing")}
            </p>
          ))}
          {builderRoute?.surfaceSummary && builderRoute.surfaceSummary.length > 0 && <div aria-label={t("builder.surfaceSummary")}>
            <div className="mb-1 text-[length:var(--fs-sm)] font-medium">{t("builder.surfaceSummary")}</div>
            <div className="flex h-3 overflow-hidden rounded-full bg-[var(--bg-2)]">{builderRoute.surfaceSummary.map((item, index) => <span key={`${item.surface}-${index}`} title={`${item.surface} ${(item.distanceM / 1000).toFixed(1)}km`} className="h-full bg-[var(--lime)] opacity-[var(--surface-opacity)]" style={{ width: `${Math.max(1, item.distanceM / builderRoute.distanceM * 100)}%`, "--surface-opacity": String(Math.max(0.35, 1 - index * 0.15)) } as CSSProperties} />)}</div>
            <ul className="mt-1 flex flex-wrap gap-x-3 text-[length:var(--fs-xs)] text-[var(--ink-3)]">{builderRoute.surfaceSummary.map((item) => <li key={item.surface}>{item.surface} {(item.distanceM / 1000).toFixed(1)}km</li>)}</ul>
          </div>}
          {builderRoute && <p className="text-[length:var(--fs-xs)] text-[var(--ink-3)]">{builderRoute.attribution}</p>}
        </Card>
      )}

      {/* ── Form + Stats ── */}
      {(((mode === "activity" || mode === "section") && streams) || (mode === "gpx" && gpxXml) || (mode === "builder" && builderRoute)) && (
        <div className="flex flex-col lg:flex-row gap-4">
          {/* Info form */}
          <Card padding="none" className="lg:flex-1 p-4 space-y-4">
            <div>
              <label htmlFor="course-form-name" className="block text-[length:var(--fs-sm)] font-medium text-[var(--ink-1)] mb-1">
                {t("form.courseName")} <span className="text-[var(--color-error)]">{t("form.nameRequired")}</span>
              </label>
              <Input id="course-form-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("form.courseNamePlaceholder")}
                maxLength={50}
                className="w-full"
              />
              <div className="text-[length:var(--fs-xs)] text-[var(--ink-3)] mt-1">{t("form.charLimit", { current: name.length, max: 50 })}</div>
            </div>

            <div>
              <label htmlFor="course-form-description" className="block text-[length:var(--fs-sm)] font-medium text-[var(--ink-1)] mb-1">
                {t("form.description")}
              </label>
              <Textarea id="course-form-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("form.descriptionPlaceholder")}
                maxLength={200}
                rows={2}
                className="w-full"
              />
            </div>

            {/* 종목 — 생성 시 입력(#2230). "둘 다"가 기본이고 저장 값은 칸 없음이다. */}
            <div>
              <label className="block text-[length:var(--fs-sm)] font-medium text-[var(--ink-1)] mb-1">{t("edit.sports")}</label>
              <div role="radiogroup" onKeyDown={handleCourseRadioKey} aria-label={t("edit.sports")} className="flex items-center flex-wrap gap-1.5">
                {COURSE_SPORT_CHOICES.map((choice) => {
                  const active = sportChoice === choice;
                  return (
                    <button
                      key={choice}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => setSportChoice(choice)}
                      className={buttonClass({ variant: "ghost", className: "px-2.5 py-1 text-[length:var(--fs-xs)] rounded-[var(--r-sm)] border transition-colors" })}
                      style={active
                        ? { background: "color-mix(in oklch, var(--lime) 12%, transparent)", borderColor: "var(--lime)", color: "var(--lime)" }
                        : { borderColor: "var(--line-soft)", color: "var(--ink-2)" }}
                    >
                      {t(`edit.sports.${choice}`)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 노면 — 생성 시 입력(#489) */}
            <div>
              <label className="block text-[length:var(--fs-sm)] font-medium text-[var(--ink-1)] mb-1">{t("edit.surface")}</label>
              <div role="radiogroup" onKeyDown={handleCourseRadioKey} aria-label={t("edit.surface")} className="flex items-center flex-wrap gap-1.5">
                {([
                  { v: "" as const, label: t("edit.surface.unspecified") },
                  { v: "paved" as const, label: t("edit.surface.paved") },
                  { v: "gravel" as const, label: t("edit.surface.gravel") },
                  { v: "mixed" as const, label: t("edit.surface.mixed") },
                ]).map((o) => {
                  const active = surface === o.v;
                  return (
                    <button
                      key={o.v || "none"}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => setSurface(o.v)}
                      className={buttonClass({ variant: "ghost", className: "px-2.5 py-1 text-[length:var(--fs-xs)] rounded-[var(--r-sm)] border transition-colors" })}
                      style={active
                        ? { background: "color-mix(in oklch, var(--lime) 12%, transparent)", borderColor: "var(--lime)", color: "var(--lime)" }
                        : { borderColor: "var(--line-soft)", color: "var(--ink-2)" }}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 난이도 — 생성 시 입력(#489) */}
            <div>
              <label className="block text-[length:var(--fs-sm)] font-medium text-[var(--ink-1)] mb-1">{t("edit.difficultyLabel")}</label>
              <div role="radiogroup" onKeyDown={handleCourseRadioKey} aria-label={t("edit.difficultyLabel")} className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => {
                  const active = difficulty === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active || (difficulty === null && n === 1) ? 0 : -1}
                      onClick={() => setDifficulty(active ? null : n)}
                      className={buttonClass({ variant: "ghost", className: "w-9 h-9 text-[length:var(--fs-sm)] rounded-[var(--r-sm)] border font-semibold transition-colors" })}
                      style={active
                        ? { background: "color-mix(in oklch, var(--lime) 12%, transparent)", borderColor: "var(--lime)", color: "var(--lime)" }
                        : { borderColor: "var(--line-soft)", color: "var(--ink-2)" }}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* Stats + Submit */}
          {currentStats && (
            <Card padding="none" className="lg:flex-1 p-3 flex flex-col">
              <div className="text-[length:var(--fs-xs)] text-[var(--ink-2)] font-medium mb-2">
                {mode === "section" ? t("creation.sectionStats") : t("creation.courseStats")}
              </div>
              <StatsPanel stats={currentStats} hideGrades={mode === "builder" && !builderRouteHasElevation} />

              {/* Errors */}
              {rangeValidation.length > 0 && (
                <Alert variant="danger" className="mt-3 text-[length:var(--fs-xs)]">
                  {rangeValidation.map((msg) => (
                    <p key={msg}>{msg}</p>
                  ))}
                </Alert>
              )}
              {submitError && (
                <Alert variant="danger" className="mt-3 text-[length:var(--fs-xs)]">{submitError}</Alert>
              )}

              {/* Submit */}
              <div className="mt-auto pt-3 border-t border-[var(--line-soft)] mt-3">
                {mode === "builder" && !builderRouteHasElevation && (
                  <p className="mb-2 text-[length:var(--fs-xs)] text-[var(--ink-2)]" role="status">
                    {t("builder.saveNeedsElevation")}
                  </p>
                )}
                <button
                  onClick={handleSubmit}
                  disabled={(mode === "builder" && !builderRouteHasElevation) || !isFormValid || submitting}
                  className={buttonClass({ variant: "ghost", className: "w-full py-3 bg-[var(--lime)] text-[var(--bg-0)] text-[length:var(--fs-md)] font-semibold rounded-[var(--r-lg)] hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed" })}
                >
                  {submitting ? (
                    <span className="flex items-center justify-center gap-2">
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      {t("button.registering")}
                    </span>
                  ) : (
                    t("button.register")
                  )}
                </button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Bottom nav */}
      <div className="flex items-center">
        <button
          onClick={leavePage}
          className={buttonClass({ variant: "ghost", className: "px-4 py-2 text-[length:var(--fs-sm)] text-[var(--ink-2)] hover:text-[var(--ink-0)] transition-colors" })}
        >
          &larr; {t("button.goBack")}
        </button>
      </div>
      {guardDialog}
    </div>
  );
}
