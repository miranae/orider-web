import { Mountain, Zap, Route, type LucideIcon } from "lucide-react";
import SegmentSurface from "../features/segments/SegmentSurface";
import SegmentClimbCategory from "../features/segments/SegmentClimbCategory";
import GlossaryText from "../components/common/GlossaryText";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { localeTag } from "../utils/localeDate";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, startAfter, where, type DocumentData, type QueryDocumentSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { firestore, functions } from "../services/firebase";
import { logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import { useSegmentCreator } from "../hooks/useSegmentCreator";
import RouteMap from "../components/RouteMap";
import SegmentElevationInspector from "../features/segments/SegmentElevationInspector";
import PermissionGate from "../components/redesign/states/PermissionGate";
import { Resolvable } from "../components/redesign/states/Resolvable";
import { Alert, Button, Card, buttonClass, Input, Textarea } from "../theme/components";
import { deriveSegmentCategory, type SegmentCategory } from "../features/segmentCreation/category";
import { useUnsavedChangesGuard } from "../hooks/useUnsavedChangesGuard";
import { readClimbPromotionRange, resolveClimbPromotionIndices } from "../features/segmentCreation/climbPromotion";
import { ICON_SIZE } from "../theme/tokens/icon";
import { isIndoorActivity } from "../utils/indoorActivity";
import { getSportLabelKey } from "../utils/sportType";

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
  mapImageUrl: string | null;
  type: string;
  trainer: boolean;
}

interface StreamData {
  latlng?: [number, number][];
  altitude?: number[];
  distance?: number[];
  time?: number[];
}

const RANGE_STEP_CONTROLS: { point: "start" | "end"; labelKey: "creation.startPoint" | "creation.endPoint" }[] = [
  { point: "start", labelKey: "creation.startPoint" },
  { point: "end", labelKey: "creation.endPoint" },
];

type Category = SegmentCategory;

const ACTIVITY_CHOICES_PAGE_SIZE = 20;

// ── Helpers ──────────────────────────────────────────────────────────

function computeStats(
  altitude: number[],
  distance: number[],
): { distance: number; elevationGain: number; avgGrade: number; maxGrade: number; climbCategory: number } {
  if (altitude.length < 2) {
    return { distance: 0, elevationGain: 0, avgGrade: 0, maxGrade: 0, climbCategory: 0 };
  }

  const firstDist = distance[0] ?? 0;
  const lastDist = distance[distance.length - 1] ?? 0;
  const firstAlt = altitude[0] ?? 0;
  const lastAlt = altitude[altitude.length - 1] ?? 0;
  const totalDist = lastDist - firstDist;
  let elevGain = 0;
  let maxGrade = 0;

  for (let i = 1; i < altitude.length; i++) {
    const dAlt = (altitude[i] ?? 0) - (altitude[i - 1] ?? 0);
    const dDist = (distance[i] ?? 0) - (distance[i - 1] ?? 0);
    if (dAlt > 0) elevGain += dAlt;
    if (dDist > 0) {
      const grade = Math.abs((dAlt / dDist) * 100);
      if (grade > maxGrade && grade < 100) maxGrade = grade;
    }
  }

  const avgGrade = totalDist > 0 ? ((lastAlt - firstAlt) / totalDist) * 100 : 0;

  const grade = (elevGain / Math.max(totalDist, 1)) * 100;
  const score = elevGain * grade;
  let climbCategory = 0;
  if (score >= 8000) climbCategory = 5;
  else if (score >= 4000) climbCategory = 4;
  else if (score >= 2000) climbCategory = 3;
  else if (score >= 800) climbCategory = 2;
  else if (score >= 200) climbCategory = 1;

  return {
    distance: Math.round(totalDist),
    elevationGain: Math.round(elevGain),
    avgGrade: Math.round(avgGrade * 10) / 10,
    maxGrade: Math.round(maxGrade * 10) / 10,
    climbCategory,
  };
}

// 목록 데이터만으로 확실한 것만 거른다. 썸네일이 없다는 사실만으로는 경로 없음을 단정하지 않고,
// 그런 활동은 골랐을 때 스트림을 읽어 확인한다.
function sourceProblem(activity: ActivityItem, checkedNoRoute: ReadonlySet<string>): "noDistance" | "noRoute" | null {
  if (!(activity.summary.distance > 0)) return "noDistance";
  if (checkedNoRoute.has(activity.id)) return "noRoute";
  if (!activity.thumbnailTrack && !activity.mapImageUrl && isIndoorActivity(activity)) return "noRoute";
  return null;
}

