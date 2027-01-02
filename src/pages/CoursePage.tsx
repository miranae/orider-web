import { useEmbeddedTablet } from "../embedded/useEmbeddedTablet";
import { useEmbeddedContent } from "../embedded/surfaceLoading";
import FirebaseSessionBoundary from "../contexts/FirebaseSessionBoundary";
import { loadSegmentMetadata } from "../services/segmentMetadata";
import { useDefaultSport } from "../hooks/useDefaultSport";
import { useMediaQuery } from "../hooks/useMobile";
import { Banana, Download, Eye, EyeOff, Flag, FlaskConical, MapPinned, Mountain, Pencil, Share2, Timer, Trash2 } from "lucide-react";
import { lazyWithRetry as lazy } from "../utils/lazyWithRetry";
import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from "react";
import { createPortal } from "react-dom";
import { useParams, useSearchParams, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { publicPageUrl } from "../features/share/publicPageUrl";
import { buildOriderSharePayload, shareOrCopy } from "../features/share/oriderShareText";
import { localeTag } from "../utils/localeDate";
import TabNav from "../components/TabNav";
import ParentLink from "../components/ParentLink";
const LabPage = lazy(() => import("./LabPage"));
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import { useEmbeddedHostCapabilities, useEmbeddedNavigation, useHostWebBack } from "../embedded/EmbeddedNavigationContext";
import { COURSE_RIDE_CAPABILITY, courseImportPath, courseRidePath } from "../embedded/courseRideBridge";
import {
  getIdTokenResult,
} from "firebase/auth";
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  addDoc,
  query,
  where,
  onSnapshot,
} from "firebase/firestore";
import { getStorage, ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";
import { useDocument } from "../hooks/useFirestore";
import { useAuth } from "../contexts/AuthContext";
import { useDialog } from "../contexts/DialogContext";
import { useToast } from "../contexts/ToastContext";
const RouteMap = lazy(() => import("../components/RouteMap"));
import { ELEVATION_PLOT_AXIS_WIDTH } from "../components/elevationChartLayout";
const CourseStageProfile = lazy(() => import("../features/courses/CourseStageProfile").then(module => ({ default: module.CourseStageProfile })));
import { track } from "../services/analytics";
import "../features/courses/course-detail.css";
import "../features/courses/course-review.css";
import InfoTip from "../components/InfoTip";
import Modal from "../components/Modal";
import GlossaryProvider from "../components/common/GlossaryProvider";
import GlossaryText from "../components/common/GlossaryText";
import { cumulativeDistancesFromLatLng, laneLabelKey, LANE_DEFS } from "../features/courseEngine";
import {
  buildCourseWaypointLaneGroups,
  buildCourseWaypointRows,
  waypointPipAnchorStyle,
} from "../features/courses/courseWaypoints";
import Avatar from "../components/Avatar";
import { decodePolyline } from "../utils/polyline";
import { shortestLongitudeDelta } from "../utils/routeGeometry";
import { EmptyState, ErrorState, LoadingSkeleton, Resolvable } from "../components/redesign";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { useSignInResolve } from "../hooks/useSignInResolve";
import { revealFocusTarget } from "../services/focusTarget";
import { Button, Card, Chip, IconButton, Text, buttonClass, Input, Textarea, DropdownSelect } from "../theme/components";
import { courseTagLabel, primaryCourseTags } from "../features/courses/courseTags";
import { CourseSportField } from "../features/courses/CourseSportField";
import { courseSportChoice, courseSportsForChoice, courseSportsFromData, type CourseSportChoice } from "../features/courses/courseSports";
import { CourseRidePlanSection } from "../features/courses/CourseRidePlanSection";
import { canonicalDisplayShowsValue } from "@shared/types/canonicalDisplay";
import { courseAnalysisNoteKey, useCourseAnalysis } from "../hooks/useCourseAnalysis";
import { useGear } from "../hooks/useGear";
import { usePdc } from "../hooks/usePdc";
import { formatClimbDuration, predictClimb, type ClimbPrediction } from "@shared/sim/climbPrediction";
import { ICON_SIZE } from "../theme/tokens/icon";

interface CourseData {
  id: string;
  name: string;
  description: string;
  creatorId: string;
  creatorNickname: string;
  creatorProfileImage: string | null;
  source: string;
  polyline: string;
  distance: number;
  elevationGain: number;
  averageGrade: number;
  maximumGrade: number;
  elevationHigh: number;
  elevationLow: number;
  elevationProfile?: { d: number; e: number }[];
  trackLoadState?: "loading" | "ready" | "error";
  /** 서버가 GPX <wpt> 를 재투영해 저장한 관심 지점(보급·정상·편의점 등). */
  waypoints?: {
    name: string | null;
    type: string | null;
    note: string | null;
    latitude: number;
    longitude: number;
    distanceFromStartMeters: number;
  }[];
  climbs?: { gain: number; dist: number; cat: number }[];
  photos?: {
    source: string;
    url: string;
    location: [number, number];
    caption?: string;
    attribution: string;
  }[];
  regions: string[];
  likeCount: number;
  viewCount: number;
  createdAt: number;
  deletedAt: number | null;
  segmentIds?: string[];
  segmentNames?: string[];
  tags?: string[];
  autoTags?: string[];
  distanceBand?: string | null;
  elevationBand?: string | null;
  difficultyBand?: string | null;
  bikeLaneRatioStatus?: string | null;
  visibility?: "public" | "private";
  curated?: boolean;
  hidden?: boolean;
  /** 종목 태그(#2230) — 문서 원본 값. 표시는 courseSportsFromData 로 읽는다. */
  sports?: unknown;
}

const OFFICIAL_COURSE_BOT_UID = "orider_official";
const REPORT_REASONS = ["duplicate", "inaccurate", "inappropriate"] as const;
type ReportReason = typeof REPORT_REASONS[number];

function isOfficialCourse(course: CourseData): boolean {
  return course.curated === true || course.creatorId === OFFICIAL_COURSE_BOT_UID;
}

function courseDisplayTags(course: CourseData): string[] {
  return primaryCourseTags({
    tags: Array.isArray(course.tags) ? course.tags.filter((tag): tag is string => typeof tag === "string") : [],
    autoTags: Array.isArray(course.autoTags) ? course.autoTags.filter((tag): tag is string => typeof tag === "string") : [],
  }, 100);
}

function profileHasAdminFlag(profile: unknown): boolean {
  const record = profile as Record<string, unknown> | null;
  if (!record) return false;
  return record.admin === true ||
    record.isAdmin === true ||
    record.role === "admin" ||
    (Array.isArray(record.roles) && record.roles.includes("admin"));
}

function callableCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

function climbCatLabel(cat: number): string {
  if (cat === 5) return "HC";
  return `Cat ${5 - cat}`;
}

function climbBadgeStyle(cat: number): React.CSSProperties {
  switch (cat) {
    case 5: return { background: "var(--rose)", color: "#1a0005" };
    case 4: return { background: "var(--rose)", color: "#1a0005", opacity: 0.85 };
    case 3: return { background: "var(--amber)", color: "#1a0800" };
    case 2: return { background: "var(--amber)", color: "#1a0800", opacity: 0.75 };
    case 1: return { background: "var(--lime)", color: "var(--primary-fg)" };
    default: return { background: "var(--bg-3)", color: "var(--ink-3)" };
  }
}

const COURSE_INFO_STACK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-4)",
};

const COURSE_INFO_SECTION_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
};

const COURSE_INLINE_WRAP_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "var(--space-2)",
};

const COURSE_ACTION_STACK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-3)",
  paddingTop: "var(--space-4)",
  borderTop: "1px solid var(--line-soft)",
};

const COURSE_ACTION_FOOTER_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "var(--space-2)",
};

const COURSE_PAGE_STACK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-6)",
};

const COURSE_TOAST_STYLE: React.CSSProperties = {
  zIndex: 10000,
  background: "var(--bg-4)",
  color: "var(--ink-0)",
  border: "1px solid var(--line)",
  padding: "var(--space-2) var(--space-4)",
};

