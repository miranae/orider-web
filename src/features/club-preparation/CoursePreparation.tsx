import FirebaseSessionBoundary from "../../contexts/FirebaseSessionBoundary";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { mt } from "./meetingText";
import { logClientError } from "../../services/errorLogger";
import { useEffect, useId, useRef, useState } from "react";
import { usePagedSearch } from "../../hooks/usePagedSearch";
import { Button, Checkbox, Chip, Disclosure, Stack } from "../../theme/components";
import { Field, Input, Textarea } from "../../theme/components/Input";
import type { CourseCheckpoint, Meeting, MeetingVenue } from "./domain";
import { tokenizeCourseSearch } from "../courses/courseCatalog";
import {
  loadCourseCatalogPage,
  loadSavedCourse,
  searchCourseCatalog,
  toCoursePlan,
  type SavedCourseChoice,
} from "./courseCatalog";
import {
  applyCoursePlan,
  readGpxCoursePlan,
  readSegmentCoursePlan,
  type CoursePlan,
} from "./meetingCoursePlan";
import { indoorCourseText, loadIndoorCatalog, loadIndoorCoursePlan, type IndoorCatalog, type IndoorCourse } from "./indoorCourseCatalog";
import { useTranslation } from "react-i18next";
import MeetingSegmentPicker from "./MeetingSegments";
import CourseStartLink from "./CourseStartLink";
import type { MeetingSegment } from "./segmentCatalog";
import "./coursePreparation.css";
import type { MeetingChoices } from "./meetingChoices";
import {
  checkpointDistanceValue,
  checkpointTypeLabel,
  twoDecimals,
} from "./checkpointPresentation";
type ImportPlan = CoursePlan & { courseHighlights?: string };
type Mode = "saved-course" | "gpx" | "segments" | "builtin";
/**
 * 실내·실외에 따라 고를 수 있는 코스 준비 방법(#1779). 실내는 앱 내장 코스만 — 참석자 모두 같은 가상 코스를 달리고,
 * 성긴 기존 코스·끊어진 GPX 로 출발이 막히는 일이 없다. 실외는 내장 실내 코스를 보이지 않는다.
 * 구간 소개(세그먼트)는 이어진 전체 경로를 만들지 않으므로 맨 뒤에 둔다.
 */
const MODES_BY_VENUE: Record<MeetingVenue, readonly Mode[]> = {
  indoor: ["builtin"],
  outdoor: ["saved-course", "gpx", "segments"],
};
const MODE_LABELS: Record<Mode, string> = {
  "saved-course": "기존 코스 가져오기",
  gpx: "GPX로 준비하기",
  segments: "세그먼트로 준비하기",
  builtin: "앱 실내 코스",
};
const metric = (value: number | undefined, unit: string) =>
  value === undefined
    ? mt("미정")
    : `${twoDecimals(value).toLocaleString()}${unit}`;
interface CoursePreparationProps {
  meeting: Meeting;
  onChange: (meeting: Meeting) => void;
  onBusyChange: (busy: boolean) => void;
  /** 코스를 아직 고르지 않았을 때 먼저 열 준비 방법. */
  initialMode?: MeetingChoices["courseMode"];
  onModeChoose?: (mode: NonNullable<MeetingChoices["courseMode"]>) => void;
}
export default function CoursePreparation(props: CoursePreparationProps) {
  return <FirebaseSessionBoundary><CoursePreparationContent {...props} /></FirebaseSessionBoundary>;
}