function toActivityItem(id: string, d: DocumentData, untitled: string): ActivityItem {
  return {
    id,
    description: typeof d.description === "string" && d.description.trim() ? d.description.trim() : untitled,
    startTime: d.startTime ?? d.createdAt ?? Date.now(),
    summary: d.summary ?? { distance: 0, ridingTimeMillis: 0, elevationGain: 0 },
    thumbnailTrack: d.thumbnailTrack ?? "",
    mapImageUrl: d.mapImageUrl ?? null,
    type: d.type ?? "",
    trainer: d.trainer === true,
  };
}

// CLIMB_LABELS defined in component to use translations

// ── Sub-components ───────────────────────────────────────────────────

function StatsPanel({ stats, t }: { stats: ReturnType<typeof computeStats>; t: any }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 gap-x-6">
      <div className="border-l-2 border-[var(--lime)] pl-3">
        <div className="text-[length:var(--ft-body-size)] text-[var(--ink-2)]"><GlossaryText>{t("distance")}</GlossaryText></div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {(stats.distance / 1000).toFixed(2)} <span className="text-[length:var(--ft-body-size)] font-normal text-[var(--ink-2)]">km</span>
        </div>
      </div>
      <div className="border-l-2 border-[var(--lime)] pl-3">
        <div className="text-[length:var(--ft-body-size)] text-[var(--ink-2)]"><GlossaryText>{t("elevationGain")}</GlossaryText></div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {stats.elevationGain} <span className="text-[length:var(--ft-body-size)] font-normal text-[var(--ink-2)]">m</span>
        </div>
      </div>
      <div className="border-l-2 border-[var(--line)] pl-3">
        <div className="text-[length:var(--ft-body-size)] text-[var(--ink-2)]"><GlossaryText>{t("averageGrade")}</GlossaryText></div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {stats.avgGrade} <span className="text-[length:var(--ft-body-size)] font-normal text-[var(--ink-2)]">%</span>
        </div>
      </div>
      <div className="border-l-2 border-[var(--line)] pl-3">
        <div className="text-[length:var(--ft-body-size)] text-[var(--ink-2)]"><GlossaryText>{t("maxGrade")}</GlossaryText></div>
        <div className="text-[length:var(--fs-lg)] font-bold text-[var(--ink-0)]">
          {stats.maxGrade} <span className="text-[length:var(--ft-body-size)] font-normal text-[var(--ink-2)]">%</span>
        </div>
      </div>
    </div>
  );
}

// ── Main Component ───────────────────────────────────────────────────

export default function CreateSegmentPage() {
  return <SegmentSurface><CreateSegmentContent /></SegmentSurface>;
}