// ── GPX generation from polyline ────────────────────────────────────

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function generateCourseGpx(course: CourseData): string {
  const points = decodePolyline(course.polyline);
  if (points.length === 0) return "";

  // elevationProfile에서 고도 보간
  const elevations: number[] = [];
  if (course.elevationProfile && course.elevationProfile.length > 0) {
    const ep = course.elevationProfile;
    for (let i = 0; i < points.length; i++) {
      const frac = points.length > 1 ? i / (points.length - 1) : 0;
      const idx = frac * (ep.length - 1);
      const lo = Math.floor(idx);
      const hi = Math.min(lo + 1, ep.length - 1);
      const t = idx - lo;
      elevations.push(ep[lo]!.e + (ep[hi]!.e - ep[lo]!.e) * t);
    }
  }

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    '<gpx creator="Orider" version="1.1" ' +
    'xmlns="http://www.topografix.com/GPX/1/1" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">'
  );
  lines.push("  <trk>");
  lines.push(`    <name>${escapeXml(course.name)}</name>`);
  if (course.description) {
    lines.push(`    <desc>${escapeXml(course.description)}</desc>`);
  }
  lines.push("    <trkseg>");

  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    const ele = elevations[i];
    if (ele != null) {
      lines.push(`      <trkpt lat="${pt[0].toFixed(6)}" lon="${pt[1].toFixed(6)}"><ele>${ele.toFixed(1)}</ele></trkpt>`);
    } else {
      lines.push(`      <trkpt lat="${pt[0].toFixed(6)}" lon="${pt[1].toFixed(6)}"></trkpt>`);
    }
  }

  lines.push("    </trkseg>");
  lines.push("  </trk>");
  lines.push("</gpx>");

  return lines.join("\n");
}

function downloadGpx(course: CourseData) {
  const gpx = generateCourseGpx(course);
  if (!gpx) return;

  const blob = new Blob([gpx], { type: "application/gpx+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${course.name.replace(/[/\\:*?"<>|]/g, "_")}.gpx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ── EXIF GPS extraction ─────────────────────────────────────────────

async function extractGpsFromFile(file: File): Promise<[number, number] | null> {
  try {
    const buf = await file.slice(0, 128 * 1024).arrayBuffer();
    const view = new DataView(buf);
    if (view.getUint16(0) !== 0xFFD8) return null;

    let offset = 2;
    while (offset < view.byteLength - 4) {
      const marker = view.getUint16(offset);
      if (marker === 0xFFE1) {
        const exifOffset = offset + 4;
        if (view.getUint32(exifOffset) !== 0x45786966) break;
        const tiffStart = exifOffset + 6;
        const le = view.getUint16(tiffStart) === 0x4949;
        const g16 = (o: number) => view.getUint16(o, le);
        const g32 = (o: number) => view.getUint32(o, le);
        const readRational = (o: number) => g32(o) / g32(o + 4);

        const ifd0Count = g16(tiffStart + g32(tiffStart + 4));
        let gpsOffset = 0;
        for (let i = 0; i < ifd0Count; i++) {
          const entry = tiffStart + g32(tiffStart + 4) + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          if (g16(entry) === 0x8825) { gpsOffset = tiffStart + g32(entry + 8); break; }
        }
        if (!gpsOffset || gpsOffset + 2 > view.byteLength) return null;

        const gpsCount = g16(gpsOffset);
        const tags: Record<number, { type: number; count: number; valueOffset: number }> = {};
        for (let i = 0; i < gpsCount; i++) {
          const e = gpsOffset + 2 + i * 12;
          if (e + 12 > view.byteLength) break;
          tags[g16(e)] = { type: g16(e + 2), count: g32(e + 4), valueOffset: tiffStart + g32(e + 8) };
        }

        const toDeg = (tag: { valueOffset: number }) => {
          const o = tag.valueOffset;
          return readRational(o) + readRational(o + 8) / 60 + readRational(o + 16) / 3600;
        };

        if (!tags[2] || !tags[4]) return null;
        let lat = toDeg(tags[2]);
        let lng = toDeg(tags[4]);

        const latRef = tags[1] ? String.fromCharCode(view.getUint8(gpsOffset + 2 + (() => {
          for (let i = 0; i < gpsCount; i++) { if (g16(gpsOffset + 2 + i * 12) === 1) return i * 12 + 8; }
          return 0;
        })())) : "N";
        const lngRef = tags[3] ? String.fromCharCode(view.getUint8(gpsOffset + 2 + (() => {
          for (let i = 0; i < gpsCount; i++) { if (g16(gpsOffset + 2 + i * 12) === 3) return i * 12 + 8; }
          return 0;
        })())) : "E";

        if (latRef === "S") lat = -lat;
        if (lngRef === "W") lng = -lng;

        if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && (lat !== 0 || lng !== 0)) {
          return [lat, lng];
        }
        return null;
      }
      const len = view.getUint16(offset + 2);
      offset += 2 + len;
    }
  } catch { /* ignore */ }
  return null;
}

// ── Component ───────────────────────────────────────────────────────

export default function CoursePage() {
  return <FirebaseSessionBoundary><CoursePageContent /></FirebaseSessionBoundary>;
}