function CoursePreparationContent({ meeting, onChange, onBusyChange, initialMode, onModeChoose }: CoursePreparationProps) {
  const firebaseServices = useFirebaseServices();
  const { i18n } = useTranslation();
  const [mode, setMode] = useState<Mode>(
    meeting.courseSource?.kind ?? initialMode ?? "saved-course",
  );
  // 실내·실외를 고르기 전에는 코스 준비 방법을 열지 않는다. 고른 쪽에 없는 방법이 선택돼 있으면 첫 방법으로 본다.
  const modes: readonly Mode[] = meeting.venue ? MODES_BY_VENUE[meeting.venue] : [];
  const activeMode: Mode | undefined = modes.includes(mode) ? mode : modes[0];
  const [browsingCourses, setBrowsingCourses] = useState(
    meeting.courseSource?.kind !== "saved-course",
  );
  const [courses, setCourses] = useState<SavedCourseChoice[] | null>(null);
  // 한 번 확정한 목록은 이 작성 화면에서 바꾸지 않는다.
  const [indoorCatalog, setIndoorCatalog] = useState<IndoorCatalog | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const courseCursor = useRef<Awaited<ReturnType<typeof loadCourseCatalogPage>>["cursor"]>(null);
  const [hasMoreCourses, setHasMoreCourses] = useState(false);
  const coursePending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [importingCourse, setImportingCourse] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<ImportPlan | null>(null);
  const [preserveManual, setPreserveManual] = useState(true);
  const preserveManualId = useId();
  const [checkpointEditing, setCheckpointEditing] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const latest = useRef(meeting);
  latest.current = meeting;
  const readVersion = useRef(0);
  const busyCallback = useRef(onBusyChange);
  busyCallback.current = onBusyChange;
  useEffect(() => () => { readVersion.current += 1; busyCallback.current(false); }, []);
  // 실내·실외를 바꾸면 진행 중이던 가져오기와 교체 확인을 버린다 — 이전 선택의 코스가 뒤늦게 적용되지 않게.
  const venue = meeting.venue;
  const venueSeen = useRef(venue);
  useEffect(() => {
    if (venueSeen.current === venue) return;
    venueSeen.current = venue;
    readVersion.current += 1;
    busyCallback.current(false);
    setLoading(false);
    setImportingCourse(null);
    setPending(null);
    setError("");
  }, [venue]);
  const confirmation = useRef<HTMLElement>(null);
  useEffect(() => {
    if (pending) {
      confirmation.current?.focus({ preventScroll: true });
      confirmation.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [pending]);
  const commit = (plan: ImportPlan, keepManual = preserveManual) => {
    const current = latest.current;
    const next = applyCoursePlan(current, plan);
    const manual = keepManual
      ? (current.courseCheckpoints ?? []).filter(
          (point) => point.source === "manual",
        )
      : [];
    if ((next.courseCheckpoints?.length ?? 0) + manual.length > 100) {
      setError(
        mt(
          "체크포인트는 100개까지 보관할 수 있어요. 직접 추가한 지점 유지 여부를 확인해주세요.",
        ),
      );
      return;
    }
    const combinedPoints = [
      ...(next.courseCheckpoints ?? []).filter(
        (point) => point.source !== "manual",
      ),
      ...manual,
    ].sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    onChange({
      ...next,
      courseHighlights:
        current.courseHighlights ||
        plan.courseHighlights ||
        next.courseHighlights,
      courseCheckpoints: combinedPoints,
      courseStops: combinedPoints.map((point) => point.name),
    });
    if (plan.source.kind === "saved-course") setBrowsingCourses(false);
    setWarnings(plan.warnings ?? []);
    setPending(null);
    setError("");
  };
  const request = (plan: ImportPlan) => {
    setError("");
    const current = latest.current;
    if (
      current.courseSource ||
      current.distanceKm !== undefined ||
      current.elevationGainM !== undefined ||
      current.courseStops?.length ||
      current.courseCheckpoints?.length ||
      current.segments?.length ||
      current.courseTrack
    ) {
      setPreserveManual(true);
      setPending(plan);
    } else commit(plan);
  };
  const changeSegments = (segments: MeetingSegment[]) => {
    const current = latest.current;
    if (current.courseSource?.kind !== "segments") {
      request(readSegmentCoursePlan(segments));
      return;
    }
    const courseData = (items: MeetingSegment[]) =>
      items.map(({ id, name, distance, elevationGain, geometry }) => ({
        id,
        name,
        distance,
        elevationGain,
        geometry,
      }));
    // 진행 방식·안내만 고칠 때는 주최자가 보정한 수치와 체크포인트를 보존한다.
    if (
      JSON.stringify(courseData(current.segments ?? [])) ===
      JSON.stringify(courseData(segments))
    )
      onChange({ ...current, segments });
    else {
      const plan = readSegmentCoursePlan(segments);
      plan.checkpoints = plan.checkpoints.map((point) => {
        const existing = current.courseCheckpoints?.find(
          (item) =>
            item.source === "segments" &&
            item.segmentId === point.segmentId &&
            item.segmentEndpoint === point.segmentEndpoint,
        );
        return existing
          ? {
              ...point,
              name: existing.name,
              type: existing.type,
              note: existing.note,
            }
          : point;
      });
      commit(plan, true);
    }
  };
  const load = async (append = false) => {
    if (coursePending.current) return;
    coursePending.current = true;
    setLoading(true);
    setError("");
    try {
      const page = await loadCourseCatalogPage(append ? courseCursor.current : null, firebaseServices);
      courseCursor.current = page.cursor;
      setHasMoreCourses(page.hasMore);
      setCourses(previous => append ? [...new Map([...(previous ?? []), ...page.items].map(item => [item.id, item])).values()] : page.items);
    } catch (failure) {
      // 원인을 남긴다 — 문구만 띄우면 권한 거부(403)인지 네트워크인지 알 수 없다(2026-11-14 운영 장애).
      // 임베드는 일반 Firebase 를 초기화하지 않으므로 주입된 서비스로 기록해야 서버 error_logs 에 남는다.
      logClientError("CoursePreparation.savedCourseList", failure, { append }, firebaseServices);
      setError(mt("기존 코스를 불러오지 못했어요. 다시 시도해주세요."));
    } finally {
      coursePending.current = false;
      setLoading(false);
    }
  };
  // 기존 코스 칸이 열리면 목록을 바로 보여준다 — 처음 열 때와 다른 탭에서 돌아올 때가 같아야 한다.
  const needsCourses = activeMode === "saved-course" && browsingCourses && courses === null;
  const loadCourses = useRef(load);
  loadCourses.current = load;
  useEffect(() => {
    if (needsCourses) void loadCourses.current();
  }, [needsCourses]);
  const needsIndoorCourses = activeMode === "builtin" && indoorCatalog === null;
  useEffect(() => {
    if (!needsIndoorCourses) return;
    let current = true;
    void loadIndoorCatalog(firebaseServices).then(value => { if (current) setIndoorCatalog(value); });
    return () => { current = false; };
  }, [needsIndoorCourses, firebaseServices]);
  // 목록에는 경로가 없다 — 고른 코스 하나의 경로를 받은 뒤 가져온다(#1545).
  const importCourse = async (course: SavedCourseChoice) => {
    const version = ++readVersion.current;
    setError("");
    setImportingCourse(course.id);
    onBusyChange(true);
    try {
      const full = await loadSavedCourse(course.id, firebaseServices);
      if (version !== readVersion.current) return;
      if (!full) {
        setError(mt("이 코스는 지금 가져올 수 없어요."));
        return;
      }
      request({ ...toCoursePlan(full), courseHighlights: full.description });
    } catch (failure) {
      logClientError("CoursePreparation.savedCourseImport", failure, { courseId: course.id }, firebaseServices);
      if (version === readVersion.current)
        setError(mt("코스 경로를 불러오지 못했어요. 다시 시도해주세요."));
    } finally {
      if (version === readVersion.current) {
        setImportingCourse(null);
        onBusyChange(false);
      }
    }
  };
  // 공식 실내 코스 — 고른 코스의 경로만 받아 GPX 업로드와 같은 경로로 만든다(orider-g1-web#3677, #2528).
  // 실패하면 다른 경로로 대신하지 않는다. 같은 버튼으로 다시 시도한다.
  const importBuiltin = async (course: IndoorCourse) => {
    const version = ++readVersion.current;
    setError("");
    setImportingCourse(course.id);
    onBusyChange(true);
    try {
      const plan = await loadIndoorCoursePlan(course, firebaseServices);
      if (version !== readVersion.current) return;
      request(plan);
    } catch (failure) {
      logClientError("CoursePreparation.builtinCourseImport", failure, { courseId: course.id }, firebaseServices);
      if (version === readVersion.current)
        setError(mt("코스 경로를 불러오지 못했어요. 다시 시도해주세요."));
    } finally {
      if (version === readVersion.current) {
        setImportingCourse(null);
        onBusyChange(false);
      }
    }
  };
  const upload = async (file?: File) => {
    const version = ++readVersion.current;
    if (!file) return;
    setError("");
    setLoading(true);
    onBusyChange(true);
    try {
      if (file.size > 2_000_000)
        throw new Error(mt("GPX 파일은 2MB 이하로 올려주세요."));
      const text = await file.text();
      if (version !== readVersion.current) return;
      request(readGpxCoursePlan(text, file.name));
    } catch (failure) {
      if (version === readVersion.current)
        setError(
          failure instanceof Error
            ? failure.message
            : mt("GPX를 읽지 못했어요."),
        );
    } finally {
      if (version === readVersion.current) {
        setLoading(false);
        onBusyChange(false);
      }
    }
  };
  const checkpoints = meeting.courseCheckpoints ?? [];
  const changePoints = (points: CourseCheckpoint[]) =>
    onChange({
      ...meeting,
      courseCheckpoints: points,
      courseStops: points.map((point) => point.name),
    });
  // 불러온 목록에 없는 코스도 서버의 낱말 색인으로 찾는다.
  const searchText = activeMode === "saved-course" && browsingCourses && courses !== null ? query.trim() : "";
  const latestSearch = useRef(searchText);
  latestSearch.current = searchText;
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchText), 300);
    return () => clearTimeout(timer);
  }, [searchText]);
  const searchKey = searchText && searchText === debouncedSearch ? searchText : null;
  const search = usePagedSearch(searchKey, async (cursor: string | null) => {
    try {
      return await searchCourseCatalog(searchText, firebaseServices, cursor);
    } catch (failure) {
      logClientError("CoursePreparation.savedCourseSearch", failure, { length: searchText.length, stale: latestSearch.current !== searchText }, firebaseServices);
      throw failure;
    }
  });
  const searching = Boolean(searchText && (!searchKey || search.loading || search.loadingMore));
  const queryTokens = tokenizeCourseSearch(searchText);
  const localHits = courses?.filter((course) => {
    const text = `${course.name} ${course.description ?? ""}`.toLowerCase();
    return !searchText || (queryTokens.length > 0 && queryTokens.every((token) => text.includes(token)));
  }) ?? [];
  const hits = [
    ...new Map(
      [...localHits, ...search.items].map((course) => [course.id, course]),
    ).values(),
  ];
  return (
    <section
      className="cp-course-preparation"
      aria-label={mt("코스 먼저 준비")}
    >
      {!venue && <p className="cp-muted">{mt("실내·실외를 먼저 골라주세요. 고른 쪽에 맞는 코스만 보여드려요.")}</p>}
      {modes.length > 0 && <div
        className="cp-course-modes"
        role="tablist"
        aria-label={mt("코스 준비 방법")}
      >
        {modes.map((value) => [value, mt(MODE_LABELS[value])] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={activeMode === value}
            onClick={() => {
              readVersion.current++;
              onBusyChange(false);
              setLoading(false);
              setImportingCourse(null);
              setPending(null);
              if (
                value === "saved-course" &&
                meeting.courseSource?.kind !== "saved-course"
              ) {
                setBrowsingCourses(true);
                // 불러오기에 실패한 채 같은 탭을 다시 누르면 다시 불러온다.
                if (courses === null) void load();
              }
              if (value !== "builtin") onModeChoose?.(value);
              setMode(value);
              setError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>}
      {activeMode === "saved-course" && (
        <div className="cp-stack">
          <p className="cp-muted">
            {mt("공개 코스의 거리·획득고도·체크포인트를 함께 가져옵니다.")}
          </p>
          {!browsingCourses ? (
            <Stack direction="row" wrap><Button
              variant="outline"
              onClick={() => setBrowsingCourses(true)}
            >
              {mt("다른 코스 찾기")}
            </Button></Stack>
          ) : courses === null ? (
            !error && <p role="status">{mt("코스를 불러오고 있어요.")}</p>
          ) : (
            <>
              <Field
                label={mt("기존 코스 이름 검색")}
                htmlFor="saved-course-search"
              >
                <Input
                  id="saved-course-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={mt("함께 달릴 코스 이름")}
                />
              </Field>
              {hits.length === 0 && !searching && !search.hasMore && !search.error && (
                <p className="cp-muted">
                  {mt("찾는 코스가 없어요. 다른 이름으로 찾아보세요.")}
                </p>
              )}
              <ul className="cp-saved-courses">
                {hits.map((course) => (
                  <li key={course.id}>
                    <div>
                      <strong>{course.name}</strong>
                      <p className="cp-muted">
                        {metric(course.distanceKm, "km")} ·{" "}
                        {metric(course.elevationGainM, "m")}
                        {mt("· 체크포인트")}
                        {course.checkpoints.length}
                        {mt("개")}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      touchHeight
                      loading={importingCourse === course.id}
                      disabled={importingCourse !== null}
                      onClick={() => void importCourse(course)}
                    >
                      {mt("이 코스 가져오기")}
                    </Button>
                  </li>
                ))}
              </ul>
              {search.error ? (
                <div role="alert">
                  {mt("기존 코스를 불러오지 못했어요. 다시 시도해주세요.")}
                  <Button onClick={search.hasMore ? search.loadMore : search.retry}>{mt("코스 다시 불러오기")}</Button>
                </div>
              ) : (searchText ? search.hasMore : hasMoreCourses) && (
                <Stack direction="row" justify="end">
                  <Button className="cp-form-add" variant="outline" loading={searchText ? search.loadingMore : loading} onClick={searchText ? search.loadMore : () => void load(true)}>
                    {mt("더보기")}
                  </Button>
                </Stack>
              )}
            </>
          )}
        </div>
      )}
      {activeMode === "gpx" && (
        <div className="cp-stack">
          <Field
            label={mt("코스 GPX 첨부")}
            htmlFor="meeting-gpx"
            hint={mt(
              "거리·획득고도·체크포인트와 이 모임용 주행·오르막 구간을 준비합니다.",
            )}
          >
            <Input
              id="meeting-gpx"
              type="file"
              accept=".gpx,application/gpx+xml"
              onChange={(event) => {
                void upload(event.target.files?.[0]);
              }}
            />
          </Field>
          {loading && (
            <p role="status">{mt("GPX 코스와 구간을 생성하고 있어요.")}</p>
          )}
          <p className="cp-muted">
            {mt(
              "생성 구간은 이 모임에 보관합니다. 공식 세그먼트로 게시하지 않습니다.",
            )}
          </p>
        </div>
      )}
      {activeMode === "segments" && (
        <>
          <p className="cp-notice">
            {mt("구간 소개용이에요. 구간 사이를 잇는 전체 경로는 만들지 않아, 참석자가 이어진 코스를 받지 못합니다.")}
          </p>
          <p className="cp-muted">
            {mt(
              "선택하면 거리·획득고도 합계와 실제 출발·도착 지점을 자동으로 가져옵니다. 합계는 연결 이동을 제외하며 겹치는 구간도 각각 더합니다.",
            )}
          </p>
          <MeetingSegmentPicker
            selected={(meeting.segments ?? []).filter(
              (segment) => segment.source === "public-catalog",
            )}
            onChange={changeSegments}
            onBusyChange={onBusyChange}
          />
        </>
      )}
      {activeMode === "builtin" && (
        <div className="cp-stack">
          <p className="cp-muted">
            {mt("앱에 들어 있는 실내 코스예요. 실내 모임은 참석자 모두 이 코스 위를 함께 달립니다.")}
          </p>
          {!indoorCatalog ? <p role="status">{mt("코스를 불러오고 있어요.")}</p> : <ul className="cp-saved-courses">
            {indoorCatalog.courses.map((course) => {
              const text = indoorCourseText(course, i18n.language, mt);
              return (
                <li key={course.id}>
                  <div>
                    <strong>{text.name}</strong>
                    <p className="cp-muted">{text.description}</p>
                  </div>
                  <Button
                    size="sm"
                    touchHeight
                    loading={importingCourse === course.id}
                    disabled={importingCourse !== null}
                    onClick={() => void importBuiltin(course)}
                  >
                    {mt("이 코스 가져오기")}
                  </Button>
                </li>
              );
            })}
          </ul>}
        </div>
      )}
      {error && !pending && (
        <div className="cp-error" role="alert">
          {error}
          {activeMode === "saved-course" && (
            <Button onClick={() => void load()}>
              {mt("코스 다시 불러오기")}
            </Button>
          )}
        </div>
      )}
      {meeting.courseSource && (
        <div className="cp-imported-summary" role="status">
          <div className="cp-section-heading">
            <strong>{meeting.courseSource.name}</strong>
            <Chip>
              {meeting.courseSource.kind === "gpx"
                ? mt("GPX에서 준비")
                : meeting.courseSource.kind === "builtin"
                ? mt("앱 실내 코스")
                : meeting.courseSource.kind === "saved-course"
                  ? mt("기존 코스")
                  : mt("구간으로 준비")}
            </Chip>
          </div>
          <p>
            {meeting.courseSource.kind === "segments"
              ? mt("선택 구간 합계 · ")
              : ""}
            {metric(meeting.distanceKm, "km")} ·{" "}
            {metric(meeting.elevationGainM, "m")}
            {mt("· 체크포인트")}
            {checkpoints.length}
            {mt("개")}
          </p>
          <CourseStartLink meeting={meeting} />
          {meeting.segments?.some((segment) => segment.source === "gpx") && (
            <p className="cp-muted">
              {mt("이 모임용 생성 구간")}
              {
                meeting.segments.filter((segment) => segment.source === "gpx")
                  .length
              }
              {mt("개 · 주행")}
              {
                meeting.segments.filter(
                  (segment) => segment.segmentKind === "route",
                ).length
              }
              {mt("/ 오르막")}
              {
                meeting.segments.filter(
                  (segment) => segment.segmentKind === "climb",
                ).length
              }
            </p>
          )}
        </div>
      )}
      {warnings.map((warning, index) => (
        <p className="cp-notice" key={`${index}-${mt(warning)}`}>
          {mt(warning)}
        </p>
      ))}
      <Disclosure
        title={<>
          {mt("체크포인트 확인·수정 (")}
          {checkpoints.length}
          {mt("개)")}
        </>}
        open={checkpointEditing}
        onToggle={(event) => setCheckpointEditing(event.currentTarget.open)}
      >
        {checkpointEditing && (
          <div className="cp-stack">
            {checkpoints.map((point, index) => (
              <article className="cp-checkpoint-editor" key={index}>
                <div className="cp-form-grid">
                  <Field
                    label={mt("체크포인트 이름")}
                    htmlFor={`checkpoint-name-${index}`}
                  >
                    <Input
                      id={`checkpoint-name-${index}`}
                      maxLength={300}
                      value={point.name}
                      onChange={(event) =>
                        changePoints(
                          checkpoints.map((item, i) =>
                            i === index
                              ? { ...item, name: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Field
                    label={mt("유형")}
                    htmlFor={`checkpoint-type-${index}`}
                  >
                    <Input
                      id={`checkpoint-type-${index}`}
                      maxLength={100}
                      placeholder={mt("보급, 카페, 재집결 등")}
                      value={checkpointTypeLabel(point.type)}
                      onChange={(event) =>
                        changePoints(
                          checkpoints.map((item, i) =>
                            i === index
                              ? { ...item, type: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Field
                    label={mt("출발부터 거리 (km)")}
                    htmlFor={`checkpoint-distance-${index}`}
                  >
                    <Input
                      id={`checkpoint-distance-${index}`}
                      type="number"
                      min="0"
                      step="any"
                      value={checkpointDistanceValue(point.distanceKm)}
                      onChange={(event) =>
                        changePoints(
                          checkpoints.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  distanceKm:
                                    event.target.value === ""
                                      ? undefined
                                      : twoDecimals(Number(event.target.value)),
                                }
                              : item,
                          ),
                        )
                      }
                    />
                  </Field>
                </div>
                <Field
                  label={mt("체크포인트 메모")}
                  htmlFor={`checkpoint-note-${index}`}
                >
                  <Textarea
                    id={`checkpoint-note-${index}`}
                    maxLength={3000}
                    value={point.note ?? ""}
                    onChange={(event) =>
                      changePoints(
                        checkpoints.map((item, i) =>
                          i === index
                            ? { ...item, note: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </Field>
                {point.offTrackM !== undefined && (
                  <p className="cp-muted">
                    {mt("경로와 약")}
                    {Math.round(point.offTrackM)}
                    {mt("m 떨어진 지점")}
                  </p>
                )}
                <Stack direction="row" wrap><Button
                  variant="ghost"
                  onClick={() =>
                    changePoints(checkpoints.filter((_, i) => i !== index))
                  }
                >
                  {mt("체크포인트 삭제")}
                </Button></Stack>
              </article>
            ))}
            <Stack direction="row" justify="end"><Button
              className="cp-form-add"
              variant="outline"
              disabled={checkpoints.length >= 100}
              onClick={() =>
                changePoints([
                  ...checkpoints,
                  { name: mt("새 체크포인트"), source: "manual" },
                ])
              }
            >
              {mt("체크포인트 추가")}
            </Button></Stack>
          </div>
        )}
      </Disclosure>
      {pending && (
        <section
          ref={confirmation}
          tabIndex={-1}
          className="cp-import-confirm"
          role="region"
          aria-label={mt("코스 변경 확인")}
        >
          <h3>{mt("작성한 코스 안내를 바꿀까요?")}</h3>
          {error && (
            <p className="cp-error" role="alert">
              {error}
            </p>
          )}
          <p className="cp-muted">
            {pending.source.kind === "segments"
              ? mt(
                  "선택한 구간의 거리·획득고도 합계와 출발·도착 지점으로 바꿉니다. 기존 전체 경로는 제거되며 연결 이동은 합계에 포함되지 않습니다.",
                )
              : mt(
                  "가져온 코스의 경로·수치·체크포인트·주요 구간으로 기존 코스 안내를 교체합니다.",
                )}
            {" "}{mt("직접 입력한 집결 장소는 유지됩니다. 코스에서 자동으로 채운 집결 장소는 바뀔 수 있습니다.")}
          </p>
          <dl className="cp-review-summary">
            <div>
              <dt>{mt("코스")}</dt>
              <dd>
                {mt("이전:")}
                {meeting.courseSource?.name ?? mt("직접 작성")}
                <br />
                {mt("가져올 코스:")}
                {pending.source.name}
              </dd>
            </div>
            <div>
              <dt>{mt("거리·획고")}</dt>
              <dd>
                {mt("이전:")}
                {metric(meeting.distanceKm, "km")} ·{" "}
                {metric(meeting.elevationGainM, "m")}
                <br />
                {mt("가져올 값:")}
                {metric(pending.distanceKm, "km")} ·{" "}
                {metric(pending.elevationGainM, "m")}
              </dd>
            </div>
            <div>
              <dt>{mt("경로")}</dt>
              <dd>
                {mt("이전:")}
                {meeting.courseTrack ? mt("경로 있음") : mt("경로 없음")}
                {mt("/ 가져올 경로:")}
                {pending.track ? mt("경로 있음") : mt("경로 없음")}
              </dd>
            </div>
            <div>
              <dt>{mt("주요 구간")}</dt>
              <dd>
                {mt("기존")}
                {meeting.segments?.length ?? 0}
                {mt("개 → 가져올 구간")}
                {pending.segments.length}
                {mt(
                  "개. 기존 구간별 진행 방식과 설명도 새 구간 안내로 교체됩니다.",
                )}
              </dd>
            </div>
            <div>
              <dt>{mt("체크포인트")}</dt>
              <dd>
                {mt("기존")}
                {checkpoints.length}
                {mt("개 / 가져올")}
                {pending.checkpoints.length}
                {mt("개")}
              </dd>
            </div>
          </dl>
          {(pending.source.kind === "gpx" || pending.source.kind === "builtin") && (
            <p>
              {mt("생성할 구간 · 주행")}
              {
                pending.segments.filter(
                  (segment) => segment.segmentKind === "route",
                ).length
              }
              {mt("개 / 오르막")}
              {
                pending.segments.filter(
                  (segment) => segment.segmentKind === "climb",
                ).length
              }
              {mt("개")}
            </p>
          )}
          <Stack direction="row" align="center" className="cp-date-check">
            <Checkbox
              id={preserveManualId}
              aria-label={mt("직접 추가한 체크포인트 유지")}
              checked={preserveManual}
              onChange={(event) => setPreserveManual(event.target.checked)}
            />
            <label htmlFor={preserveManualId}>{mt("직접 추가한 체크포인트 유지")}</label>
          </Stack>
          <div className="cp-actions">
            <Button
              onClick={() => {
                setPending(null);
                setError("");
              }}
            >
              {mt("변경 취소")}
            </Button>
            <Button variant="primary" onClick={() => commit(pending)}>
              {mt("확인하고 적용")}
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