function CreateSegmentContent() {
  const { t } = useTranslation("segment");
  const { t: tCommon } = useTranslation("common");
  const { user, loading: authLoading, signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activityId = searchParams.get("activityId");
  const climbPromotionRange = useMemo(() => readClimbPromotionRange(searchParams), [searchParams]);
  const isClimbPromotion = searchParams.get("category") === "climb" && climbPromotionRange != null;
  const { createProposal, loading: submitting, error: submitError } = useSegmentCreator();

  const CATEGORY_INFO: Record<Category, { icon: LucideIcon; label: string; desc: string }> = {
    climb: { icon: Mountain, label: t("form.categoryClimb"), desc: t("form.categoryClimbDesc") },
    sprint: { icon: Zap, label: t("form.categorySprint"), desc: t("form.categorySprintDesc") },
    flat: { icon: Route, label: t("form.categoryFlat"), desc: t("form.categoryFlatDesc") },
  };

  // Activity
  const [selectedActivity, setSelectedActivity] = useState<ActivityItem | null>(null);
  const [activityChoices, setActivityChoices] = useState<ActivityItem[]>([]);
  const [loadingActivityChoices, setLoadingActivityChoices] = useState(false);
  const [activityChoiceError, setActivityChoiceError] = useState<string | null>(null);
  // 활동 목록 불러오기 실패 문구를 누르면 다시 읽는다.
  const [activityChoiceAttempt, setActivityChoiceAttempt] = useState(0);
  const [nextChoicesAfter, setNextChoicesAfter] = useState<QueryDocumentSnapshot | null>(null);
  const [loadingMoreChoices, setLoadingMoreChoices] = useState(false);
  const [moreChoicesFailed, setMoreChoicesFailed] = useState(false);
  const choicesGenRef = useRef(0);
  // 골라 봤더니 경로가 없던 활동 — 목록으로 돌아오면 다시 고를 수 없게 표시한다.
  const [checkedNoRoute, setCheckedNoRoute] = useState<ReadonlySet<string>>(() => new Set());

  // Streams
  const [streams, setStreams] = useState<StreamData | null>(null);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  // 불러오기 실패(GPS 없음이 아님)일 때만 오류 문구를 눌러 다시 불러온다. 늦은 응답은 최신 요청만 반영한다.
  const [streamRetryable, setStreamRetryable] = useState(false);
  const streamLoadGenRef = useRef(0);

  // Range selection (start > end means reversed direction)
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const reversed = rangeStart > rangeEnd;

  // Info
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Category>("climb");
  const categoryTouchedRef = useRef(false);

  // Success
  const [createdSegmentId, setCreatedSegmentId] = useState<string | null>(null);

  // ── Keyboard arrow keys for fine-tuning range ──
  useEffect(() => {
    if (createdSegmentId || !streams?.latlng) return;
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
  }, [createdSegmentId, streams, rangeStart, rangeEnd]);

  // ── Load activity and streams ──
  const loadActivityStreams = useCallback(async (aid: string) => {
    const gen = ++streamLoadGenRef.current;
    const isCurrent = () => gen === streamLoadGenRef.current;
    setLoadingStreams(true);
    setStreams(null);
    setStreamError(null);
    setStreamRetryable(false);
    categoryTouchedRef.current = false;

    try {
      const actDoc = await getDoc(doc(firestore, "activities", aid));
      if (!isCurrent()) return;
      if (actDoc.exists()) {
        const d = actDoc.data();
        setSelectedActivity(toActivityItem(actDoc.id, d, t("activityPicker.untitled")));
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
        setCheckedNoRoute((prev) => new Set(prev).add(aid));
        return;
      }

      setStreams(data);
      const promotedRange = data.distance && climbPromotionRange
        ? resolveClimbPromotionIndices(data.distance, climbPromotionRange)
        : null;
      setRangeStart(promotedRange?.startIndex ?? 0);
      setRangeEnd(promotedRange?.endIndex ?? data.latlng.length - 1);
      categoryTouchedRef.current = Boolean(promotedRange && isClimbPromotion);
      setCategory("climb");
    } catch (err: unknown) {
      logClientError("CreateSegmentPage.loadStreams", err, { activityId: aid });
      if (!isCurrent()) return;
      const fbErr = err as { code?: string; message?: string; details?: unknown };
      const code = fbErr.code ?? "unknown";
      const msg = fbErr.message ?? String(err);
      setStreamError(t("error.streamLoadFailed", { code, message: msg }));
      setStreamRetryable(true);
    } finally {
      if (isCurrent()) setLoadingStreams(false);
    }
  }, [climbPromotionRange, isClimbPromotion, t]);

  // 계정이 바뀌면 이전 계정으로 나간 불러오기 결과를 버린다.
  useEffect(() => { streamLoadGenRef.current += 1; }, [user?.uid]);

  useEffect(() => {
    if (!user || !activityId) return;
    loadActivityStreams(activityId);
  }, [user, activityId, loadActivityStreams]);

  const fetchActivityChoices = useCallback(async (uid: string, after: QueryDocumentSnapshot | null) => {
    const snap = await getDocs(
      query(
        collection(firestore, "activities"),
        where("userId", "==", uid),
        where("deletedAt", "==", null),
        orderBy("startTime", "desc"),
        ...(after ? [startAfter(after)] : []),
        limit(ACTIVITY_CHOICES_PAGE_SIZE),
      ),
    );
    return {
      items: snap.docs.map((activityDoc) => toActivityItem(activityDoc.id, activityDoc.data(), t("activityPicker.untitled"))),
      next: snap.docs.length === ACTIVITY_CHOICES_PAGE_SIZE ? snap.docs[snap.docs.length - 1]! : null,
    };
  }, [t]);

  useEffect(() => {
    if (!user || activityId) return;
    const gen = ++choicesGenRef.current;
    setLoadingActivityChoices(true);
    setActivityChoiceError(null);
    setNextChoicesAfter(null);
    setLoadingMoreChoices(false);
    setMoreChoicesFailed(false);
    (async () => {
      try {
        const page = await fetchActivityChoices(user.uid, null);
        if (gen !== choicesGenRef.current) return;
        setActivityChoices(page.items);
        setNextChoicesAfter(page.next);
      } catch (err) {
        logClientError("CreateSegmentPage.loadActivityChoices", err, { userId: user.uid });
        if (gen === choicesGenRef.current) setActivityChoiceError(t("error.activityChoicesFailed"));
      } finally {
        if (gen === choicesGenRef.current) setLoadingActivityChoices(false);
      }
    })();
    return () => { choicesGenRef.current += 1; };
  }, [activityId, t, user, activityChoiceAttempt, fetchActivityChoices]);

  // 실패하면 읽은 목록과 커서를 그대로 둬서 같은 버튼으로 다시 시도한다.
  const loadMoreActivityChoices = async () => {
    if (!user || !nextChoicesAfter || loadingMoreChoices) return;
    const gen = choicesGenRef.current;
    setLoadingMoreChoices(true);
    setMoreChoicesFailed(false);
    try {
      const page = await fetchActivityChoices(user.uid, nextChoicesAfter);
      if (gen !== choicesGenRef.current) return;
      setActivityChoices((prev) => [...prev, ...page.items]);
      setNextChoicesAfter(page.next);
    } catch (err) {
      logClientError("CreateSegmentPage.loadMoreActivityChoices", err, { userId: user.uid });
      if (gen === choicesGenRef.current) setMoreChoicesFailed(true);
    } finally {
      if (gen === choicesGenRef.current) setLoadingMoreChoices(false);
    }
  };

  // ── Computed ──
  const lowIdx = Math.min(rangeStart, rangeEnd);
  const highIdx = Math.max(rangeStart, rangeEnd);

  const segmentStats = useMemo(() => {
    if (!streams?.altitude || !streams?.distance) return null;
    if (lowIdx === highIdx) return null;
    const altSlice = streams.altitude.slice(lowIdx, highIdx + 1);
    const distSlice = streams.distance.slice(lowIdx, highIdx + 1);
    if (reversed) {
      const altRev = [...altSlice].reverse();
      const totalDist = (distSlice[distSlice.length - 1] ?? 0) - (distSlice[0] ?? 0);
      const distRev = altRev.map((_, i) => {
        const origIdx = altSlice.length - 1 - i;
        return totalDist - ((distSlice[origIdx] ?? 0) - (distSlice[0] ?? 0));
      });
      return computeStats(altRev, distRev);
    }
    return computeStats(altSlice, distSlice);
  }, [streams, lowIdx, highIdx, reversed]);

  useEffect(() => {
    if (!segmentStats || categoryTouchedRef.current) return;
    setCategory(deriveSegmentCategory(segmentStats));
  }, [segmentStats]);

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
    if (!streams?.latlng) return errors;
    const pointCount = highIdx - lowIdx + 1;
    if (pointCount < 30) errors.push(t("creation.pointsNeeded", { count: pointCount }));
    if (segmentStats && segmentStats.distance < 300) {
      errors.push(t("creation.distanceNeeded", { distance: segmentStats.distance }));
    }
    return errors;
  }, [streams, lowIdx, highIdx, segmentStats, t]);

  const isFormValid = name.length >= 2 && name.length <= 50 && rangeValidation.length === 0;
  const rangeChanged = streams?.latlng ? rangeStart !== 0 || rangeEnd !== streams.latlng.length - 1 : false;
  const isDirty = !createdSegmentId && (
    Boolean(name.trim()) ||
    Boolean(description.trim()) ||
    categoryTouchedRef.current ||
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

  const startKm = streams?.distance ? (streams.distance[rangeStart] ?? 0) / 1000 : 0;
  const endKm = streams?.distance ? (streams.distance[rangeEnd] ?? 0) / 1000 : 0;
  const totalKm = streams?.distance ? (streams.distance[streams.distance.length - 1] ?? 0) / 1000 : 0;
  const selectedKm = Math.abs(endKm - startKm);
  const formatActivityMeta = (activity: ActivityItem) => {
    const date = new Date(activity.startTime).toLocaleDateString(localeTag());
    const distanceKm = activity.summary.distance > 0 ? `${(activity.summary.distance / 1000).toFixed(1)} km` : null;
    const elev = activity.summary.elevationGain > 0 ? `↑${Math.round(activity.summary.elevationGain)} m` : null;
    return [date, distanceKm, elev].filter(Boolean).join(" · ");
  };

  const handleRangeChange = useCallback((s: number, e: number) => {
    setRangeStart(s);
    setRangeEnd(e);
  }, []);

  const adjustRangePoint = useCallback((point: "start" | "end", delta: number) => {
    const maxIdx = (streams?.latlng?.length ?? 1) - 1;
    const clamp = (value: number) => Math.max(0, Math.min(maxIdx, value));
    if (point === "start") setRangeStart((prev) => clamp(prev + delta));
    else setRangeEnd((prev) => clamp(prev + delta));
  }, [streams?.latlng?.length]);

  // ── Submit ──
  const handleSubmit = async () => {
    if (submitting || !selectedActivity || !segmentStats || !isFormValid) return;
    // rangeStart/rangeEnd encode direction: start > end means reversed
    // Server always expects startIndex < endIndex, so use lowIdx/highIdx
    const result = await createProposal({
      activityId: selectedActivity.id,
      startIndex: lowIdx,
      endIndex: highIdx,
      name,
      description,
      category,
    });
    if (result) setCreatedSegmentId(result.segmentId);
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
      <div style={{ maxWidth: 720, margin: "0 auto", padding: "48px 24px" }}>
        <PermissionGate
          title={t("createAuth.title")}
          description={t("createAuth.description")}
          actionLabel={tCommon("button.loginGoogle")}
          onAction={() => { void signIn(); }}
        />
      </div>
    );
  }

  if (!activityId) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[length:var(--fs-2xl)] font-bold">{t("createTitle")}</h1>
          <p className="text-[length:var(--ft-body-size)] mt-1" style={{ color: "var(--ink-3)" }}>
            {t("activityPicker.description")}
          </p>
        </div>

        {loadingActivityChoices && (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <div className="w-8 h-8 border-4 border-[var(--lime)] border-t-transparent rounded-full animate-spin" />
            <p className="text-[length:var(--ft-body-size)] text-[var(--ink-2)]">{t("activityPicker.loading")}</p>
          </div>
        )}

        {!loadingActivityChoices && activityChoiceError && (
          <Card padding="none" style={{ padding: "var(--space-5)", textAlign: "center" }}>
            <p className="text-[length:var(--ft-body-size)]" style={{ color: "var(--rose)" }}><Resolvable resolve={{ onClick: () => setActivityChoiceAttempt((n) => n + 1) }}>{activityChoiceError}</Resolvable></p>
          </Card>
        )}

        {!loadingActivityChoices && !activityChoiceError && activityChoices.length === 0 && (
          <Card padding="none" style={{ padding: "var(--space-8)", textAlign: "center" }}>
            <p className="text-[length:var(--fs-md)] font-semibold" style={{ color: "var(--ink-0)" }}>{t("activityPicker.emptyTitle")}</p>
            <p className="text-[length:var(--ft-body-size)] mt-2" style={{ color: "var(--ink-3)" }}>{t("activityPicker.emptyDescription")}</p>
            <div className="flex flex-wrap justify-center mt-5" style={{ gap: "var(--space-2)" }}>
              <Link to="/athlete/me/activities" className={buttonClass({ variant: "primary", size: "sm" })}>
                {t("activityPicker.uploadAction")}
              </Link>
              <Link to="/explore/segments" className={buttonClass({ variant: "secondary", size: "sm" })}>
                {t("button.goBack")}
              </Link>
            </div>
          </Card>
        )}

        {!loadingActivityChoices && !activityChoiceError && activityChoices.length > 0 && (
          <Card padding="none" style={{ padding: 0 }}>
            <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {activityChoices.map((activity) => {
                const problem = sourceProblem(activity, checkedNoRoute);
                const content = (
                  <>
                    <div className="text-[length:var(--ft-body-size)] font-semibold" style={{ color: problem ? "var(--ink-3)" : "var(--ink-0)" }}>
                      {activity.description}
                    </div>
                    <div className="text-[length:var(--ft-body-size)] mt-1" style={{ color: "var(--ink-3)" }}>
                      {[tCommon(getSportLabelKey(activity.type) as "sport.ride"), formatActivityMeta(activity)].join(" · ")}
                    </div>
                    {problem && (
                      <div className="text-[length:var(--fs-sm)] mt-1" style={{ color: "var(--ink-3)" }}>
                        {t(`activityPicker.${problem}`)}
                      </div>
                    )}
                  </>
                );
                return (
                  <li key={activity.id} style={{ borderBottom: "1px solid var(--line-soft)" }}>
                    {problem ? (
                      <div aria-disabled="true" style={{ padding: "var(--space-4)" }}>{content}</div>
                    ) : (
                      <Link
                        to={`/segment/create?activityId=${encodeURIComponent(activity.id)}`}
                        className="block"
                        style={{ padding: "var(--space-4)", color: "inherit" }}
                      >
                        {content}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {!loadingActivityChoices && !activityChoiceError && nextChoicesAfter && (
          <div className="flex flex-col items-center" style={{ gap: "var(--space-2)" }}>
            {moreChoicesFailed && (
              <p role="alert" className="text-[length:var(--ft-body-size)]" style={{ color: "var(--rose)" }}>{t("activityPicker.loadMoreFailed")}</p>
            )}
            <Button variant="secondary" size="sm" disabled={loadingMoreChoices} onClick={() => { void loadMoreActivityChoices(); }}>
              {loadingMoreChoices ? t("activityPicker.loading") : t("activityPicker.loadMore")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  // ── Success ──
  if (createdSegmentId) {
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
          <p className="text-[var(--ink-2)] text-[length:var(--ft-body-size)] mb-1">{t("creation.successDesc")}</p>
          <p className="text-[var(--ink-3)] text-[length:var(--ft-body-size)] mb-6">{t("creation.successNote")}</p>
          <div className="flex gap-3 justify-center">
            <Link
              to={`/segment/${createdSegmentId}`}
              className="px-6 py-2.5 bg-[var(--lime)] text-[var(--bg-0)] font-medium rounded-[var(--r-lg)] hover:opacity-90 transition-opacity"
            >
              {t("button.viewSegment")}
            </Link>
            <button
              onClick={() => navigate("/athlete/me")}
              className={buttonClass({ variant: "ghost", className: "px-6 py-2.5 bg-[var(--bg-2)] text-[var(--ink-1)] font-medium rounded-[var(--r-lg)] hover:bg-[var(--bg-3)] transition-colors" })}
            >
              {t("button.goBack")}
            </button>
          </div>
        </Card>
      </div>
    );
  }

  // ── Main Render ──
  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[length:var(--fs-2xl)] font-bold">{t("createTitle")}</h1>
          {selectedActivity && (
            <p className="text-[var(--ink-2)] text-[length:var(--ft-body-size)] mt-1">
              {selectedActivity.description} · {new Date(selectedActivity.startTime).toLocaleDateString(localeTag())}
            </p>
          )}
        </div>
        <button
          onClick={leavePage}
          className={buttonClass({ variant: "ghost", className: "text-[length:var(--ft-body-size)] text-[var(--ink-2)] hover:text-[var(--ink-0)] transition-colors" })}
        >
          {t("button.cancel")}
        </button>
      </div>

      {/* Loading */}
      {loadingStreams && (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <div className="w-8 h-8 border-4 border-[var(--lime)] border-t-transparent rounded-full animate-spin" />
          <p className="text-[length:var(--ft-body-size)] text-[var(--ink-2)]">{t("loading.segments")}</p>
        </div>
      )}

      {/* Error */}
      {!loadingStreams && streamError && (
        <div className="space-y-4">
          <Alert variant="danger"><Resolvable resolve={streamRetryable && activityId ? { onClick: () => { void loadActivityStreams(activityId); } } : undefined}>{streamError}</Resolvable></Alert>
          <button
            onClick={leavePage}
            className={buttonClass({ variant: "ghost", className: "px-4 py-2 text-[length:var(--ft-body-size)] text-[var(--ink-2)] hover:text-[var(--ink-0)] transition-colors" })}
          >
            &larr; {t("button.goBack")}
          </button>
        </div>
      )}

      {/* Main content — all in one */}
      {!loadingStreams && streams && (
        <>
          {/* Map */}
          {(streams.latlng?.length ?? 0) > 0 && (
            <RouteMap
              latlng={streams.latlng!}
              height="h-[calc(var(--space-8)*6)] md:h-[32rem]"
              interactive
              rounded
              highlightRange={{ startIndex: rangeStart, endIndex: rangeEnd }}
              onHighlightRangeChange={handleRangeChange}
              markerPosition={markerPosition}
            />
          )}
          {/* Direction indicator */}
          {reversed && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-[var(--lime)]/10 border border-[var(--lime)]/30 rounded-[var(--r-lg)] text-[length:var(--ft-body-size)] text-[var(--lime)]">
              <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
              </svg>
              {t("creation.reversed")}
            </div>
          )}

          {/* Elevation chart */}
          {elevationData.length > 0 && (
            <Card padding="none" className="p-4">
              <div className="segment-create-chart-header mb-2">
                <div className="text-[length:var(--ft-body-size)] text-[var(--ink-2)] font-medium">
                  {t("creation.instructionDrag")}<kbd className="px-1 py-0.5 bg-[var(--bg-2)] rounded-[var(--r-sm)] text-[length:var(--ft-body-size)]">&larr;&rarr;</kbd>{t("creation.instructionArrows")}<kbd className="px-1 py-0.5 bg-[var(--bg-2)] rounded-[var(--r-sm)] text-[length:var(--ft-body-size)]">{t("creation.instructionShift")}&larr;&rarr;</kbd>{t("creation.instructionEnd")}<kbd className="px-1 py-0.5 bg-[var(--bg-2)] rounded-[var(--r-sm)] text-[length:var(--ft-body-size)]">{t("creation.instructionCtrl")}</kbd>{t("creation.instructionFine")}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[length:var(--ft-body-size)] font-mono text-[var(--ink-2)]">
                  <span><span className="inline-block w-2 h-2 rounded-full bg-green-500 mr-1" />{startKm.toFixed(2)} km</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-red-500 mr-1" />{endKm.toFixed(2)} km</span>
                </div>
              </div>
              <SegmentElevationInspector
                data={elevationData}
                height={200}
                rangeMode
                range={[rangeStart, rangeEnd]}
                onRangeChange={(range) => handleRangeChange(range[0], range[1])}
                onHoverIndex={setHoverIndex}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 mt-3" style={{ gap: "var(--space-2)" }}>
                {RANGE_STEP_CONTROLS.map(({ point, labelKey }) => {
                  const label = t(labelKey);
                  const value = point === "start" ? rangeStart : rangeEnd;
                  return (
                    <div key={point} className="flex items-center justify-between rounded-[var(--r-md)]" style={{ background: "var(--bg-2)", border: "1px solid var(--line-soft)", padding: "var(--space-2)" }}>
                      <span className="text-[length:var(--ft-body-size)] font-medium" style={{ color: "var(--ink-2)" }}>{label}</span>
                      <div className="flex items-center" style={{ gap: "var(--space-1)" }}>
                        <button
                          type="button"
                          onClick={() => adjustRangePoint(point, -1)}
                          className={buttonClass({ variant: "secondary", size: "sm" })}
                          aria-label={t("creation.stepBackward", { label })}
                          disabled={value <= 0}
                        >
                          -
                        </button>
                        <span className="text-[length:var(--ft-body-size)] tabular-nums" style={{ color: "var(--ink-3)", minWidth: "3rem", textAlign: "center" }}>
                          {value}
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustRangePoint(point, 1)}
                          className={buttonClass({ variant: "secondary", size: "sm" })}
                          aria-label={t("creation.stepForward", { label })}
                          disabled={value >= (streams.latlng?.length ?? 1) - 1}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-end mt-2">
                <div className="text-[length:var(--ft-body-size)] text-[var(--ink-3)]">
                  {t("creation.fullDistance", { total: totalKm.toFixed(1), selected: selectedKm.toFixed(2) })}
                </div>
              </div>
            </Card>
          )}

          {/* Info + Stats/Submit — side by side on desktop */}
          <div className="flex flex-col lg:flex-row gap-4">
            {/* Info form (left) */}
            <Card padding="none" className="lg:flex-1 p-4 space-y-4">
              {/* Name */}
              <div>
                <label htmlFor="segment-form-name" className="block text-[length:var(--ft-body-size)] font-medium text-[var(--ink-1)] mb-1">
                  {t("form.segmentName")} <span className="text-[var(--color-error)]">{t("form.nameRequired")}</span>
                </label>
                <Input id="segment-form-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("form.namePlaceholder")}
                  maxLength={50}
                  className="w-full"
                />
                <div className="text-[length:var(--ft-body-size)] text-[var(--ink-3)] mt-1">{t("form.nameLength", { current: name.length })}</div>
              </div>

              {/* Description */}
              <div>
                <label htmlFor="segment-form-description" className="block text-[length:var(--ft-body-size)] font-medium text-[var(--ink-1)] mb-1">
                  {t("form.description")}
                </label>
                <Textarea id="segment-form-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t("form.descriptionPlaceholder")}
                  maxLength={200}
                  rows={2}
                  className="w-full"
                />
              </div>

              {/* Category */}
              <div className="segment-create-categories grid gap-2">
                {(["climb", "sprint", "flat"] as Category[]).map((cat) => {
                  const info = CATEGORY_INFO[cat];
                  const isSelected = category === cat;
                  return (
                    <button
                      key={cat}
                      aria-pressed={isSelected}
                      onClick={() => {
                        categoryTouchedRef.current = true;
                        setCategory(cat);
                      }}
                      className={buttonClass({ variant: "ghost", className: `flex items-center gap-2 px-3 py-2 rounded-[var(--r-lg)] border-2 transition-all text-left ${
                        isSelected
                          ? "border-[var(--lime)] bg-[var(--lime)]/10"
                          : "border-[var(--line)] bg-[var(--bg-2)] hover:border-[var(--line-soft)]"
                      }` })}
                    >
                      <info.icon size={ICON_SIZE.lg} aria-hidden="true" className="shrink-0" />
                      <div>
                        <div className={`text-[length:var(--ft-body-size)] font-medium ${isSelected ? "text-[var(--lime)]" : "text-[var(--ink-1)]"}`}>
                          {info.label}
                        </div>
                        <div className="text-[length:var(--ft-body-size)] text-[var(--ink-3)] hidden sm:block">{info.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>

            {/* Stats + Submit (right) */}
            {segmentStats && (
              <Card padding="none" className="lg:flex-1 p-3 flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-[length:var(--ft-body-size)] text-[var(--ink-2)] font-medium">{t("creation.sectionStats")}</div>
                  {segmentStats.climbCategory > 0 && <SegmentClimbCategory category={segmentStats.climbCategory} />}
                </div>
                <StatsPanel stats={segmentStats} t={t} />

                {/* Errors */}
                {rangeValidation.length > 0 && (
                  <Alert variant="danger" className="mt-3 text-[length:var(--ft-body-size)]">
                    {rangeValidation.map((msg) => (
                      <p key={msg}>{msg}</p>
                    ))}
                  </Alert>
                )}
                {submitError && (
                  <Alert variant="danger" className="mt-3 text-[length:var(--ft-body-size)]">{submitError}</Alert>
                )}

                {/* Submit */}
                <div className="mt-auto pt-3 border-t border-[var(--line-soft)] mt-3">
                  <button
                    onClick={handleSubmit}
                    disabled={!isFormValid || submitting}
                    className={buttonClass({ variant: "ghost", className: "w-full py-3 bg-[var(--lime)] text-[var(--bg-0)] text-[length:var(--fs-md)] font-semibold rounded-[var(--r-lg)] hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed" })}
                  >
                    {submitting ? (
                      <span className="flex items-center justify-center gap-2">
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        {t("button.submitting")}
                      </span>
                    ) : (
                      t("button.submit")
                    )}
                  </button>
                  <p className="text-[length:var(--ft-body-size)] text-[var(--ink-3)] text-center mt-1.5">
                    {t("creation.submitNote")}
                  </p>
                </div>
              </Card>
            )}
          </div>

          {/* Bottom nav */}
          <div className="flex items-center">
            <button
              onClick={leavePage}
              className={buttonClass({ variant: "ghost", className: "px-4 py-2 text-[length:var(--ft-body-size)] text-[var(--ink-2)] hover:text-[var(--ink-0)] transition-colors" })}
            >
              &larr; {t("button.goBack")}
            </button>
          </div>
        </>
      )}
      {guardDialog}
    </div>
  );
}