function CoursePageContent() {
  const { t, i18n } = useTranslation("course");
  const detailLocation = useLocation();
  const [detailParams, setDetailParams] = useSearchParams();
  const preparationSport = useDefaultSport();
  const canPrepare = preparationSport === "bike" || preparationSport === "tri";
  const detailTab = canPrepare && detailParams.get("tab") === "prepare" ? "prepare" : detailParams.get("tab") === "edit" ? "edit" : "overview";
  const setDetailTab = (tab: string) => { const next = new URLSearchParams(detailParams); if (tab === "overview") next.delete("tab"); else next.set("tab", tab); setDetailParams(next, { replace: true, state: detailLocation.state }); };
  const { courseId } = useParams<{ courseId: string }>();
  const { user, profile, profileLoading, loading: authLoading, signIn } = useAuth();
  // 앱 임베드에서 호스트가 코스 주행·저장을 받으면 「앱으로 보내기」 대신 앱 안 주행·저장을 연다(#3959).
  // 구버전 앱(기능 미통보)과 일반 웹은 종전 「앱으로 보내기」를 그대로 둔다.
  const hostNavigate = useEmbeddedNavigation();
  const publicUrl = publicPageUrl(window.location.href, `/course/${encodeURIComponent(courseId ?? "")}`);
  // 공유는 받은 사람이 앱으로 열도록 `/course/`, 앱 안에서 브라우저로 보낼 때는 앱 링크에 걸리지 않는 `/courses/` 를 쓴다.
  const browserUrl = publicPageUrl(window.location.href, `/courses/${encodeURIComponent(courseId ?? "")}`);
  const hostCapabilities = useEmbeddedHostCapabilities();
  const tablet = useEmbeddedTablet();
  const rideInApp = hostNavigate !== null && hostCapabilities.includes(COURSE_RIDE_CAPABILITY);
  const singleColumn = useMediaQuery("(max-width: 64rem)"); // course-detail.css 의 .course-body 한 열 기준
  // 코스 상세 임베드(#3235)는 별도 Firebase app 을 쓴다 — 싱글턴 대신 주입된 인스턴스(#847).
  const firebaseServices = useFirebaseServices();
  const { firestore, functions } = firebaseServices;
  const navigate = useNavigate();
  const { data: course, loading: courseLoading, error: courseError, retry: retryCourse } = useDocument<CourseData>("courses", courseId, true);
  // 획득고도 정본(#887). 전환이 꺼져 있으면 envelope 은 null 이고 코스 문서 값이 그대로 남는다.
  const courseAnalysis = useCourseAnalysis(courseId);
  const courseAnalysisNote = courseAnalysis.envelope ? courseAnalysisNoteKey(courseAnalysis.display) : null;

  const { items: gearItems, loading: gearLoading } = useGear(user?.uid ?? null);
  const pdcState = usePdc(user?.uid ?? null);

  const defaultBike = useMemo(
    () => gearItems.find((gear) => gear.type === "bike" && gear.isDefault)
      ?? gearItems.find((gear) => gear.type === "bike")
      ?? null,
    [gearItems],
  );
  const climbPredictions = useMemo(() => {
    if (!course?.climbs || !profile?.weightKg) return [];
    const cpW = pdcState.pdc?.cp?.value ?? pdcState.pdc?.pdcModel?.cpEst;
    const wPrimeJ = pdcState.pdc?.cp?.wPrime ?? pdcState.pdc?.pdcModel?.frc;
    return course.climbs.map((climb) => predictClimb(climb, {
      riderWeightKg: profile.weightKg!,
      bikeWeightKg: defaultBike?.weightKg,
      ftpW: profile.ftp,
      cpW,
      wPrimeJ,
      cda: defaultBike?.cda,
      crr: defaultBike?.crr,
      drivetrainEfficiency: defaultBike?.drivetrainEfficiency,
    }));
  }, [course?.climbs, defaultBike, pdcState.pdc, profile?.ftp, profile?.weightKg]);
  const climbCards = useMemo(
    () => (course?.climbs ?? [])
      .map((climb, index) => ({ climb, prediction: climbPredictions[index] ?? null }))
      .sort((a, b) => b.climb.cat - a.climb.cat),
    [climbPredictions, course?.climbs],
  );
  const climbPredictionLoading = authLoading || profileLoading
    || (Boolean(user) && (gearLoading || pdcState.status === "loading"));

  const [liked, setLiked] = useState(false);
  const [likeLoading, setLikeLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason>("duplicate");
  const [reporting, setReporting] = useState(false);
  const [moderating, setModerating] = useState(false);
  const [tokenAdmin, setTokenAdmin] = useState(false);
  const [adminClaimsLoading, setAdminClaimsLoading] = useState(false);
  const [viewCounted, setViewCounted] = useState(false);

  // Edit state
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  // 종목 태그(#2230): 상세의 연필·편집 탭에서도 종목을 바꾼다 — 별도 편집 화면에만 있으면 기존 동선에서 못 고친다.
  const [editSport, setEditSport] = useState<CourseSportChoice>("both");
  const [saving, setSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Elevation hover → map marker
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  // Photo click → map zoom
  const [flyToPosition, setFlyToPosition] = useState<[number, number] | null>(null);

  // User photo upload
  const [uploading, setUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  // User-uploaded approved photos
  const [userPhotos, setUserPhotos] = useState<{ id: string; url: string; location: [number, number]; caption?: string; uploaderNickname: string }[]>([]);

  // 이 코스의 세그먼트 — 정방향 역링크(#495). course.segmentIds 로 세그먼트 문서 로드.
  const [linkedSegments, setLinkedSegments] = useState<{ id: string; name: string; distance: number; averageGrade: number; climbCategory: number }[]>([]);
  useEffect(() => {
    const ids = (course?.segmentIds ?? []).slice(0, 12);
    if (ids.length === 0) { setLinkedSegments([]); return; }
    let cancelled = false;
    loadSegmentMetadata(ids, firebaseServices)
      .then((snaps) => {
        if (cancelled) return;
        setLinkedSegments(snaps.map((s) => {
          const x = s;
          return { id: s.id, name: String(x.name ?? ""), distance: Number(x.distance ?? 0), averageGrade: Number(x.averageGrade ?? 0), climbCategory: Number(x.climbCategory ?? 0) };
        }));
      })
      .catch((err) => { logClientError("CoursePage.linkedSegments", err, { courseId }); });
    return () => { cancelled = true; };
  }, [course?.segmentIds, courseId, firebaseServices]);

  const points = useMemo(
    () => (course?.polyline ? decodePolyline(course.polyline) : []),
    [course?.polyline],
  );

  // 폴리라인의 누적 거리(m) — 마커를 거리 기준으로 매핑하기 위해 미리 계산
  const cumDistances = useMemo<number[]>(
    () => (points.length < 2 ? [] : cumulativeDistancesFromLatLng(points)),
    [points],
  );

  const [hoveredWaypoint, setHoveredWaypoint] = useState<number | null>(null);
  const [selectedWaypoint, setSelectedWaypoint] = useState<number | null>(null);

  // 경유지 — 파생은 features/courses/courseWaypoints 에서. 서버가 이미 재투영한 거리를
  // 그대로 쓰고, 분류만 코스엔진에 맡긴다(코스 문맥이라 컷오프는 제외된다).
  const waypointRows = useMemo(() => buildCourseWaypointRows(course?.waypoints), [course?.waypoints]);
  const waypointLaneRows = useMemo(
    () => buildCourseWaypointLaneGroups(waypointRows, course?.distance ?? 0),
    [waypointRows, course?.distance],
  );

  // 선택은 지도를 이동시키고 유지된다. 호버는 강조만 하고 지도를 움직이지 않는다 —
  // 목록 위에서 마우스를 옮길 때마다 지도가 튀면 산만하다.
  //
  // 부수효과는 상태 updater 밖에서 실행한다. updater 안에 두면 React 가 이를 재실행할 때
  // 계측 이벤트와 타이머가 중복된다. 타이머는 ref 로 들고 있다가 재선택·해제·코스 전환·
  // 언마운트에서 취소한다 — 안 그러면 이미 해제한 경유지 좌표가 뒤늦게 지도에 적용된다.
  const flyTimerRef = useRef<number | null>(null);
  const cancelFlyTimer = useCallback(() => {
    if (flyTimerRef.current !== null) {
      clearTimeout(flyTimerRef.current);
      flyTimerRef.current = null;
    }
  }, []);

  const selectWaypoint = useCallback((index: number) => {
    const next = selectedWaypoint === index ? null : index;
    setSelectedWaypoint(next);

    cancelFlyTimer();
    setFlyToPosition(null);
    const target = next == null ? null : waypointRows[next]?.location ?? null;
    if (target) {
      // 같은 좌표를 다시 고를 때도 flyTo 가 걸리도록 null 로 비운 뒤 한 틱 뒤에 넣는다.
      flyTimerRef.current = window.setTimeout(() => {
        flyTimerRef.current = null;
        setFlyToPosition(target);
      }, 10);
    }
    if (next != null) {
      track("course_waypoint_select", { course_id: courseId ?? "", lane: waypointRows[next]?.lane ?? "" });
    }
  }, [cancelFlyTimer, courseId, selectedWaypoint, waypointRows]);

  useEffect(() => cancelFlyTimer, [cancelFlyTimer]);

  // 코스가 바뀌면 이전 인덱스가 새 코스의 엉뚱한 경유지를 가리킨다.
  useEffect(() => {
    setSelectedWaypoint(null);
    setHoveredWaypoint(null);
    cancelFlyTimer();
    // 남아 있던 이전 코스 좌표가 새 지도에 전달되면 엉뚱한 위치로 날아간다.
    setFlyToPosition(null);
  }, [courseId, cancelFlyTimer]);

  const activeWaypointIndex = selectedWaypoint ?? hoveredWaypoint;
  const markerPosition = useMemo<[number, number] | null>(() => {
    const profile = course?.elevationProfile;
    if (hoverIndex == null || !profile || points.length < 2 || cumDistances.length < 2) return null;
    const hp = profile[hoverIndex];
    if (!hp) return null;
    // elevationProfile 의 거리(d, m)는 스트림 인덱스 기준 샘플이라 폴리라인 인덱스와 1:1 이 아님.
    // → 거리 비율로 변환해 폴리라인 누적 거리에서 동일 지점을 찾는다(인덱스 비율 매핑은 마커가 엉뚱한 곳으로 감).
    const totalProfileD = profile[profile.length - 1]?.d ?? 0;
    const totalPolyD = cumDistances[cumDistances.length - 1] ?? 0;
    if (totalProfileD <= 0 || totalPolyD <= 0) return null;
    const targetD = (hp.d / totalProfileD) * totalPolyD;
    // 누적 거리 배열에서 targetD 가 속한 구간을 이분 탐색
    let lo = 0;
    let hi = cumDistances.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((cumDistances[mid] ?? 0) < targetD) lo = mid + 1;
      else hi = mid;
    }
    const hiIdx = Math.max(1, lo);
    const loIdx = hiIdx - 1;
    const cumLo = cumDistances[loIdx] ?? 0;
    const cumHi = cumDistances[hiIdx] ?? 0;
    const segLen = cumHi - cumLo;
    const t = segLen > 0 ? (targetD - cumLo) / segLen : 0;
    const pLo = points[loIdx];
    const pHi = points[hiIdx];
    if (!pLo || !pHi) return null;
    return [
      pLo[0] + (pHi[0] - pLo[0]) * t,
      shortestLongitudeDelta(pLo[1] + shortestLongitudeDelta(pHi[1] - pLo[1]) * t),
    ] as [number, number];
  }, [hoverIndex, course?.elevationProfile, points, cumDistances]);

  // 사진 선택으로 지도가 확대돼 있으면 호버 마커가 뷰포트 밖이라 안 보임 →
  // 고도표 호버 시작 시 전체 경로 뷰로 복귀시켜 마커가 보이게 한다.
  const handleElevHover = useCallback((i: number | null) => {
    setHoverIndex(i);
    if (i != null) setFlyToPosition(null);
  }, []);

  // Toast
  const [toast, setToast] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };
  const dialog = useDialog();
  // 누르면 해결로 가는 알림은 전역 알림으로 띄운다(이 화면의 자체 알림은 누를 수 없다).
  const { showToast: showActionToast } = useToast();
  const signInResolve = useSignInResolve();
  const unhideButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    setTokenAdmin(false);
    if (!user) {
      setAdminClaimsLoading(false);
      return;
    }

    setAdminClaimsLoading(true);
    getIdTokenResult(user)
      .then((token) => {
        if (!cancelled) setTokenAdmin(token.claims.admin === true);
      })
      .catch((err) => {
        logClientError("CoursePage.adminClaims", err, { uid: user.uid });
      })
      .finally(() => {
        if (!cancelled) setAdminClaimsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Subscribe to approved user photos for this course
  useEffect(() => {
    if (!courseId) return;
    const q = query(
      collection(firestore, "course_photos"),
      where("courseId", "==", courseId),
      where("status", "==", "approved"),
    );
    const unsub = onSnapshot(q, (snap) => {
      const items = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          url: data.url as string,
          location: data.location as [number, number],
          caption: data.caption as string | undefined,
          uploaderNickname: data.uploaderNickname as string,
        };
      });
      items.sort((x, y) => (x.id > y.id ? 1 : -1));
      setUserPhotos(items);
    });
    return unsub;
  }, [firestore, courseId]);

  // Photo upload handler
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!user || !profile) {
      showToast(t("error.loginRequired"));
      return;
    }
    if (!courseId) return;

    if (!file.type.startsWith("image/")) {
      showToast(t("error.imageOnly"));
      return;
    }

    setUploading(true);
    try {
      // Extract GPS from EXIF
      const gps = await extractGpsFromFile(file);
      if (!gps) {
        // 문구를 누르면 사진 선택 창을 다시 연다.
        showActionToast(t("error.noGps"), "error", { resolve: { onClick: () => photoInputRef.current?.click() } });
        setUploading(false);
        return;
      }

      // Resize image
      const bitmap = await createImageBitmap(file);
      const maxSide = 1920;
      let w = bitmap.width;
      let h = bitmap.height;
      if (w > maxSide || h > maxSide) {
        const ratio = maxSide / Math.max(w, h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/webp", 0.8),
      );

      if (blob.size > 5 * 1024 * 1024) {
        showToast(t("error.fileTooLarge"));
        setUploading(false);
        return;
      }

      // Upload to Storage
      const photoId = crypto.randomUUID();
      const storagePath = `course_photos/${user.uid}/${courseId}/${photoId}.webp`;
      const storageRef = ref(getStorage(firestore.app), storagePath);
      await uploadBytes(storageRef, blob, { contentType: "image/webp" });
      const url = await getDownloadURL(storageRef);

      // Write Firestore doc
      await addDoc(collection(firestore, "course_photos"), {
        courseId,
        uploaderId: user.uid,
        uploaderNickname: profile.nickname,
        uploaderProfileImage: profile.photoURL ?? null,
        storagePath,
        url,
        location: gps,
        status: "pending",
        createdAt: Date.now(),
      });

      showToast(t("error.photoUploadSuccess"));
    } catch (err) {
      logClientError("CoursePage.uploadPhoto", err, { courseId });
      showToast(t("error.uploadFailed"));
    } finally {
      setUploading(false);
    }
  };

  // 좋아요 상태 확인
  useEffect(() => {
    if (!courseId || !user) return;
    getDoc(doc(firestore, "courses", courseId, "likes", user.uid)).then((snap) => {
      setLiked(snap.exists());
    });
  }, [firestore, courseId, user]);

  // 조회수 증가 (1회, 서버사이드 — 로그인 사용자만)
  // 코스 상세 조회 — 격상 효과(액션 전환율·공유 발생률)의 분모. 코스가 실제로 그려진
  // 시점에 1회만 보낸다. 로그인 여부와 무관하다.
  const viewTrackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!courseId || !course || viewTrackedRef.current === courseId) return;
    viewTrackedRef.current = courseId;
    track("course_detail_view", {
      course_id: courseId,
      distance_km: Math.round(course.distance / 100) / 10,
      elevation_m: Math.round(course.elevationGain),
      waypoint_count: course.waypoints?.length ?? 0,
      has_climbs: (course.climbs?.length ?? 0) > 0,
    });
  }, [courseId, course]);

  useEffect(() => {
    if (!courseId || !user || viewCounted) return;
    setViewCounted(true);
    const fn = httpsCallable(functions, "incrementCourseViewCount");
    fn({ courseId }).catch((err) => logClientError("CoursePage.viewCount", err, {}));
  }, [courseId, user, viewCounted]);

  const handleToggleLike = async () => {
    if (!courseId || !user || !profile || likeLoading) return;
    setLikeLoading(true);

    try {
      const likeRef = doc(firestore, "courses", courseId, "likes", user.uid);
      if (liked) {
        await deleteDoc(likeRef);
        setLiked(false);
      } else {
        await setDoc(likeRef, {
          nickname: profile.nickname,
          profileImage: profile.photoURL ?? null,
          createdAt: Date.now(),
        });
        setLiked(true);
      }
    } catch (err) {
      logClientError("CoursePage.handleToggleLike", err, { courseId, liked });
    } finally {
      setLikeLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!courseId || deleting) return;
    if (!(await dialog.confirm(t("error.deleteConfirm"), { destructive: true }))) return;
    setDeleting(true);
    try {
      const fn = httpsCallable(functions, "deleteMyCourse");
      await fn({ courseId });
      navigate("/explore/courses", { replace: true });
    } catch (err) {
      logClientError("CoursePage.handleDelete", err, { courseId });
      void dialog.alert(t("error.deleteFailed"), { variant: "danger" });
      setDeleting(false);
    }
  };

  // ── Share ──────────────────────────────────────────────────────────

  const handleShare = async () => {
    const url = hostNavigate ? publicUrl : window.location.href;
    const body = course ? `${course.name} — ${(course.distance / 1000).toFixed(1)}km, ${Math.round(course.elevationGain)}m` : "";
    const payload = buildOriderSharePayload({ title: course?.name ?? t("share.courseTitle"), body, url, language: i18n.language });

    const result = await shareOrCopy(payload);
    track("course_detail_action", { course_id: courseId ?? "", action: "share", result });
    if (result === "copied") showToast(t("link.copied"));
    else if (result === "failed") {
      logClientError("CoursePage.share", new Error("Share unavailable or failed"), { courseId });
      showToast(t("link.shareFailed"));
    }
  };

  const handleSendToApp = async () => {
    if (!courseId || !user) {
      // 「로그인이 필요합니다」를 누르면 로그인 창을 연다(임베드는 글자 그대로).
      if (!user) showActionToast(t("error.loginRequired"), "info", signInResolve ? { resolve: signInResolve } : undefined);
      return;
    }
    // 실패 알림은 전역이라 계정을 바꾼 뒤(화면이 다시 마운트돼도) 남는다. callable 은 그 순간의 Firebase 인증으로
    // 나가므로, 같은 인증 주체일 때만 알림·재전송을 허용한다 — 컴포넌트 상태가 아니라 실제 인증을 본다.
    const requestUid = user.uid;
    const sameAccount = () => firebaseServices.auth.currentUser?.uid === requestUid;
    try {
      const fn = httpsCallable(functions, "sendCourseToApp");
      await fn({ courseId });
      showToast(t("link.sentToApp"));
    } catch (err) {
      logClientError("CoursePage.sendCourseToApp", err, { courseId });
      if (!sameAccount()) return;
      const code = callableCode(err);
      // failed-precondition = 서버가 판정한 사용자 행동 필요 사유(기기 없음/알림 권한) — 그대로 표시하고,
      // 알림 문구를 누르면 기기 설정으로 간다. 그 밖의 실패는 문구를 누르면 다시 보낸다.
      const serverMessage = (err as { message?: string } | null)?.message;
      if ((code === "functions/failed-precondition" || code === "failed-precondition") && serverMessage) {
        showActionToast(serverMessage, "error", { resolve: { to: "/settings/device" } });
      } else {
        showActionToast(t("link.sendFailed"), "error", { resolve: { onClick: () => { if (sameAccount()) void handleSendToApp(); } } });
      }
    }
  };

  const handleReportCourse = async () => {
    if (!courseId || !user || reporting) {
      if (!user) showToast(t("error.loginRequired"));
      return;
    }

    setReporting(true);
    try {
      const fn = httpsCallable(functions, "reportCourse");
      const result = await fn({ courseId, reason: reportReason });
      const data = result.data as { duplicate?: boolean } | null;
      showToast(data?.duplicate ? t("report.duplicate") : t("report.success"));
      setReportOpen(false);
    } catch (err) {
      const code = callableCode(err);
      if (code === "functions/already-exists" || code === "already-exists") {
        showToast(t("report.duplicate"));
      } else if (code === "functions/resource-exhausted" || code === "resource-exhausted") {
        showToast(t("report.quota"));
      } else {
        logClientError("CoursePage.reportCourse", err, { courseId, reason: reportReason });
        showToast(t("report.failed"));
      }
    } finally {
      setReporting(false);
    }
  };

  const handleToggleHidden = async (hidden: boolean) => {
    if (!courseId || moderating) return;
    setModerating(true);
    try {
      const fn = httpsCallable(functions, "adminHideCourse");
      await fn({ courseId, hidden, reason: "manual" });
      showToast(hidden ? t("admin.hideSuccess") : t("admin.unhideSuccess"));
    } catch (err) {
      logClientError("CoursePage.adminHideCourse", err, { courseId, hidden });
      showToast(t("admin.failed"));
    } finally {
      setModerating(false);
    }
  };

  // ── Edit ───────────────────────────────────────────────────────────

  const startEditing = () => {
    if (!course || !canEdit) return;
    setEditName(course.name);
    setEditDesc(course.description || "");
    setEditSport(courseSportChoice(courseSportsFromData(course.sports)));
    setEditing(true);
    setDetailTab("edit");
    setTimeout(() => nameInputRef.current?.focus(), 50);
  };

  const cancelEditing = () => {
    setEditing(false);
    setDetailTab("overview");
  };

  const handleSaveEdit = async () => {
    if (!courseId || saving) return;
    const trimName = editName.trim();
    const trimDesc = editDesc.trim();

    if (trimName.length < 2 || trimName.length > 50) {
      // 확인을 누르면 고칠 이름 칸에 초점을 둔다.
      void dialog.alert(t("error.nameLength"), { variant: "warning" }).then(() => nameInputRef.current?.focus());
      return;
    }
    if (trimDesc.length > 200) {
      void dialog.alert(t("error.descriptionLength"), { variant: "warning" }).then(() => document.getElementById("course-inline-description")?.focus());
      return;
    }

    setSaving(true);
    try {
      const fn = httpsCallable(functions, "updateMyCourse");
      // "둘 다"는 null — 서버가 칸을 지운다.
      await fn({ courseId, name: trimName, description: trimDesc, sports: courseSportsForChoice(editSport) });
      setEditing(false);
      setDetailTab("overview");
      showToast(t("error.updateSuccess"));
    } catch (err) {
      logClientError("CoursePage.handleSaveEdit", err, { courseId });
      void dialog.alert(t("error.updateFailed"), { variant: "danger" });
    } finally {
      setSaving(false);
    }
  };

  // ── GPX Export ─────────────────────────────────────────────────────

  const handleExportGpx = () => {
    if (!course || course.trackLoadState === "loading" || course.trackLoadState === "error") return;
    track("course_detail_action", { course_id: courseId ?? "", action: "gpx_export" });
    downloadGpx(course);
    showToast(t("gpx.export"));
  };

  const officialCourse = course ? isOfficialCourse(course) : false;
  const creatorName = officialCourse ? t("creator.official") : course?.creatorNickname ?? "";
  const isOwner = Boolean(user && user.uid === course?.creatorId && !officialCourse);
  const canEdit = isOwner && course?.trackLoadState !== "loading";
  const isAdmin = tokenAdmin || profileHasAdminFlag(profile);
  useEffect(() => {
    if (detailTab === "edit" && canEdit && course && !editing) { setEditing(true); setEditName(course.name); setEditDesc(course.description || ""); setEditSport(courseSportChoice(courseSportsFromData(course.sports))); }
  }, [detailTab, canEdit, course, editing]);

  const hostBack = useHostWebBack("courses");
  const courseUnavailable = !course || course.deletedAt || (course.hidden === true && !isAdmin);

  const waitingForCourse = courseLoading || (course?.hidden === true && adminClaimsLoading);
  useEmbeddedContent("course_detail", {
    loading: waitingForCourse, error: courseError,
    reason: courseError ? undefined : !course || course.deletedAt ? "not_found" : courseUnavailable ? "denied" : undefined,
  });
  // 호스트가 뒤로가기를 맡지 않는 임베드에서는 웹 링크가 유일한 복귀 수단이다.
  const parentLink = !hostBack && <ParentLink to="/explore/courses" label={t("common:nav.courses")} showInEmbed />;

  if (waitingForCourse) {
    return (
      <div className="site-shell" style={{ ...COURSE_PAGE_STACK_STYLE, gap: "var(--space-4)", paddingBlock: "var(--space-4)" }}>
        {parentLink}
        <LoadingSkeleton kind="chart" />
        <LoadingSkeleton kind="list" count={3} />
      </div>
    );
  }

  if (courseError) return <div className="site-shell">{parentLink}<ErrorState title={t("error.loadFailed")} onRetry={retryCourse} /></div>;

  if (courseUnavailable) {
    return (
      <div className="max-w-xl mx-auto py-16">
        {parentLink}
        <EmptyState
          icon={<MapPinned size={ICON_SIZE.lg} />}
          title={t("error.notFound")}
          description={course?.deletedAt || course?.hidden ? t("error.deleted") : undefined}
        />
      </div>
    );
  }

  const displayTags = courseDisplayTags(course);

  const climbSection = (
    course.climbs && course.climbs.length > 0 && (
      <div style={{ ...COURSE_INFO_SECTION_STYLE, marginTop: "var(--space-4)" }}>
        <Text as="h2" variant="title">{t("climbSection")}</Text>
        <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: "var(--space-2)" }}>
          {climbCards.map(({ climb, prediction }, i) => (
            <div
              key={i}
              className="rounded-[var(--r-md)]"
              style={{ border: "1px solid var(--line-soft)", padding: "var(--space-3)" }}
            >
              <div style={COURSE_INLINE_WRAP_STYLE}>
                <span
                  className="text-[length:var(--fs-xs)] font-medium rounded-[var(--r-sm)]"
                  style={{ ...climbBadgeStyle(climb.cat), padding: "var(--space-1) var(--space-2)" }}
                >
                  <InfoTip className="course-category-tip" title={t("metrics.climbGrade")} content={t("metrics.individualClimbHelp")}>{climbCatLabel(climb.cat)}</InfoTip>
                </span>
                <Text variant="bodySmall">
                  {Math.round(climb.gain)}m / {(climb.dist / 1000).toFixed(1)}km
                </Text>
              </div>
              {canPrepare && detailTab === "prepare" && <ClimbPredictionStatus
                prediction={prediction}
                loading={climbPredictionLoading}
                signedIn={Boolean(user)}
                onLogin={() => { void signIn(); }}
              />}
            </div>
          ))}
        </div>
        {canPrepare && detailTab === "prepare" && climbPredictions.some(Boolean) && (
          <Text variant="caption" style={{ color: "var(--ink-4)" }}>
            <GlossaryText>{t("climbPrediction.disclaimer")}</GlossaryText>
          </Text>
        )}
      </div>
    )
  );

  /* Actions — 좁은 오른쪽 칸에서도 깔끔하게: 1줄 앱으로 보내기(주 동작, 칸 전체 폭),
            2줄 좋아요·시뮬레이터·GPX·공유·신고 아이콘, 3줄 조회수와 관리(삭제·숨기기) 아이콘을 한 줄 양끝에 둔다.
            관리 아이콘이 혼자 한 줄을 차지하지 않도록 조회수 줄 끝에 붙인다. */
  // 한 열 배치(모바일)에서는 오른쪽 칸이 본문 맨 끝으로 밀리므로 제목·수치 바로 아래에 둔다(#2488).
  const rideAction = rideInApp && courseId ? (
    <Button onClick={() => hostNavigate(courseRidePath(courseId))} variant="primary" block={!tablet}>
      {t("button.rideCourse")}
    </Button>
  ) : null;
  const courseActions = (
        <div data-testid="course-actions" style={{ ...COURSE_ACTION_STACK_STYLE, ...(singleColumn ? { paddingTop: 0, borderTop: "none" } : { marginTop: "var(--space-4)" }) }}>
          {rideInApp && courseId ? (
            <>
              {/* 앱 안: 이 코스로 바로 주행(주 동작), 내 코스에 저장(보조) */}
              {!tablet && rideAction}
              <Button onClick={() => hostNavigate(courseImportPath(courseId))} variant="secondary" block>
                {t("button.saveToMyCourses")}
              </Button>
            </>
          ) : (
            /* 앱으로 보내기 */
            <Button onClick={handleSendToApp} variant="primary" block>
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 18V6M12 6l-5 5M12 6l5 5"/>
                <rect x="3" y="14" width="18" height="7" rx="2"/>
              </svg>
              {t("button.sendToApp")}
            </Button>
          )}

          <div data-testid="course-action-icons" style={COURSE_INLINE_WRAP_STYLE}>
            {/* Like */}
            {user && (
              <Button
                onClick={handleToggleLike}
                disabled={likeLoading} variant="secondary"
                aria-pressed={liked} aria-label={t("button.likeCount", { count: course.likeCount })}
                style={liked ? { color: "var(--lime)", borderColor: "var(--lime)" } : undefined}
              >
                <svg className="w-4 h-4" fill={liked ? "currentColor" : "none"} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                </svg>
                {t("button.likeCount", { count: course.likeCount })}
              </Button>
            )}

            {/* 보조 동작(시뮬레이터·GPX·공유·신고)은 작은 아이콘으로 — 좋아요와 앱으로 보내기만 글자 버튼으로 둔다. */}
            {/* 계산기는 준비 탭에 있다. 옛 /lab 주소는 계속 지원한다. */}
            {detailTab !== "prepare" && <IconButton variant="secondary" disabled={!canPrepare} onClick={() => setDetailTab("prepare")}
              aria-label={t("button.simulate")} title={t("button.simulate")} icon={<FlaskConical size={ICON_SIZE.md} />} />}

            {/* GPX Export — 앱 웹뷰는 파일을 저장하지 못해 브라우저에서 같은 코스를 연다. */}
            {hostNavigate ? <a href={browserUrl} data-embedded-open-external className={buttonClass({ variant: "secondary", iconOnly: true })}
              aria-label={t("button.exportInBrowser")} title={t("button.exportInBrowser")}><Download size={ICON_SIZE.md} aria-hidden="true" /></a>
            : <IconButton onClick={handleExportGpx} disabled={course.trackLoadState === "loading" || course.trackLoadState === "error"} variant="secondary" aria-label={t("button.export")} title={t("button.export")}
              icon={<Download size={ICON_SIZE.md} />} />}

            {/* Share */}
            <IconButton onClick={handleShare} variant="secondary" aria-label={t("button.share")} title={t("button.share")}
              icon={<Share2 size={ICON_SIZE.md} />} />
          </div>

          {/* 조회수(작은 글씨) + 신고·관리 아이콘(작성자 삭제·관리자 숨기기)을 같은 줄 양끝에. 좁은 칸에서 신고가 혼자 줄바꿈되지 않게 여기 둔다. */}
          <div data-testid="course-action-footer" style={COURSE_ACTION_FOOTER_STYLE}>
            <span data-testid="course-view-count" className="text-[length:var(--fs-xs)] flex items-center" style={{ color: "var(--ink-4)", gap: "var(--space-1)" }}>
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              </svg>
              {course.viewCount}
            </span>

            {(user || isOwner || isAdmin) && (
              <div data-testid="course-action-manage" className="flex items-center" style={{ gap: "var(--space-2)" }}>
                {user && (
                  <IconButton onClick={() => setReportOpen(true)} variant="ghost" size="sm" aria-label={t("report.button")} title={t("report.button")}
                    icon={<Flag size={ICON_SIZE.sm} />} />
                )}
                {isOwner && (
                  <IconButton onClick={handleDelete} loading={deleting} variant="danger" size="sm"
                    aria-label={t("button.delete")} title={t("button.delete")} icon={<Trash2 size={ICON_SIZE.sm} />} />
                )}
                {isAdmin && (
                  <IconButton data-testid="O2-1" ref={unhideButtonRef}
                    onClick={() => handleToggleHidden(course.hidden !== true)}
                    loading={moderating} variant="secondary" size="sm"
                    style={{ color: course.hidden === true ? "var(--lime)" : "var(--rose)", borderColor: course.hidden === true ? "var(--lime)" : "var(--rose)" }}
                    aria-label={course.hidden === true ? t("admin.unhide") : t("admin.hide")} title={course.hidden === true ? t("admin.unhide") : t("admin.hide")}
                    icon={course.hidden === true ? <Eye size={ICON_SIZE.sm} /> : <EyeOff size={ICON_SIZE.sm} />} />
                )}
              </div>
            )}
          </div>
        </div>
  );

  return (
<GlossaryProvider scopeKey={`${courseId}:${detailTab}`}>
    <div className="site-shell course-detail-surface" style={COURSE_PAGE_STACK_STYLE}>
      {parentLink}
      {/* Toast (portal to body to avoid Leaflet stacking context) */}
      {toast && createPortal(
        <div className="fixed top-4 left-1/2 -translate-x-1/2 text-[length:var(--fs-sm)] rounded-[var(--r-lg)]" style={COURSE_TOAST_STYLE}>
          {toast}
        </div>,
        document.body,
      )}

      <Modal open={reportOpen} onClose={() => { if (!reporting) setReportOpen(false); }} title={t("report.title")} maxWidth="max-w-sm" busy={reporting} layer={9999}>
        <div style={{ ...COURSE_INFO_SECTION_STYLE, gap: "var(--space-3)" }}>
          <label className="block text-[length:var(--fs-sm)]" style={{ color: "var(--ink-2)" }} htmlFor="course-report-reason">{t("report.reason")}</label>
          <DropdownSelect className="course-report-reason" menuZIndex={10000} id="course-report-reason" label={t("report.reason")} value={reportReason}
            disabled={reporting} onChange={value => setReportReason(value as ReportReason)}
            options={REPORT_REASONS.map(reason => ({ value: reason, label: t(`report.reason.${reason}`) }))} />
          <div style={{ ...COURSE_INLINE_WRAP_STYLE, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setReportOpen(false)} disabled={reporting}>{t("button.cancel")}</Button>
            <Button type="button" variant="primary" onClick={handleReportCourse} disabled={reporting}>{reporting ? t("report.submitting") : t("report.submit")}</Button>
          </div>
        </div>
      </Modal>

      {/* 히어로 — 지도 위에 코스 정체성을 얹는다. 대회 페이지와 같은 셸이되
          날짜·정원 슬롯이 없다는 점이 코스임을 형태로 알린다. */}
      <div className="course-hero" style={{ position: "relative", borderRadius: "var(--r-lg)", overflow: "hidden" }}>
      {/* 폴리라인이 없는 코스도 제목이 떠 있지 않게 배경을 깔아둔다. */}
      {!course.polyline && <div className="course-hero-fallback" />}
      {course.polyline && (
        <ErrorBoundary key={course.id} fallback={() => <ErrorState compact />}><Suspense fallback={<LoadingSkeleton kind="chart" />}><RouteMap
          polyline={course.polyline}
          height="h-80"
          fallbackHeight="h-40 sm:h-48"
          interactive
          rounded={false}
          markerPosition={markerPosition}
          flyToPosition={flyToPosition}
          waypoints={waypointRows.map((row, index) => ({
            lat: row.location[0],
            lon: row.location[1],
            name: row.name ?? t("waypoint.unnamed"),
            icon: row.lane === "AID" ? <Banana size={ICON_SIZE.md} aria-hidden="true" /> : row.lane === "KOM" ? <Mountain size={ICON_SIZE.md} aria-hidden="true" /> : row.lane === "CUT" ? <Timer size={ICON_SIZE.md} aria-hidden="true" /> : <Flag size={ICON_SIZE.md} aria-hidden="true" />,
            // 이름으로 비교하면 같은 이름이 여럿일 때 전부 켜지고, 이름 없는 지점은
            // 선택해도 안 켜진다. 인덱스로 판정한다.
            active: activeWaypointIndex === index,
          }))}
          photos={[
            ...(course.photos?.map((p, i) => ({
              id: `course-photo-${i}`,
              url: p.url,
              location: p.location,
              caption: p.caption ?? p.attribution,
            })) ?? []),
            ...userPhotos.map((p) => ({
              id: `user-photo-${p.id}`,
              url: p.url,
              location: p.location,
              caption: p.caption ?? p.uploaderNickname,
            })),
        ]}
        /></Suspense></ErrorBoundary>
      )}
        <div className="course-hero-overlay" aria-hidden="true" />
        <div className="course-hero-content">
          <span className="course-kind-slot">{t("kind.course")}</span>
          {/* 코스 편집은 제목 옆 연필 아이콘으로 — 통계 줄의 큰 버튼 대신 편집 대상 곁에 둔다. */}
          <div className={tablet ? "flex items-center flex-wrap w-full" : "flex items-start"} style={{ gap: "var(--space-1)" }}>
            <h1 data-testid="D2-0" className="course-hero-title flex-1 min-w-0">{course.name}</h1>
            {canEdit && !editing && (
              <IconButton variant="ghost" size="sm" aria-label={t("button.edit")} title={t("button.edit")}
                icon={<Pencil size={ICON_SIZE.sm} />} onClick={startEditing} />
            )}
            {tablet && rideAction}
          </div>
          <div className="course-hero-chips">
            {officialCourse && <Chip variant="accent">{t("badge.official")}</Chip>}
            {courseSportsFromData(course.sports)?.map((sport) => <Chip key={sport} variant="default">{t(`edit.sports.${sport}`)}</Chip>)}
            {isAdmin && course.hidden === true && <Chip variant="accent"><Resolvable resolve={{ onClick: () => { if (unhideButtonRef.current) revealFocusTarget(unhideButtonRef.current); } }}>{t("admin.hiddenBadge")}</Resolvable></Chip>}
            {course.regions.map((r) => (
              <Chip key={r} variant="accent">{r}</Chip>
            ))}
          </div>
        </div>
      </div>

      {/* 통계 스트립 — 히어로에 용접해 첫 화면에서 규모가 읽히게 한다. */}
      {courseAnalysisNote && (
        <Text as="div" variant="caption" tone="tertiary" style={{ marginTop: "var(--space-2)" }}>
          {t(courseAnalysisNote)}
        </Text>
      )}
      <div className="course-statstrip-wrap">
      <div className="course-statstrip">
        {[
          { k: t("distance"), v: (course.distance / 1000).toFixed(1), u: "km" },
          {
            k: t("elevationGainShort"),
            // 정본이 있으면 스무딩된 값을, 값 없는 상태면 숫자 대신 —.
            v: courseAnalysis.envelope
              ? (canonicalDisplayShowsValue(courseAnalysis.display ?? "loading") && courseAnalysis.envelope.data
                  ? String(Math.round(courseAnalysis.envelope.data.elevationGainM))
                  : "—")
              : String(Math.round(course.elevationGain)),
            u: "m",
          },
          { k: t("elevationHigh"), v: String(Math.round(course.elevationHigh)), u: "m" },
          { k: t("metrics.ascentRatio"), v: course.averageGrade.toFixed(1), u: "%", help: t("metrics.ascentRatioHelp") },
          { k: t("maxGrade"), v: course.maximumGrade.toFixed(1), u: "%", help: t("maxGradeHelp") },
        ].map((cell) => (
          <div key={cell.k} className="course-stat">
            <Text as="div" variant="eyebrow">{cell.help ? <InfoTip title={cell.k} content={cell.help} label={cell.k}>{cell.k}</InfoTip> : cell.k}</Text>
            <div><Text variant="dataMedium">{cell.v}</Text><Text variant="unit">{cell.u}</Text></div>
          </div>
        ))}
      </div>
      </div>

      {singleColumn && <Card>{courseActions}</Card>}

      <TabNav tabs={[{ id: "overview", label: t("detailTabs.overview"), specId: "D2-T" }, ...(canPrepare ? [{ id: "prepare", label: t("detailTabs.prepare"), specId: "D2-T" }] : []), ...(canEdit ? [{ id: "edit", label: t("button.edit"), specId: "D2-T" }] : [])]} activeTab={detailTab === "edit" && !canEdit ? "overview" : detailTab} onChange={(tab) => { setDetailTab(tab); if (tab === "edit" && canEdit) startEditing(); else setEditing(false); }} />
      {canPrepare && detailTab === "prepare" && climbSection && <Card data-testid="D2-2">{climbSection}</Card>}
      {canPrepare && detailTab === "prepare" && <ErrorBoundary fallback={() => <ErrorState compact />}><Suspense fallback={<LoadingSkeleton kind="card" />}><LabPage presetCourseId={courseId ?? course.id} embedded /></Suspense></ErrorBoundary>}
      {/* 본문 2단 — 넓은 열에 프로필·경유지·사진, 좁은 열에 정보와 액션. */}
      <div data-testid="D2-1" className="course-body">
        <div data-testid="D2-1" className="course-col" style={canPrepare && detailTab === "prepare" || (detailTab === "edit" && canEdit) ? { display: "none" } : undefined}>
      {/* Photo Gallery */}
      {((course.photos && course.photos.length > 0) || userPhotos.length > 0 || user) && (
        <Card>
          <div className="flex items-center justify-between" style={{ marginBottom: "var(--space-3)" }}>
            <Text as="h3" variant="title">{t("photo.title")}</Text>
            {user && (
              <>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
                <Button
                  onClick={() => photoInputRef.current?.click()}
                  disabled={uploading} variant="primary" size="sm" className="disabled:opacity-50"
                >
                  {uploading ? (
                    <>
                      <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      {t("button.uploadingPhoto")}
                    </>
                  ) : (
                    <>
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                      </svg>
                      {t("button.addPhoto")}
                    </>
                  )}
                </Button>
              </>
            )}
          </div>
          {((course.photos && course.photos.length > 0) || userPhotos.length > 0) && (
            <div className="flex overflow-x-auto scrollbar-thin" style={{ gap: "var(--space-3)", paddingBottom: "var(--space-2)" }}>
              {course.photos?.map((photo, i) => (
                <div key={`auto-${i}`} className="flex-shrink-0 group relative">
                  <img
                    src={photo.url}
                    alt={photo.caption || t("photo.title") + ` ${i + 1}`}
                    className="h-40 w-auto rounded-[var(--r-lg)] object-cover cursor-pointer hover:opacity-90 transition-opacity"
                    onClick={() => {
                      setFlyToPosition(null);
                      setTimeout(() => setFlyToPosition(photo.location), 10);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  />
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent rounded-b-lg px-2 py-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <p className="text-[length:var(--fs-xs)] text-[var(--ink-0)]/80 truncate">{photo.attribution}</p>
                  </div>
                </div>
              ))}
              {userPhotos.map((photo) => (
                <div key={`user-${photo.id}`} className="flex-shrink-0 group relative">
                  <img
                    src={photo.url}
                    alt={photo.caption || t("photo.userPhoto")}
                    className="h-40 w-auto rounded-[var(--r-lg)] object-cover cursor-pointer hover:opacity-90 transition-opacity"
                    onClick={() => {
                      setFlyToPosition(null);
                      setTimeout(() => setFlyToPosition(photo.location), 10);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  />
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent rounded-b-lg px-2 py-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <p className="text-[length:var(--fs-xs)] text-[var(--ink-0)]/80 truncate">{photo.uploaderNickname}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          {(!course.photos || course.photos.length === 0) && userPhotos.length === 0 && user && (
            <p className="text-[length:var(--fs-sm)] text-center" style={{ color: "var(--ink-3)", paddingBlock: "var(--space-4)" }}>
              {t("empty.noPhotos")}
            </p>
          )}
        </Card>
      )}

      {/* 고도 파일은 제목·거리·지도와 별도로 준비한다. */}
      {course.trackLoadState === "loading" && <LoadingSkeleton kind="chart" />}
      {course.trackLoadState === "error" && <ErrorState title={t("error.trackLoadFailed")} onRetry={retryCourse} />}
      {/* Elevation Chart */}
      {Array.isArray(course.elevationProfile) && course.elevationProfile.length > 0 && (
        <Card style={{ "--profile-axis-width": `${ELEVATION_PLOT_AXIS_WIDTH}px` } as React.CSSProperties}>
          <ErrorBoundary key={course.id} fallback={() => <ErrorState compact />}><Suspense fallback={<LoadingSkeleton kind="chart" />}><CourseStageProfile
            data={course.elevationProfile.map((p) => ({ distance: p.d, elevation: p.e }))}
            onHoverIndex={handleElevHover}
          /></Suspense></ErrorBoundary>
          {waypointLaneRows.length > 0 && (
            <div className="course-lanes">
              {waypointLaneRows.map((group) => (
                <div key={group.lane} className="course-lane-row">
                  <span className="course-lane-name">
                    <i aria-hidden="true" style={{ background: LANE_DEFS[group.lane].color }} />
                    {t(laneLabelKey(group.lane, "course"))}
                  </span>
                  <span className="course-lane-track">
                    {group.items.map((item) => {
                      const index = item.index;
                      const selected = selectedWaypoint === index;
                      return (
                        <button
                          key={`${item.index}`}
                          type="button"
                          className={buttonClass({ variant: "ghost", className: "course-pip" })}
                          aria-pressed={selected}
                          data-hover={hoveredWaypoint === index ? "1" : undefined}
                          data-selected={selected ? "1" : undefined}
                          style={waypointPipAnchorStyle(item.ratio)}
                          onMouseEnter={() => setHoveredWaypoint(index)}
                          onMouseLeave={() => setHoveredWaypoint(null)}
                          onFocus={() => setHoveredWaypoint(index)}
                          onBlur={() => setHoveredWaypoint(null)}
                          onClick={() => selectWaypoint(index)}
                        >
                          <i aria-hidden="true" style={{ background: LANE_DEFS[group.lane].color }} />
                          <span>{item.name ?? t("waypoint.unnamed")}</span>
                          <span className="course-pip-km">{item.km.toFixed(1)}</span>
                        </button>
                      );
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 경유지 — 서버에 저장된 관심 지점. 표가 고도 차트의 텍스트 대안 역할을 겸한다. */}
      {waypointRows.length > 0 && (
        <Card>
          <div className="flex items-center justify-between" style={{ marginBottom: "var(--space-3)" }}>
            <Text as="h2" variant="title">{t("waypoint.section")}</Text>
            <Text variant="caption" style={{ color: "var(--ink-3)" }}>
              {t("waypoint.count", { count: waypointRows.length })}
            </Text>
          </div>
          <div style={{ overflowX: "auto", overscrollBehavior: "contain" }}>
            <table className="course-wp-table">
              <caption className="sr-only">{t("waypoint.tableCaption")}</caption>
              <thead>
                <tr>
                  <th scope="col" className="r">#</th>
                  <th scope="col">{t("waypoint.colName")}</th>
                  <th scope="col">{t("waypoint.colType")}</th>
                  <th scope="col" className="r">{t("distance")}</th>
                </tr>
              </thead>
              <tbody>
                {waypointRows.map((row, index) => (
                  <tr
                    key={`${index}-${row.km}`}
                    aria-selected={selectedWaypoint === index}
                    data-hover={hoveredWaypoint === index ? "1" : undefined}
                    onMouseEnter={() => setHoveredWaypoint(index)}
                    onMouseLeave={() => setHoveredWaypoint(null)}
                  >
                    <td className="r course-wp-idx">{String(index + 1).padStart(2, "0")}</td>
                    <td>
                      <button type="button" className={buttonClass({ variant: "ghost", className: "course-wp-btn" })} onClick={() => selectWaypoint(index)}>
                        {row.name ?? t("waypoint.unnamed")}
                      </button>
                      {row.note && <div className="course-wp-note">{row.note}</div>}
                    </td>
                    <td>
                      <span className="course-lane-tag" style={{ color: LANE_DEFS[row.lane].color }}>
                        <i aria-hidden="true" style={{ background: LANE_DEFS[row.lane].color }} />
                        {t(laneLabelKey(row.lane, "course"))}
                      </span>
                    </td>
                    <td className="r course-wp-km">{row.km.toFixed(1)} km</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

        </div>

        <aside className="course-rail">
      {/* Header + Info */}
      <Card>
        {editing ? (
          /* ── Edit Mode ────────────────────────────────────────── */
          <div style={{ ...COURSE_INFO_SECTION_STYLE, gap: "var(--space-3)" }}>
            <div style={COURSE_INFO_SECTION_STYLE}>
              <label htmlFor="course-inline-name" className="course-edit-label" style={{ display: "block" }}><Text variant="body">{t("form.courseName")}</Text></label>
              <Input id="course-inline-name" data-testid="D2-3"
                ref={nameInputRef}
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={50}
                className="w-full"

              />
              <div className="text-[length:var(--fs-xs)] text-right" style={{ color: "var(--ink-4)" }}>{t("form.charLimit", { current: editName.length, max: 50 })}</div>
            </div>
            <div style={COURSE_INFO_SECTION_STYLE}>
              <label htmlFor="course-inline-description" className="course-edit-label" style={{ display: "block" }}><Text variant="body">{t("form.description")}</Text></label>
              <Textarea id="course-inline-description"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                maxLength={200}
                rows={3}
                className="w-full"

              />
              <div className="text-[length:var(--fs-xs)] text-right" style={{ color: "var(--ink-4)" }}>{t("form.charLimit", { current: editDesc.length, max: 200 })}</div>
            </div>
            <CourseSportField value={editSport} onChange={setEditSport} />
            <div style={COURSE_INLINE_WRAP_STYLE}>
              <Button
                onClick={handleSaveEdit}
                disabled={saving} variant="primary" className="disabled:opacity-50"
              >
                {saving ? t("button.saving") : t("button.save")}
              </Button>
              <Button size="sm"
                onClick={cancelEditing} variant="ghost"
              >
                {t("button.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          /* ── View Mode ────────────────────────────────────────── */
          <div style={COURSE_INFO_STACK_STYLE}>
            <div style={COURSE_INFO_SECTION_STYLE}>
              {course.description && (
                <p className="text-[length:var(--fs-sm)]" style={{ color: "var(--ink-2)" }}>{course.description}</p>
              )}
            </div>

            {displayTags.length > 0 && (
              <div style={COURSE_INFO_SECTION_STYLE}>
                <Text as="div" variant="eyebrow">{t("tagSection")}</Text>
                <div style={{ ...COURSE_INLINE_WRAP_STYLE, gap: "var(--space-2)" }}>
                  {displayTags.map((tag) => (
                    <Chip key={tag} variant="default" style={{ fontSize: "var(--fs-2xs)", padding: "var(--space-1) var(--space-2)" }}>
                      {courseTagLabel(tag)}
                    </Chip>
                  ))}
                </div>
              </div>
            )}

            {/* Creator */}
            <div style={{ ...COURSE_INLINE_WRAP_STYLE, alignItems: "center" }}>
              <Avatar
                name={creatorName}
                imageUrl={course.creatorProfileImage}
                size="sm"
                userId={course.creatorId}
              />
              <div>
                {officialCourse ? (
                  <Text as="div" variant="body" style={{ fontWeight: 600, color: "var(--ink-1)" }}>
                    {creatorName}
                  </Text>
                ) : (
                  <Link
                    to={`/athlete/${course.creatorId}`}
                    className="text-[length:var(--fs-sm)] font-medium transition-colors hover:underline"
                    style={{ color: "var(--ink-1)" }}
                  >
                    {creatorName}
                  </Link>
                )}
                <div className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-4)" }}>
                  {new Date(course.createdAt).toLocaleDateString(localeTag())} {t("creator.registered")}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Climb badges */}
        {detailTab === "overview" && climbSection}

        {/* 이 코스의 세그먼트 — 정방향 역링크(#495) */}
        {linkedSegments.length > 0 && (
          <div style={{ ...COURSE_INFO_SECTION_STYLE, marginTop: "var(--space-4)" }}>
            <Text as="div" variant="eyebrow">{t("courseSegments")}</Text>
            <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: "var(--space-2)" }}>
              {linkedSegments.map((s) => (
                <Link key={s.id} to={`/segment/${s.id}`}>
                  <Card padding="compact" className="hover:border-[var(--lime)]/50 transition-colors" style={{ borderRadius: "var(--r-lg)" }}>
                    <div style={COURSE_INLINE_WRAP_STYLE}>
                      {s.climbCategory >= 1 && <span className="text-[length:var(--fs-xs)] rounded-[var(--r-sm)] font-bold" style={{ background: "var(--bg-3)", color: "var(--lime)", padding: "var(--space-1) var(--space-2)" }}>{s.climbCategory >= 5 ? "HC" : `Cat ${s.climbCategory}`}</span>}
                      <span className="font-semibold text-[length:var(--fs-sm)] truncate" style={{ color: "var(--ink-0)" }}>{s.name}</span>
                    </div>
                    <div className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-1)" }}>{(s.distance / 1000).toFixed(1)}km · {s.averageGrade.toFixed(1)}%</div>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}

        {!singleColumn && courseActions}
      </Card>
        </aside>
      </div>

      {canPrepare && detailTab === "prepare" && <CourseRidePlanSection courseId={courseId ?? course.id} isOwner={isOwner} user={user}
        onSignIn={() => { void signIn(); }} />}

    </div></GlossaryProvider>
  );
}

export function ClimbPredictionStatus({
  prediction,
  loading,
  signedIn,
  onLogin,
}: {
  prediction: ClimbPrediction | null;
  loading: boolean;
  signedIn: boolean;
  onLogin: () => void;
}) {
  const { t } = useTranslation("course");
  if (loading) {
    return (
      <Text as="div" variant="caption" style={{ color: "var(--ink-4)", marginTop: "var(--space-2)" }}>
        {t("climbPrediction.loading")}
      </Text>
    );
  }
  if (prediction) {
    return (
      <Text as="div" variant="bodyMedium" style={{ color: "var(--ink-1)", marginTop: "var(--space-2)" }}>
        <GlossaryText>{t("climbPrediction.result", {
          duration: formatClimbDuration(prediction.totalSec),
          wkg: prediction.wattsPerKg.toFixed(1),
        })}</GlossaryText>
      </Text>
    );
  }
  if (!signedIn) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="course-climb-prediction"
        onClick={onLogin}
        style={{ color: "var(--lime)", marginTop: "var(--space-2)" }}
      >
        {t("climbPrediction.login")}
      </Button>
    );
  }
  return (
    <Link
      to="/coach/condition?sport=bike#thresholds"
      className="course-climb-prediction block text-[length:var(--fs-xs)] hover:underline"
      style={{ color: "var(--lime)", marginTop: "var(--space-2)" }}
    >
      {t("climbPrediction.addMetrics")}
    </Link>
  );
}
