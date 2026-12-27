import MeetingCapacityPreview, { useMeetingCapacityImpact, type MeetingCapacityImpact } from "./MeetingCapacityPreview";
import type { MeetingSourceDraft } from "../../services/clubMeetingSource";
import { sourceMeetingIssue } from "./meetingSourceSubmission";
import { MeetingSourceFields, MeetingSourceReview } from "./MeetingSourceReview";
import { useTranslation } from "react-i18next";
import { preserveActionPosition } from "../../utils/preserveActionPosition";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useDialog } from "../../contexts/DialogContext";
import { logClientError } from "../../services/errorLogger";
import { IndoorFollowUpCourseChanged, normalizeIndoorFollowUp } from "./indoorFollowUp";
import { mt } from "./meetingText";
import { twoDecimals } from "./checkpointPresentation";
import { useEffect, useId, useRef, useState } from "react";
import { ExternalLink, MapPin } from "lucide-react";
import { Button, buttonClass } from "../../theme/components/Button";
import { Alert } from "../../theme/components/Alert";
import { Checkbox } from "../../theme/components/Checkbox";
import { Disclosure } from "../../theme/components/Disclosure";
import { Stack } from "../../theme/components/Stack";
import { Field, Input, Select, Textarea } from "../../theme/components/Input";
import { ICON_SIZE } from "../../theme/tokens/icon";
import type { CourseSource, Meeting, MeetingVenue, State } from "./domain";
import { courseFitsVenue, hasCourse, meetingCourseIssue } from "./domain";
import { clearCourse, courseStartPoint } from "./meetingCoursePlan";
import { COURSE_START_PLACE, courseStartPlaceText, kakaoMapUrl, meetingPlaceTarget, meetingPlaceText, missingCourseStartLocation, placeAtCourseStart } from "./meetingPlaceMap";
import MeetingPlaceMaps from "./MeetingPlaceMaps";
import CoursePreparation from "./CoursePreparation";
import { applyCourseRoute, type IndoorRouteChoice } from "./indoorCourseCatalog";
import IndoorRouteNotice from "./IndoorRouteNotice";
import CoursePreview, { CourseSummary } from "./CoursePreview";
import { readMeetingChoices, rememberMeetingChoice } from "./meetingChoices";
import { clearDraft, draftScope, draftVersion, readDraft, rememberSourceDraftDate, sameDraftContent, sourceMeetingDraftNamespace, writeDraft } from "./meetingDrafts";
import { newClubMeeting } from "./meetingCopy";
import MeetingDateTimePicker from "./MeetingDateTimePicker";
import { isMeetingStartNotFuture, meetingStartMs, meetingDateTimeLabel, shiftMeetingTime } from "./meetingSchedule";
import { revealFocusTarget } from "../../services/focusTarget";
import { Resolvable } from "../../components/redesign";

// Related fields must keep a consistent schedule and course when rebasing an edit.
const EDIT_FIELDS = [
  ["kindId", "kindName"], ["title"], ["capacity"], ["pace"], ["description"], ["fee"],
  ["date", "time", "place", "joins", "venue", "parking", "weather", "courseReady", "courseSource", "courseTrack",
    "segments", "distanceKm", "elevationGainM", "courseHighlights", "courseStops", "courseCheckpoints"],
] as const satisfies readonly (readonly (keyof Meeting)[])[];

function mergeMeetingEdit(base: Meeting, latest: Meeting, draft: Meeting): Meeting | undefined {
  const merged = { ...latest };
  for (const fields of EDIT_FIELDS) {
    const values = (meeting: Meeting) => JSON.stringify(fields.map(field => field === "courseStops"
      ? meeting.courseStops ?? [] : meeting[field]));
    const before = values(base);
    const edited = values(draft);
    if (before === edited) continue;
    const current = values(latest);
    if (current !== before && current !== edited) return;
    Object.assign(merged, Object.fromEntries(fields.map(field => [field, draft[field]])));
  }
  return merged;
}

const START_NOT_FUTURE_MESSAGE =
  "집결 시각이 이미 지났어요. 미래의 날짜와 시각을 선택해주세요.";

/** 실내·실외 선택지. 설명은 앱에서 달라지는 점(목록 노출·출발 방식)을 알려준다. */
export const MEETING_VENUE_OPTIONS: { value: MeetingVenue; label: string; hint: string }[] = [
  {
    value: "indoor",
    label: "실내",
    hint: "앱 실내 라이딩으로 함께 출발합니다(가상 코스·출발 대기)",
  },
  {
    value: "outdoor",
    label: "실외",
    hint: "야외에서 모여 실외 라이딩으로 기록합니다",
  },
];
/**
 * 실내 모임의 집결 장소 — 실내는 모이는 곳이 없어 칸을 숨기고, 서버가 필수로 받는 `place` 는 이 문구로 채운다(#1779).
 */
const INDOOR_PLACE = "앱 실내 라이딩";
/** 새 모임의 시작 시각 — 실외는 아침, 실내는 저녁에 많이 모인다. */
const DEFAULT_TIME: Record<MeetingVenue, string> = { outdoor: "08:00", indoor: "20:00" };
const sameCourseSource = (a?: CourseSource, b?: CourseSource) =>
  a?.kind === b?.kind && a?.id === b?.id && a?.name === b?.name;
/** 코스 이름으로 채우는 모임 이름. 구간 소개는 코스 이름이 없어(「선택한 세그먼트로 준비」) 채우지 않는다. */
const courseTitle = (source?: CourseSource) =>
  source && source.kind !== "segments" ? source.name.replace(/\.gpx$/i, "").slice(0, 300) : "";
/** 저장 검증 오류를 고칠 칸. 오류 문구를 누르면 작성 단계로 돌아가 이 칸에 초점을 둔다. */
type FixTarget = "course" | "venue" | "date" | "place" | "join";

export const meetingVenueLabel = (venue: MeetingVenue | undefined): string =>
  venue === "indoor" ? mt("실내") : venue === "outdoor" ? mt("실외") : "";

export default function MeetingForm({
  state,
  initial,
  onSave,
  onClose,
  draftNamespace,
  choicesUid,
  initialRevision,
  reopen = false,
  reopenDraft,
  indoorFollowUp = false,
  initialOriginalCourseId,
  routeChoice,
  routeCompareFailed,
  english = false,
  focusCourseReady = false,
  focusCoursePreparation = false,
  conversion,
  warnDepartureReset = false,
  externalEdit = false,
}: {
  state: State;
  initial: Meeting;
  onSave: (m: Meeting, baseRevision?: number, originalCourseId?: string, capacityReview?: MeetingCapacityImpact) => void | Promise<void>;
  onClose: () => void;
  draftNamespace?: string;
  /** 마지막으로 누른 선택을 기억할 회원. 없으면 기억하지 않는다. */
  choicesUid?: string;
  initialRevision?: number;
  reopen?: boolean;
  reopenDraft?: Meeting;
  indoorFollowUp?: boolean;
  initialOriginalCourseId?: string;
  /** 후속 모임·다시 열기에서 이전 경로가 공식 경로와 다를 때. */
  routeChoice?: IndoorRouteChoice;
  routeCompareFailed?: boolean;
  english?: boolean;
  /** 「최종 코스 준비 중」 칩에서 들어왔을 때 접힌 코스 섹션을 펼치고 확정 칸에 초점을 둔다. */
  focusCourseReady?: boolean;
  /** 「주행 경로를 준비해주세요」에서 들어왔을 때 코스 준비 칸(가져오기 방식)에 초점을 둔다. */
  focusCoursePreparation?: boolean;
  warnDepartureReset?: boolean;
  externalEdit?: boolean;
  conversion?: { source: MeetingSourceDraft; selectedDate?: string; articleNamespace: string; blocked?: boolean; cancelledDate?: string; scheduleNote?: string; returnAt?: string; save: (meeting: Meeting, direct: boolean) => Promise<void> };
}) {
  const { t: journeyText } = useTranslation("clubMeeting");
  const existing = state.meetings.some((meeting) => meeting.id === initial.id);
  const scope = draftNamespace
    ? `${draftNamespace}.${draftScope(initial, existing)}`
    : draftScope(initial, existing);
  const [choices] = useState(() => readMeetingChoices(choicesUid));
  /** 새 모임은 지난번에 누른 실내·실외와 모임 종류를 골라 둔 채로 연다. */
  const withChoices = (meeting: Meeting, recovered = false): Meeting => {
    if (existing || reopen || conversion || meeting.venue) return meeting;
    const kindId = !recovered && state.kinds.some((kind) => kind.active && kind.id === choices.kindId)
      ? choices.kindId! : meeting.kindId;
    const venue = choices.venue ?? "outdoor";
    const time = !meeting.date && meeting.time === DEFAULT_TIME.outdoor ? DEFAULT_TIME[venue] : meeting.time;
    return { ...meeting, kindId, venue, time,
      joins: meeting.joins.map((join, index) => ({ ...join, time: index ? shiftMeetingTime(join.time, meeting.time, time) : time })) };
  };
  /** 입력하지 않은 새 모임의 값 — 이대로면 초안으로 남기지 않는다(#2629). */
  const [untouched] = useState((): Meeting[] => existing || reopen || indoorFollowUp || conversion
    ? [] : [withChoices(newClubMeeting()), { ...newClubMeeting(), venue: "outdoor" }]);
  const [stored] = useState(() => readDraft(scope));
  const [recovery] = useState((): typeof stored => {
    const { meeting } = stored;
    return meeting && untouched.some((blank) => sameDraftContent(meeting, blank)) ? {} : stored;
  });
  // 이 화면이 읽었거나 쓴 초안만 지운다 — 다른 탭에서 새로 쓴 초안은 건드리지 않는다.
  const ownsDraft = useRef(!!stored.meeting);
  const isConversion = !!conversion;
  const externalOnly = conversion?.source.source.kind === "tour08";
  const [directChoice, setSourceDirect] = useState(recovery.sourceDirect ?? false);
  const sourceDirect = !externalOnly && directChoice;
  const [confirmedSource, setConfirmedSource] = useState<string>();
  const sourceConfirmationKey = conversion ? JSON.stringify([conversion.source.snapshot.checkedAt, draftNamespace]) : "";
  const [baseRevision, setBaseRevision] = useState(recovery.baseRevision ?? initialRevision);
  const [editBaseline, setEditBaseline] = useState(() => recovery.editBase ?? (baseRevision === initialRevision ? initial : undefined));
  const stale = existing && initialRevision !== undefined && baseRevision !== initialRevision;
  const { date: reviewedDate, time: reviewedTime, place: reviewedPlace } = initial;
  const reviewedStart = recovery.reviewedStart;
  const reviewedPlaceChanged = externalOnly && !!reviewedStart && reviewedStart.place !== reviewedPlace;
  const [draft, setDraft] = useState<Meeting>(() => {
    if (indoorFollowUp) return initial;
    if (!recovery.meeting) return withChoices(initial);
    const recovered = {
      ...(reopenDraft ?? recovery.meeting),
      registrations: initial.registrations,
      notices: initial.notices,
    };
    if (!externalOnly) return withChoices(recovered, true);
    const date = reviewedStart && reviewedStart.date !== reviewedDate ? reviewedDate : recovered.date;
    const time = reviewedStart && reviewedStart.time !== reviewedTime ? reviewedTime : recovered.time;
    const place = reviewedPlaceChanged ? reviewedPlace : recovered.place;
    return { ...recovered, venue: "outdoor", date, time, place,
      joins: recovered.joins.map((join, index) => index
        ? { ...join, time: shiftMeetingTime(join.time, recovered.time, time) }
        : { ...join, place, time }) };
  });
  const needsCourseStartPlace = reopen && missingCourseStartLocation(draft);
  const capacityImpact = useMeetingCapacityImpact(initial, draft.capacity,
    existing && !externalEdit && !conversion && initialRevision !== undefined && draft.capacity !== initial.capacity);
  const [fullEditor, setFullEditor] = useState(() => reopen &&
    (!draft.venue || (draft.venue === "outdoor" && (!draft.place.trim() || needsCourseStartPlace))));
  const [stopText, setStopText] = useState(
    (indoorFollowUp ? initial : reopenDraft ?? recovery.meeting ?? initial).courseStops?.join("\n") ?? "",
  );
  const [originalCourseId, setOriginalCourseId] = useState(initialOriginalCourseId);
  const [indoorMinutes, setIndoorMinutes] = useState(recovery.indoorMinutes ?? "");
  const validMinutes = /^\d+$/.test(indoorMinutes) && Number.isSafeInteger(Number(indoorMinutes)) && Number(indoorMinutes) > 0;
  const durationText = journeyText("indoorFollowUp.durationText", { count: Number(indoorMinutes) });
  const changedCourseMessage = journeyText("indoorFollowUp.courseChanged");
  const [saveError, setSaveError] = useState(recovery.error ?? "");
  const [preview, setPreview] = useState(false);
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [outdoorChangesConfirmed, setOutdoorChangesConfirmed] = useState(false);
  const [editingCustomPlace, setEditingCustomPlace] = useState(!!reviewedPlaceChanged);
  const dateCheckId = useId();
  const outdoorCheckId = useId();
  const placeStartCheckId = useId();
  const placeFixedId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const previewErrorRef = useRef<HTMLDivElement>(null);
  const autoPlace = useRef<string | null>(reviewedPlaceChanged ? null : recovery.autoPlace ?? null);
  // 「코스 출발 지점에서 모여요」를 켜기 전에 주최자가 적어 둔 집결 장소 — 다시 끄면 돌려준다.
  const customPlace = useRef("");
  const courseReadyRef = useRef<HTMLSelectElement>(null);
  const [courseFocusRequest, setCourseFocusRequest] = useState(
    focusCourseReady ? 1 : 0,
  );
  useEffect(() => {
    if (!courseFocusRequest || preview) return;
    if (courseReadyRef.current) revealFocusTarget(courseReadyRef.current);
  }, [courseFocusRequest, preview]);
  const requestCourseReadyFocus = () => {
    setPreview(false);
    setCourseFocusRequest((n) => n + 1);
  };
  // 저장 검증 오류 → 고칠 칸. 문구가 바뀌면(다른 오류·초안 저장 실패 등) 버튼은 사라진다.
  const [saveFix, setSaveFix] = useState<{ target: FixTarget; message: string } | null>(null);
  const [fixRequest, setFixRequest] = useState<{ target: FixTarget; n: number } | null>(
    focusCoursePreparation ? { target: "course", n: 1 } : null,
  );
  const failWithFix = (message: string, target: FixTarget) => {
    setSaveError(message);
    setSaveFix({ target, message });
  };
  const fixTarget = saveFix && saveFix.message === saveError ? saveFix.target : null;
  useEffect(() => {
    if (!fixRequest || preview) return;
    const form = formRef.current;
    if (!form) return;
    const target =
      fixRequest.target === "course"
        ? (form.querySelector<HTMLElement>(
            ".cp-course-preparation [role='tab'][aria-selected='true']",
          ) ?? form.querySelector<HTMLElement>(".cp-course-preparation"))
        : fixRequest.target === "venue"
          ? (form.querySelector<HTMLElement>("input[name='meeting-venue']:checked") ??
            form.querySelector<HTMLElement>("input[name='meeting-venue']"))
          : fixRequest.target === "join"
            ? form.querySelector<HTMLElement>("[id^='time-'][data-empty]")
          : fixRequest.target === "place"
            ? form.querySelector<HTMLElement>("#meeting-place")
            : form.querySelector<HTMLElement>("#meeting-date");
    if (target) revealFocusTarget(target);
  }, [fixRequest, preview]);
  const goFix = (target: FixTarget) => {
    setPreview(false);
    setFixRequest((current) => ({ target, n: (current?.n ?? 0) + 1 }));
  };
  // 오류 문구 자체를 누르면 고칠 칸으로 간다 — 버튼을 따로 두지 않는다.
  const fixResolve = () => (fixTarget && !saving ? { onClick: () => goFix(fixTarget) } : undefined);
  const completeDraft = (): Meeting => ({
    ...draft,
    courseInfoVersion: 1,
    courseStops: stopText
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean),
  });
  const indoor = draft.venue === "indoor";
  const startLabel = indoor ? mt("출발 일시") : mt("집결 일시");
  const requiredName = (name: string) => `${name} ${mt("(필수)")}`;
  // 필수 항목은 모두 같은 표기를 쓴다. 입력은 required 로 따로 알리므로 화면 낭독기에는 감춘다.
  const requiredMark = <span className="ds-field__hint" aria-hidden="true"> {mt("(필수)")}</span>;
  // 집결 장소. 위치를 아는 실외 코스를 고르면 「코스 출발 지점에서 모여요」로 출발 지점 그 자리를 집결 장소로 둔다 —
  // 집결 장소 글은 출발 지점 이름(없으면 고정 문구)이 되고, 모임 화면 카카오맵 버튼은 그 위치에 바로 핀을 꽂는다.
  // 끄면 직접 적은 이름으로 찾으므로 출발 지점 주변 지도를 열어 모일 곳의 이름을 찾게 한다
  // (2026-12-15 모임 만들기 점검: 도로명주소는 넓은 구역이라 부정확했고, 출발 지점을 열어 주변을 눌러 보며 이름을 찾았다).
  // 참석자가 누를 지도 버튼은 「참석자는 …」 문장 바로 아래에 둬 출발 지점 주변 지도 버튼과 섞이지 않게 한다.
  const courseStart = courseStartPoint(draft);
  const atCourseStart = !editingCustomPlace && placeAtCourseStart(draft);
  const placeTarget = meetingPlaceTarget(draft);
  const setPlace = (place: string) =>
    patch({ place, joins: draft.joins.map((join, index) => (index ? join : { ...join, place })) });
  const chooseCourseStart = (on: boolean) => {
    setEditingCustomPlace(!on);
    if (on) {
      const place = courseStartPlaceText(draft);
      customPlace.current = draft.place;
      autoPlace.current = place;
      setPlace(place);
    } else {
      autoPlace.current = null;
      setPlace(customPlace.current);
    }
  };
  const attendeeMaps = placeTarget && (
    <>
      {placeTarget.name && <span>{mt("참석자는 아래 지도 버튼으로 이 이름을 찾아요. 눌러서 맞는 곳이 나오는지 확인해 보세요.")}</span>}
      <MeetingPlaceMaps meeting={draft} />
    </>
  );
  const placeHint = (
    <span className="cp-place-hint">
      {atCourseStart ? (
        <>
          <span>
            {placeTarget?.name
              ? mt("카카오맵은 출발 지점 위치 그대로, 네이버 지도는 이 이름으로 찾아요. 눌러서 맞는지 확인해 보세요.")
              : mt("출발 지점에 따로 붙은 이름이 없어 「코스 출발 지점」으로 보여요. 참석자는 카카오맵에서 정확한 위치를 봐요.")}
          </span>
          <MeetingPlaceMaps meeting={draft} />
        </>
      ) : courseStart ? (
        <>
          <span>{mt("출발 지점 주변 지도에서 모일 곳을 눌러 보고, 나오는 이름을 그대로 적어 주세요.")}</span>
          <a
            className={buttonClass({ variant: "secondary", size: "sm" })}
            href={kakaoMapUrl({ point: courseStart }, mt(COURSE_START_PLACE))}
            target="_blank"
            rel="noopener noreferrer"
          >
            {mt("출발 지점 주변 지도 열기")}
            <ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
          </a>
          {attendeeMaps}
        </>
      ) : (
        <>
          {!draft.courseSource && <span>{mt("아래에서 코스를 고르면 코스 출발 지점을 집결 장소로 쓸 수 있어요.")}</span>}
          {attendeeMaps || <span>{mt("지도 앱에서 검색되는 이름 그대로 적어 주세요. 예: 반포한강공원 세빛섬")}</span>}
        </>
      )}
    </span>
  );
  const locale = english ? "en" : "ko";
  const convertsOutdoor = existing && initial.venue === "outdoor" && indoor;
  /**
   * 저장할 모임 — 실내는 숨긴 실외용 칸(집결 장소·합류 지점·우천·주차)을 싣지 않고 집결 장소를 고정 문구로 채운다.
   * 화면에서 숨긴 값이 그대로 저장되면 참석자가 실내 모임에서 이전 야외 집결지를 보게 된다.
   * 실외에서 실내로 바꾼 모임과 새 모임만 그렇게 한다 — 원래 실내였거나 실내·실외 구분 전에 만든 모임은
   * 주최자가 예전에 적어 둔 값을 그대로 둔다(제목만 고쳤는데 저장된 안내가 말없이 지워지지 않게).
   */
  const meetingToSave = (): Meeting => {
    const meeting = completeDraft();
    if (!indoor) return { ...meeting, courseReady: hasCourse(meeting) && meeting.courseReady };
    const place = mt(INDOOR_PLACE);
    if (indoorFollowUp) return normalizeIndoorFollowUp({
      ...meeting,
      description: [durationText, meeting.description].filter(Boolean).join("\n\n"),
    }, place);
    // 원래 실내였거나 구분 전에 만든 모임: 빈 집결 장소만 채우고 나머지 안내는 손대지 않는다.
    if (existing && initial.venue !== "outdoor") {
      if (meeting.place.trim()) return meeting;
      return { ...meeting, place, joins: meeting.joins.map((join, index) => (index ? join : { ...join, place })) };
    }
    // 참석자가 이미 고른 합류 지점은 남긴다 — 지우면 서버가 저장을 거부한다.
    // 남긴 지점도 장소는 실내 문구로 바꾼다 — 예전 야외 장소 이름이 실내 모임 안내에 남지 않게.
    const chosen = new Set(meeting.registrations.map((person) => person.joinId).filter(Boolean));
    return {
      ...meeting,
      place,
      joins: meeting.joins
        .filter((join, index) => index === 0 || chosen.has(join.id))
        .map((join) => ({ ...join, place })),
      weather: "",
      parking: "",
    };
  };
  // 실내·실외를 바꿔 고른 코스가 맞지 않게 되면 확인을 받고 코스를 비운다. 저장된 모임을 원래 쪽으로 되돌리는 것은
  // 저장된 코스 그대로라 묻지 않는다(예: GPX 로 만든 기존 실내 모임).
  const [pendingVenue, setPendingVenue] = useState<MeetingVenue | null>(null);
  const applyVenue = (venue: MeetingVenue, dropCourse: boolean) => {
    // 코스를 비우면 그 코스 이름으로 채워 둔 모임 이름도 비운다 — 다음에 고른 코스 이름이 들어가게.
    const cleared = dropCourse
      ? { ...clearCourse(draft), title: draft.title === courseTitle(draft.courseSource) ? "" : draft.title }
      : draft;
    // 일시를 아직 고르지 않은 새 모임만 실내·실외에 맞는 시작 시각으로 맞춘다.
    const other: MeetingVenue = venue === "indoor" ? "outdoor" : "indoor";
    const time = !existing && !cleared.date && cleared.time === DEFAULT_TIME[other] ? DEFAULT_TIME[venue] : cleared.time;
    const base = time === cleared.time ? cleared : {
      ...cleared,
      time,
      joins: cleared.joins.map((join, index) => ({ ...join, time: index ? shiftMeetingTime(join.time, cleared.time, time) : time })),
    };
    const leftIndoorPlace =
      venue === "outdoor" && (base.place === INDOOR_PLACE || base.place === mt(INDOOR_PLACE));
    const clearedCoursePlace = dropCourse && (draft.place === autoPlace.current || atCourseStart);
    if (dropCourse) autoPlace.current = null;
    setDraft({
      ...base,
      venue,
      ...(leftIndoorPlace || clearedCoursePlace
        ? { place: "", joins: base.joins.map((join, index) => (index || (clearedCoursePlace && join.place !== draft.place) ? join : { ...join, place: "" })) }
        : {}),
    });
    if (dropCourse) setStopText("");
    setPendingVenue(null);
  };
  const chooseVenue = (venue: MeetingVenue) => {
    if (venue === draft.venue) return;
    const keepsCourse =
      courseFitsVenue(draft, venue) ||
      // 실내·실외 구분 전에 만든 모임(venue 없음)은 어느 쪽을 골라도 저장된 코스를 지킨다.
      (existing &&
        (venue === initial.venue || initial.venue === undefined) &&
        sameCourseSource(draft.courseSource, initial.courseSource));
    if (draft.courseSource && !keepsCourse) setPendingVenue(venue);
    else applyVenue(venue, false);
  };
  const firebaseServices = useFirebaseServices();
  useEffect(() => {
    if (recovery.error) {
      logClientError("MeetingForm.readDraft", new Error("Browser draft storage read failed"), {
        errorName: recovery.errorName,
      }, firebaseServices);
    }
  }, [recovery.error, recovery.errorName, firebaseServices]);
  const sourceNamespace = conversion?.articleNamespace;
  const saveScope = sourceNamespace && draft.date
    ? `${sourceMeetingDraftNamespace(sourceNamespace, draft.date)}.${draftScope(initial, false)}`
    : scope;
  const dialog = useDialog();
  // 버린 초안은 화면이 닫히기 전의 자동 저장으로 되살아나지 않는다.
  const discardedRef = useRef(false);
  const discardRequest = useRef<AbortController | null>(null);
  // 저장 응답을 기다리는 중 이 화면을 떠났는지 구분한다.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => () => discardRequest.current?.abort(), []);
  const discardDraft = async () => {
    if (discardRequest.current) return;
    const request = new AbortController();
    discardRequest.current = request;
    const confirmed = await dialog.confirm(mt("작성하던 초안을 버리면 되돌릴 수 없어요. 버리고 나갈까요?"), {
      confirmLabel: mt("초안 버리고 나가기"), destructive: true, signal: request.signal,
    });
    if (confirmed && !request.signal.aborted) {
      try {
        // 원문 모임은 날짜를 바꾸면 저장 위치가 달라진다 — 읽어 온 곳과 지금 저장하는 곳을 모두 지운다.
        clearDraft(scope);
        if (saveScope !== scope) clearDraft(saveScope);
        discardedRef.current = true;
        onClose();
        return;
      } catch (failure) {
        logClientError("MeetingForm.clearDraft", new Error("Browser draft storage delete failed"), {
          errorName: failure instanceof Error || failure instanceof DOMException ? failure.name : undefined,
        }, firebaseServices);
        setSaveError(mt("초안을 지우지 못했어요. 다시 시도해주세요."));
      }
    }
    discardRequest.current = null;
  };
  useEffect(() => {
    if (recovery.error || discardedRef.current) return;
    try {
      const meeting: Meeting = {
        ...draft,
        courseInfoVersion: 1,
        courseStops: stopText
          .split("\n")
          .map((value) => value.trim())
          .filter(Boolean),
      };
      if (untouched.some((blank) => sameDraftContent(meeting, blank))) {
        if (ownsDraft.current) clearDraft(saveScope);
        ownsDraft.current = false;
      } else {
        writeDraft(
          saveScope,
          meeting,
          baseRevision,
          autoPlace.current ?? undefined,
          indoorFollowUp ? indoorMinutes : undefined,
          originalCourseId,
          isConversion ? sourceDirect : undefined,
          existing && baseRevision !== undefined ? editBaseline : undefined,
          externalOnly ? { date: reviewedDate, time: reviewedTime, place: reviewedPlace } : undefined,
        );
        ownsDraft.current = true;
      }
      if (sourceNamespace && draft.date) rememberSourceDraftDate(sourceNamespace, draft.date);
      setSaveError(current => indoorFollowUp && current === changedCourseMessage ? current : "");
    } catch (failure) {
      logClientError("MeetingForm.writeDraft", new Error("Browser draft storage write failed"), {
        errorName: failure instanceof Error || failure instanceof DOMException ? failure.name : undefined,
      }, firebaseServices);
      setSaveError(
        mt(
          "초안을 저장하지 못했어요. 입력값과 브라우저 저장 공간을 확인해주세요.",
        ),
      );
    }
  }, [draft, stopText, untouched, saveScope, sourceNamespace, recovery.error, baseRevision, editBaseline, existing, firebaseServices, indoorFollowUp, indoorMinutes, originalCourseId, changedCourseMessage, isConversion, sourceDirect, externalOnly, reviewedDate, reviewedTime, reviewedPlace]);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const hasCapacityPreview = capacityImpact !== undefined;
  useEffect(() => {
    // 모바일에서는 긴 미리보기 첫 화면에서도 게시할 수 있어 본문 끝의 오류를 직접 보여 준다.
    if (!preview || saving || !saveError) return;
    if (!hasCapacityPreview && (existing || !window.matchMedia("(width < 64rem)").matches)) return;
    previewErrorRef.current?.scrollIntoView({ block: "center" });
  }, [existing, hasCapacityPreview, preview, saveError, saving]);
  /** 생성·일정 변경 모두 서버와 같은 경계(현재 시각 이하 거부)로 막는다. */
  const startNotFuture = () => {
    const scheduleChanged = draft.date !== initial.date || draft.time !== initial.time;
    if (existing && !scheduleChanged) return false;
    if (!isMeetingStartNotFuture(draft.date, draft.time)) return false;
    failWithFix(mt(START_NOT_FUTURE_MESSAGE), "date");
    return true;
  };
  const missingReopenPlace = reopen && draft.venue === "outdoor" &&
    (!draft.place.trim() || needsCourseStartPlace);
  const requirePlace = () => {
    failWithFix(needsCourseStartPlace ? journeyText("journey.courseStartNeedsPlace") : mt("집결 장소를 입력해주세요."), "place");
    goFix("place");
  };
  const confirmedDirect = confirmedSource === JSON.stringify([sourceConfirmationKey, draft.date]);
  const sourceBlocked = conversion && (conversion.blocked || conversion.cancelledDate === draft.date || conversion.source.freshness !== "fresh" ||
    conversion.source.snapshot.fields.scheduleStatus === "cancellation_reported" ||
    (sourceDirect && (!confirmedDirect || conversion.source.snapshot.fields.reservationStatus === "open" ||
      !Number.isInteger(draft.capacity) || (draft.capacity ?? 0) < 1 || (draft.capacity ?? 0) > 200)));
  const checkSourceFields = () => {
    if (!conversion) return true;
    if (conversion.returnAt && Date.parse(conversion.returnAt) <= meetingStartMs(draft.date, draft.time)) {
      failWithFix(journeyText("tour08.returnOrder"), "date");
      return false;
    }
    const issue = needsCourseStartPlace && !indoor ? "place" : sourceMeetingIssue(conversion.source, draft);
    if (!issue) return true;
    const key = issue === "place" ? "place" : "date";
    const message = issue === "place" ? mt("집결 장소를 입력해주세요.") :
      english ? "Confirm a source date and start time." : "원문의 개최 날짜와 집결 시각을 확인해주세요.";
    failWithFix(message, key);
    goFix(key);
    return false;
  };
  const description = [draft.description, conversion?.scheduleNote].filter(Boolean).join("\n\n");
  const submit = async () => {
    if (sourceBlocked || savingRef.current || stale || capacityImpact?.shortfall || (requiresOutdoorConfirmation && !outdoorChangesConfirmed)) return;
    if ((conversion?.scheduleNote && description.length > 12000) || !checkSourceFields() || startNotFuture() || (indoorFollowUp && !validMinutes)) return;
    if (!draft.venue) {
      failWithFix(mt("실내 모임인지 실외 모임인지 선택해주세요."), "venue");
      return;
    }
    if (missingReopenPlace) {
      requirePlace();
      return;
    }
    const courseIssue = meetingCourseIssue(draft, state.meetings.find((meeting) => meeting.id === initial.id));
    if (courseIssue) {
      failWithFix(mt(courseIssue), "course");
      return;
    }
    if (!existing && !dateConfirmed) {
      failWithFix(mt("개최 날짜와 시각을 확인해주세요."), "date");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    // 성공하면 다시 켜지 않는다 — 상세로 넘어가지 못하고 이 화면에 남아도 같은 모임을 또 만들지 않게(#2362).
    let saved = false;
    try {
      const submittedDraft = conversion ? null : draftVersion(scope);
      if (conversion) await conversion.save(conversion.scheduleNote ? { ...meetingToSave(), description } : meetingToSave(), sourceDirect);
      else if (indoorFollowUp) await onSave(meetingToSave(), baseRevision, originalCourseId);
      else if (capacityImpact) await onSave(meetingToSave(), baseRevision, undefined, capacityImpact);
      else await onSave(meetingToSave(), baseRevision);
      saved = true;
      // 화면을 떠난 뒤 온 응답은 다시 들어와 새로 쓴 초안을 지우지 않는다.
      if (!conversion && (mountedRef.current || draftVersion(scope) === submittedDraft)) clearDraft(scope);
    } catch (error) {
      if (indoorFollowUp && error instanceof IndoorFollowUpCourseChanged) {
        setDraft(current => clearCourse(current));
        setOriginalCourseId(undefined);
        setStopText("");
        setDateConfirmed(false);
        goFix("course");
      }
      setSaveError(
        error instanceof Error
          ? error.message
          : english
            ? "Could not save. Your draft is preserved."
            : mt("저장하지 못했어요. 초안은 보관했습니다."),
      );
    } finally {
      if (!saved) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };
  const kindLabel = (meeting: Meeting) =>
    meeting.kindId === "custom"
      ? (meeting.kindName ?? "")
      : (state.kinds.find((kind) => kind.id === meeting.kindId)?.name ?? "");
  const feeLabel = (fee: number) => (fee > 0 ? `${fee.toLocaleString()}${mt("원")}` : "");
  const savedMeeting = convertsOutdoor ? meetingToSave() : draft;
  const hideCapacity = externalEdit || (isConversion && !sourceDirect);
  const reviewRows = [
    { label: mt("모임 이름"), before: initial.title, after: draft.title },
    {
      label: mt("실내 / 실외"),
      before: meetingVenueLabel(initial.venue),
      after: meetingVenueLabel(draft.venue),
    },
    { label: mt("모임 종류"), before: kindLabel(initial), after: kindLabel(draft) },
    {
      label: mt("일시"),
      before: meetingDateTimeLabel(initial.date, initial.time, locale),
      after: meetingDateTimeLabel(draft.date, draft.time, locale),
    },
    { label: mt("집결 장소"), before: initial.place, after: savedMeeting.place, outdoorOnly: true },
    {
      label: mt("정원"),
      before: `${initial.capacity}${mt("명")}`,
      after: hideCapacity || (conversion && !draft.capacity) ? "" : `${draft.capacity}${mt("명")}`,
    },
    { label: mt("속도·운영 강도"), before: initial.pace, after: draft.pace },
    { label: mt("비용"), before: feeLabel(initial.fee), after: feeLabel(draft.fee) },
    { label: mt("우천 안내"), before: initial.weather, after: savedMeeting.weather, outdoorOnly: true },
    {
      label: mt("주차·현장 안내"),
      before: initial.parking,
      after: savedMeeting.parking,
      outdoorOnly: true,
    },
    {
      label: mt("합류 지점"),
      before: initial.joins
        .map((join) => `${join.time} ${join.place}`)
        .join(" / "),
      after: savedMeeting.joins
        .map((join) => `${join.time} ${join.place}`)
        .join(" / "),
      outdoorOnly: true,
    },
    {
      label: mt("코스의 매력·주의 구간"),
      before: initial.courseHighlights ?? "",
      after: draft.courseHighlights ?? "",
    },
    {
      label: mt("모집 소개"),
      before: initial.description,
      after: draft.description,
    },
  ]
    // 실외에서 전환할 때에는 저장으로 바뀌거나 지워지는 필드도 확인한다.
    .filter((row) => !(hideCapacity && row.label === mt("정원")))
    .filter((row) => !(indoor && row.outdoorOnly && !convertsOutdoor))
    // 수정은 바뀐 항목만, 새 모임은 적은 항목만 보인다 — 빈 항목마다 「안내 없음」을 찍지 않는다.
    .filter((row) => (existing ? row.before !== row.after : row.after.trim() !== ""));
  const requiresOutdoorConfirmation = convertsOutdoor && reviewRows.some((row) => row.outdoorOnly);
  /** 미리보기로 넘어가기 전에 저장을 막을 조건을 모두 본다 — 「모집 시작」을 누른 뒤에야 코스 오류가 나오지 않게(#1779). */
  const openPreview = () => {
    if (reading || saving) return;
    // 접힌 칸에 빠진 값이 있으면 펼친다 — 접힌 채로는 브라우저가 어느 칸인지 알려주지 못한다.
    formRef.current?.querySelectorAll<HTMLElement>("input:invalid, select:invalid, textarea:invalid").forEach((field) => {
      for (let node = field.closest("details"); node; node = node.parentElement?.closest("details") ?? null) node.open = true;
    });
    // 집결 장소는 필수다. 빈칸만 넣은 값은 브라우저 필수 검사를 통과하므로 먼저 본다.
    if (missingReopenPlace || (!conversion && draft.venue === "outdoor" && !draft.place.trim())) {
      requirePlace();
      return;
    }
    if (!formRef.current?.reportValidity()) return;
    if (indoorFollowUp && !validMinutes) {
      setSaveError(journeyText("indoorFollowUp.durationInvalid"));
      document.getElementById("indoor-follow-up-minutes")?.focus();
      return;
    }
    if (conversion?.scheduleNote && description.length > 12000) {
      setSaveError(journeyText("tour08.descriptionTooLong"));
      return;
    }
    if (!checkSourceFields()) return;
    if (!draft.date || !draft.time || (!externalOnly && startNotFuture())) {
      if (!draft.date || !draft.time) failWithFix(mt("날짜와 시각을 선택해주세요."), "date");
      goFix("date");
      return;
    }
    if (!indoor && draft.joins.slice(1).some((join) => !join.time)) {
      failWithFix(mt("합류 시각을 선택해주세요."), "join");
      goFix("join");
      return;
    }
    const courseIssue = meetingCourseIssue(draft, state.meetings.find((meeting) => meeting.id === initial.id));
    if (courseIssue) {
      failWithFix(mt(courseIssue), "course");
      goFix("course");
      return;
    }
    setSaveError("");
    setOutdoorChangesConfirmed(false);
    setPreview(true);
  };
  // 작성 단계 하단 막대: 버튼 두 개만 한 줄로 화면 맨 아래에 붙인다. 초안 자동 저장 상태 문구는
  // 막대를 두 줄로 키워 빼고, 저장 실패 같은 오류만 위쪽 경고(role=alert)와 같은 문장을 한 줄로
  // 줄여 막대 위에 보여준다 — 긴 양식 끝에서 버튼을 누르려는 사람이 위 경고를 놓치지 않게.
  const actions = () => (
    <div onPointerDown={preserveActionPosition} className="cp-form-actions cp-form-actions--bottom cp-form-actions--bar mobile-form-actions">
      {saveError && (
        <p className="cp-form-actions__error" title={saveError}>
          <Resolvable resolve={fixResolve()}>{saveError}</Resolvable>
        </p>
      )}
      <Button variant="outline" disabled={saving} onClick={onClose}>
        {mt("닫고 나중에 계속")}
      </Button>
      <Button
        variant="primary"
        disabled={reading || saving}
        onClick={openPreview}
      >
        {mt("모집글 미리보기")}
      </Button>
    </div>
  );
  const [reading, setReading] = useState(false);
  const patch = (next: Partial<Meeting>) => {
    if (next.date !== undefined && next.date !== draft.date) setConfirmedSource(undefined);
    setDraft((value) => ({ ...value, ...next }));
  };
  const routeNotice = (
    <IndoorRouteNotice meeting={draft} choice={routeChoice} compareFailed={routeCompareFailed} disabled={saving}
      onChoose={(from) => {
        const next = applyCourseRoute(draft, from);
        setDraft(next);
        setStopText(next.courseStops?.join("\n") ?? "");
      }} />
  );
  const quickReopen = reopen && !fullEditor && draft.venue && draft.title.trim() &&
    !missingReopenPlace && !meetingCourseIssue(draft) && !recovery.error;
  if (quickReopen) return (
    <section className="cp-form-panel">
      <h2>{draft.title}</h2>
      <p>{[meetingVenueLabel(draft.venue), kindLabel(draft), meetingPlaceText(draft), `${draft.capacity}${mt("명")}`, draft.courseSource?.name].filter(Boolean).join(" · ")}</p>
      <MeetingDateTimePicker
        id="reopen-date"
        label={requiredName(startLabel)}
        date={draft.date}
        time={draft.time}
        onChange={({ date = "", time }) => {
          setDateConfirmed(Boolean(date));
          patch({ date, time, joins: draft.joins.map((join, index) => ({
            ...join,
            time: index ? shiftMeetingTime(join.time, draft.time, time) : time,
          })) });
        }}
      />
      {draft.date && <p>{meetingDateTimeLabel(draft.date, draft.time, locale)}</p>}
      {routeNotice}
      {saveError && <p role="alert">{saveError}</p>}
      <div className="cp-actions">
        <Button variant="primary" loading={saving} disabled={!dateConfirmed} onClick={() => void submit()}>
          {journeyText("journey.publish")}
        </Button>
        <Button disabled={saving} onClick={() => { setDateConfirmed(false); setFullEditor(true); }}>
          {journeyText("journey.editDetails")}
        </Button>
      </div>
    </section>
  );
  if (preview) {
    const dateConfirmation = `${meetingDateTimeLabel(draft.date, draft.time, locale)}${english ? " " : ""}${mt("에 개최하는 모임이 맞습니다.")}`;
    const previewActions = (
      <div onPointerDown={preserveActionPosition} className="cp-form-actions cp-form-actions--bottom cp-form-actions--bar mobile-form-actions">
        <Button disabled={saving} onClick={() => setPreview(false)}>
          {mt("더 수정하기")}
        </Button>
        <Button
          variant="primary"
          disabled={!!sourceBlocked || (externalOnly && isMeetingStartNotFuture(draft.date, draft.time)) || saving || stale || !!capacityImpact?.shortfall || (!existing && !dateConfirmed) || (requiresOutdoorConfirmation && !outdoorChangesConfirmed)}
          loading={saving}
          onClick={() => void submit()}
        >
          {conversion ? (english ? "Create meeting" : "모임 만들기") : existing ? mt("변경 내용 저장") : mt("모집 시작")}
        </Button>
      </div>
    );
    return (
      <section className="cp-form-panel cp-form-preview">
        <div className="cp-section-heading">
          <div>
            <span className="cp-eyebrow">
              {existing ? mt("변경 내용 확인") : mt("게시 전 미리보기")}
            </span>
            <h2>{draft.title}</h2>
          </div>
          <Button disabled={saving} onClick={() => setPreview(false)}>
            {mt("작성으로 돌아가기")}
          </Button>
        </div>
        <div className="cp-stack">
          {conversion && <MeetingSourceReview source={conversion.source} english={english}
            direct={sourceDirect} onDirectChange={direct => { setConfirmedSource(undefined); setSourceDirect(direct); }}
            confirmed={confirmedDirect} onConfirm={checked => setConfirmedSource(checked ? JSON.stringify([sourceConfirmationKey, draft.date]) : undefined)}
            onCapacity={capacity => patch({ capacity })} draft={draft} />}
          <p>{draft.description}</p>
          {conversion?.scheduleNote?.split(/\n\s*\n/).map((paragraph, index) => <p key={index} style={{ whiteSpace: "pre-line" }}>{paragraph}</p>)}
          {indoorFollowUp && <>
            <p>{durationText}</p>
            <p>{journeyText("clubMeetingPageCopy.select_this_meeting_on_the_app")}</p>
            <p>{journeyText("indoorFollowUp.sharing")}</p>
          </>}
          <p>
            {meetingVenueLabel(draft.venue)} · {meetingDateTimeLabel(draft.date, draft.time, locale)}
            {indoor ? "" : ` · ${meetingPlaceText(draft)}`}
          </p>
          <CoursePreview
            meeting={completeDraft()}
            summary={<CourseSummary meeting={completeDraft()} />}
            showDirections={!indoor}
            onConfirmCourse={saving ? undefined : requestCourseReadyFocus}
            onPrepareCourse={saving ? undefined : () => goFix("course")}
          />
          <section
            className="cp-stack"
            aria-label={existing ? mt("변경 내용 요약") : mt("모집 운영 안내")}
          >
            <h3>{existing ? mt("저장할 변경 내용") : mt("모집 운영 안내")}</h3>
            <dl className="cp-review-summary">
              {reviewRows.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>
                    {existing && (
                      <>
                        <span className="cp-muted">
                          {mt("이전:")}
                          {row.before || mt("안내 없음")}
                        </span>
                        <br />
                      </>
                    )}
                    {existing ? mt("변경: ") : ""}
                    {row.after || mt("안내 없음")}
                  </dd>
                </div>
              ))}
            </dl>
            {existing && (
              <p className="cp-muted">
                {mt("중요 변경 공지 대상: 참석")}{" "}
                {
                  initial.registrations.filter(
                    (person) => person.status === "joined",
                  ).length
                }
                {mt("명 · 대기·자리 제안")}{" "}
                {
                  initial.registrations.filter(
                    (person) =>
                      person.status === "waiting" ||
                      person.status === "offered",
                  ).length
                }
                {mt("명. 실제 저장 시점의 최신 명단에 전달됩니다.")}
              </p>
            )}
          </section>
          {capacityImpact && <MeetingCapacityPreview impact={capacityImpact} meeting={initial} />}
          {stale && <div>
            <p role="alert">{journeyText("replacement.editConflict")}</p>
            <div className="cp-actions">
              <Button disabled={saving} onClick={() => {
                const courseStops = stopText.split("\n").map(line => line.trim()).filter(Boolean);
                const merged = editBaseline && mergeMeetingEdit(editBaseline, initial, { ...draft, courseStops });
                if (!merged) {
                  setSaveError(journeyText("replacement.editOverlap"));
                  return;
                }
                setDraft(merged);
                setStopText(merged.courseStops?.join("\n") ?? "");
                setEditBaseline(initial);
                setBaseRevision(initialRevision);
                setSaveError("");
                setPreview(false);
              }}>{journeyText("replacement.reviewLatest")}</Button>
              <Button disabled={saving} onClick={() => {
                setDraft(initial);
                setStopText(initial.courseStops?.join("\n") ?? "");
                setEditBaseline(initial);
                setBaseRevision(initialRevision);
                setSaveError("");
                setPreview(false);
              }}>{journeyText("replacement.discardStaleDraft")}</Button>
            </div>
          </div>}
          {saveError && (
            <div ref={previewErrorRef} className="cp-error" role="alert">
              <Resolvable resolve={fixResolve()}>{saveError}</Resolvable>
            </div>
          )}
          {requiresOutdoorConfirmation && (
            <Stack direction="row" align="center" className="cp-date-check">
              <Checkbox
                id={outdoorCheckId}
                aria-label={mt("위에 표시된 실외 집결·합류·안내 정보가 변경되거나 삭제되는 것을 확인했습니다.")}
                disabled={saving}
                checked={outdoorChangesConfirmed}
                onChange={(event) => setOutdoorChangesConfirmed(event.target.checked)}
              />
              <label htmlFor={outdoorCheckId}>
                {mt("위에 표시된 실외 집결·합류·안내 정보가 변경되거나 삭제되는 것을 확인했습니다.")}
              </label>
            </Stack>
          )}
          {existing ? previewActions : (
            <div className="cp-preview-actions mobile-form-actions">
              <Stack direction="row" align="center" className="cp-date-check">
                <Checkbox
                  id={dateCheckId}
                  aria-label={dateConfirmation}
                  disabled={saving}
                  checked={dateConfirmed}
                  onChange={(event) => setDateConfirmed(event.target.checked)}
                />
                <label htmlFor={dateCheckId}>
                  {dateConfirmation}
                </label>
              </Stack>
              {previewActions}
            </div>
          )}
        </div>
      </section>
    );
  }
  // 원문에서 종류를 알 수 없으면 서버가 저장을 거절한다. 접힌 설정 밖에서 고르게 한다.
  const chooseKind = isConversion && !initial.kindId;
  const kindFields = (
        <>
          <Field label={<>{mt("모임 종류")}{chooseKind && requiredMark}</>} htmlFor="meeting-kind">
            <Select
              id="meeting-kind"
              required={chooseKind}
              value={draft.kindId}
              onChange={(e) => {
                // 「다른 종류」는 이름을 새로 적어야 해서 기억하지 않는다.
                if (e.target.value !== "custom") rememberMeetingChoice(choicesUid, { kindId: e.target.value });
                patch({ kindId: e.target.value });
              }}
            >
              {conversion && <option value="">{english ? "Unconfirmed" : "미확인"}</option>}
              {state.kinds
                .filter((kind) => kind.active || kind.id === draft.kindId)
                .map((kind) => (
                  <option key={kind.id} value={kind.id}>
                    {kind.name}
                    {!kind.active ? mt(" (사용 중지)") : ""}
                  </option>
                ))}
              <option value="custom">{mt("다른 종류")}</option>
            </Select>
          </Field>
          {draft.kindId === "custom" && (
            <Field label={<>{mt("모임 종류 이름")}{requiredMark}</>} htmlFor="meeting-kind-name">
              <Input
                id="meeting-kind-name"
                required
                maxLength={80}
                value={draft.kindName ?? ""}
                onChange={(event) => patch({ kindName: event.target.value })}
              />
            </Field>
          )}
        </>
  );
  return (
    <section className="cp-form-panel">
      <h2 className="cp-form-title">{mt("모임 준비하기")}</h2>
      {recovery.meeting && (
        <Stack className="mb-4">
          <p className="cp-feedback" role="status">
            {mt(
              "작성하던 초안을 복구했어요. 게시된 모임 내용은 아직 바뀌지 않았습니다.",
            )}
          </p>
          <Stack direction="row" justify="end">
            <Button type="button" variant="ghost" onClick={() => void discardDraft()}>
              {mt("초안 버리고 나가기")}
            </Button>
          </Stack>
        </Stack>
      )}
      {saveError && (
        <div className="cp-error" role="alert">
          <Resolvable resolve={fixResolve()}>{saveError}</Resolvable>
          {recovery.error && (
            <Button
              onClick={() => {
                clearDraft(scope);
                onClose();
              }}
            >
              {mt("복구할 수 없는 초안 지우기")}
            </Button>
          )}
        </div>
      )}
      <form
        ref={formRef}
        className="cp-stack"
        onSubmit={(event) => {
          event.preventDefault();
          openPreview();
        }}
      >
        {conversion && !externalOnly && <MeetingSourceFields source={conversion.source} selectedDate={conversion.selectedDate}
          english={english} draft={draft} apply={change => {
            if (change.date || change.time) setDateConfirmed(false);
            if (change.place) {
              setEditingCustomPlace(true);
              autoPlace.current = null;
            }
            patch(change);
          }} />}
        {!indoorFollowUp && !externalOnly && <fieldset className="cp-venue-choice" aria-describedby="meeting-venue-hint">
          <legend className="ds-field__label">{mt("실내 / 실외")}{requiredMark}</legend>
          <div className="cp-venue-options">
            {MEETING_VENUE_OPTIONS.map((option) => (
              <label key={option.value} className="cp-venue-option">
                <input
                  type="radio"
                  name="meeting-venue"
                  value={option.value}
                  required
                  checked={draft.venue === option.value}
                  onChange={() => {
                    rememberMeetingChoice(choicesUid, { venue: option.value });
                    chooseVenue(option.value);
                  }}
                />
                <span>{mt(option.label)}</span>
              </label>
            ))}
          </div>
          <p id="meeting-venue-hint" className="cp-muted">
            {existing && !initial.venue && !draft.venue
              ? mt("이 모임은 아직 실내·실외가 정해지지 않았어요. 저장하려면 선택해주세요.")
              : mt(MEETING_VENUE_OPTIONS.find((option) => option.value === draft.venue)?.hint ?? "실내 모임으로 만들면, 신청한 사람의 앱 실내 라이딩에 이 모임이 표시돼요.")}
          </p>
        </fieldset>}
        {pendingVenue && (
          <section className="cp-import-confirm" role="region" aria-label={mt("실내·실외 변경 확인")}>
            <h3>{mt("고른 코스를 비울까요?")}</h3>
            <p className="cp-muted">
              {pendingVenue === "indoor"
                ? mt("실내 모임은 앱 실내 코스만 쓸 수 있어요. 실내로 바꾸면 고른 코스가 지워집니다.")
                : mt("앱 실내 코스는 실내 모임에서만 쓸 수 있어요. 실외로 바꾸면 고른 코스가 지워집니다.")}{" "}
              {mt("저장할 변경 내용은 미리보기에서 확인할 수 있어요.")}
            </p>
            <p>
              <strong>{draft.courseSource?.name}</strong>
            </p>
            <div className="cp-actions">
              <Button onClick={() => setPendingVenue(null)}>{mt("그대로 두기")}</Button>
              <Button variant="primary" onClick={() => applyVenue(pendingVenue, true)}>
                {pendingVenue === "indoor" ? mt("실내로 바꾸고 코스 비우기") : mt("실외로 바꾸고 코스 비우기")}
              </Button>
            </div>
          </section>
        )}
        <Field label={requiredName(startLabel)} htmlFor="meeting-date">
          <MeetingDateTimePicker
            id="meeting-date"
            label={requiredName(startLabel)}
            date={draft.date}
            time={draft.time}
            error={fixTarget === "date" ? saveError : undefined}
            onChange={({ date = draft.date, time }) => {
              setDateConfirmed(false);
              patch({
                date,
                time,
                joins: draft.joins.map((join, index) => ({
                  ...join,
                  time: index ? shiftMeetingTime(join.time, draft.time, time) : time,
                })),
              });
            }}
          />
        </Field>
        {warnDepartureReset && (draft.date !== initial.date || draft.time !== initial.time) &&
          <p role="status">{journeyText("departure.scheduleReset")}</p>}
        {!indoor && (
          <Field
            label={<>{mt("집결 장소")}{!conversion && requiredMark}</>}
            htmlFor={atCourseStart ? undefined : "meeting-place"}
            hint={placeHint}
            error={fixTarget === "place" ? saveError : undefined}
          >
            {courseStart && (
              <Stack direction="row" align="center" className="cp-place-start-check">
                <Checkbox
                  id={placeStartCheckId}
                  aria-label={mt("코스 출발 지점에서 모여요")}
                  checked={atCourseStart}
                  aria-describedby={atCourseStart ? placeFixedId : undefined}
                  onChange={(event) => chooseCourseStart(event.target.checked)}
                />
                <label htmlFor={placeStartCheckId}>{mt("코스 출발 지점에서 모여요")}</label>
              </Stack>
            )}
            {atCourseStart ? (
              <p className="cp-place-fixed" id={placeFixedId}>
                <MapPin size={ICON_SIZE.md} aria-hidden="true" />
                <strong>{draft.place}</strong>
              </p>
            ) : (
              <Input
                id="meeting-place"
                maxLength={300}
                required={!conversion}
                invalid={fixTarget === "place"}
                placeholder={conversion ? undefined : mt("모이는 곳")}
                value={draft.place}
                onChange={(e) => {
                  setEditingCustomPlace(true);
                  autoPlace.current = null;
                  setPlace(e.target.value);
                }}
              />
            )}
          </Field>
        )}
        <Field label={<>{mt("모임 이름")}{requiredMark}</>} htmlFor="meeting-title">
          <Input
            id="meeting-title"
            maxLength={300}
            required
            value={draft.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </Field>
        <section className="cp-course-section">
          <h3 className="ds-field__label">{draft.venue === "outdoor" ? journeyText("journey.optionalCourse") : <>{mt("코스")}{indoor && requiredMark}</>}</h3>
          {indoorFollowUp && !draft.courseSource && <Alert variant="info">{journeyText("indoorFollowUp.chooseCourse")}</Alert>}
        <CoursePreparation
          meeting={completeDraft()}
          onChange={(next) => {
            // 코스를 새로 고르면 모임 이름을 코스 이름으로 채운다 — 비어 있거나 이전 코스 이름 그대로일 때만.
            // 주최자가 적은 이름은 건드리지 않는다.
            const title = courseTitle(next.courseSource);
            const untouched = !next.title.trim() || next.title === courseTitle(draft.courseSource);
            const newCourse = !sameCourseSource(next.courseSource, draft.courseSource);
            if (newCourse && indoorFollowUp) {
              setOriginalCourseId(undefined);
              setSaveError("");
            }
            const updated = title && untouched && newCourse ? { ...next, title } : next;
            // 집결 장소가 비었거나, 자동으로 채운 그대로거나, 코스 출발 지점이면 새 코스의 출발 지점을 따른다.
            // 위치를 모르는 코스로 바꾸면 비워서 주최자가 적게 한다. 주최자가 직접 적은 장소는 건드리지 않는다.
            const place = courseStartPlaceText(next);
            if (next.venue === "outdoor" && (newCourse || place !== courseStartPlaceText(draft))
              && (!next.place.trim() || next.place === autoPlace.current || atCourseStart)) {
              setEditingCustomPlace(false);
              autoPlace.current = place || null;
              setDraft({ ...updated, place, joins: updated.joins.map((join, index) =>
                index || (join.place.trim() && join.place !== next.place) ? join : { ...join, place }) });
            } else {
              setDraft(updated);
            }
            setStopText(next.courseStops?.join("\n") ?? "");
          }}
          onBusyChange={setReading}
          initialMode={existing ? undefined : choices.courseMode}
          onModeChoose={(courseMode) => rememberMeetingChoice(choicesUid, { courseMode })}
        />
          {routeNotice}
        </section>
        {indoorFollowUp && <Field label={<>{journeyText("indoorFollowUp.duration")}{requiredMark}</>} htmlFor="indoor-follow-up-minutes">
          <Input id="indoor-follow-up-minutes" type="number" min={1} step={1} required
            value={indoorMinutes} onChange={event => setIndoorMinutes(event.target.value)} />
        </Field>}
        {chooseKind && kindFields}
        <Disclosure title={mt("자세한 설정")}>
        <div className="cp-form-grid cp-form-grid--pair">
          {!chooseKind && kindFields}
          {!externalEdit && !externalOnly && <Field label={<>{mt("정원")}{(!conversion || sourceDirect) && requiredMark}</>} htmlFor="meeting-capacity">
            <Input
              id="meeting-capacity"
              max={200}
              type="number"
              required={!conversion || sourceDirect}
              min="1"
              value={(conversion && !draft.capacity ? "" : draft.capacity) ?? ""}
              onChange={(e) => patch({ capacity: Number(e.target.value) })}
            />
          </Field>}
        </div>
        <Field label={mt("속도·운영 강도")} htmlFor="meeting-pace">
          <Input
            id="meeting-pace"
            maxLength={1000}
            value={draft.pace}
            onChange={(e) => patch({ pace: e.target.value })}
            placeholder={indoor ? mt("예: 2.5–3.0W/kg · 그룹 유지") : mt("예: 28–33km/h · 로테 없음")}
          />
        </Field>
        {conversion?.scheduleNote?.split(/\n\s*\n/).map((paragraph, index) => <p key={index} style={{ whiteSpace: "pre-line" }}>{paragraph}</p>)}
        <Field label={mt("모집 소개")} htmlFor="meeting-description">
          <Textarea
            id="meeting-description"
            maxLength={conversion?.scheduleNote ? 12000 - conversion.scheduleNote.length - 2 : indoorFollowUp ? 11800 : 12000}
            rows={3}
            value={draft.description}
            onChange={(e) => patch({ description: e.target.value })}
            placeholder={mt("어떤 풍경과 라이딩을 함께할지 소개해주세요.")}
          />
        </Field>
        <Disclosure title={mt("코스 소개·수동 보정")}>
            <div className="cp-form-grid">
              <Field label={mt("거리 (km)")} htmlFor="meeting-distance">
                <Input
                  id="meeting-distance"
                  type="number"
                  min="0"
                  step="any"
                  value={draft.distanceKm === undefined ? "" : twoDecimals(draft.distanceKm)}
                  placeholder={mt("미정이면 비워두세요")}
                  onChange={(e) =>
                    patch({
                      distanceKm:
                        e.target.value === ""
                          ? undefined
                          : twoDecimals(Number(e.target.value)),
                    })
                  }
                />
              </Field>
              <Field label={mt("획득고도 (m)")} htmlFor="meeting-elevation">
                <Input
                  id="meeting-elevation"
                  type="number"
                  min="0"
                  step="any"
                  value={draft.elevationGainM === undefined ? "" : twoDecimals(draft.elevationGainM)}
                  placeholder={mt("미정이면 비워두세요")}
                  onChange={(e) =>
                    patch({
                      elevationGainM:
                        e.target.value === ""
                          ? undefined
                          : twoDecimals(Number(e.target.value)),
                    })
                  }
                />
              </Field>
            </div>
            <Field
              label={mt("코스의 매력·보급·주의 구간")}
              htmlFor="meeting-highlights"
            >
              <Textarea
                id="meeting-highlights"
                maxLength={12000}
                rows={3}
                value={draft.courseHighlights ?? ""}
                onChange={(e) => patch({ courseHighlights: e.target.value })}
                placeholder={mt(
                  "풍경, 업힐, 쉬어갈 카페와 보급 계획을 알려주세요.",
                )}
              />
            </Field>
            <Field
              label={mt("주요 경유지 · 한 줄에 하나")}
              htmlFor="meeting-stops"
            >
              <Textarea
                id="meeting-stops"
                rows={4}
                value={stopText}
                onChange={(e) => setStopText(e.target.value)}
              />
            </Field>
            {hasCourse(draft) && <Field label={mt("코스 준비")} htmlFor="meeting-course">
              <Select
                ref={courseReadyRef}
                id="meeting-course"
                value={String(draft.courseReady)}
                onChange={(e) =>
                  patch({ courseReady: e.target.value === "true" })
                }
              >
                <option value="false">{mt("준비 중 · 모집 먼저 시작")}</option>
                <option value="true">{mt("코스 확정")}</option>
              </Select>
            </Field>}
        </Disclosure>
        {!indoor && <Disclosure title={mt("합류·이동 안내")}>
            <Field label={mt("우천 시 판단 안내")} htmlFor="meeting-weather">
              <Input
                id="meeting-weather"
                maxLength={3000}
                value={draft.weather}
                onChange={(e) => patch({ weather: e.target.value })}
                placeholder={mt("예: 토요일 18시에 진행 여부 안내")}
              />
            </Field>
            <Field label={mt("주차·현장 안내")} htmlFor="meeting-parking">
              <Textarea
                id="meeting-parking"
                maxLength={3000}
                value={draft.parking}
                onChange={(e) => patch({ parking: e.target.value })}
              />
            </Field>
            {draft.joins.slice(1).map((join) => (
              <div className="cp-form-grid" key={join.id}>
                <Field label={<>{mt("합류 장소")}{requiredMark}</>} htmlFor={`place-${join.id}`}>
                  <Input
                    id={`place-${join.id}`}
                    maxLength={300}
                    required
                    value={join.place}
                    onChange={(e) =>
                      patch({
                        joins: draft.joins.map((item) =>
                          item.id === join.id
                            ? { ...item, place: e.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                </Field>
                <Field label={requiredName(mt("합류 시각"))} htmlFor={`time-${join.id}`}>
                  <MeetingDateTimePicker
                    id={`time-${join.id}`}
                    label={requiredName(mt("합류 시각"))}
                    time={join.time}
                    error={join.time && join.time < draft.time ? mt("집결 시각보다 일러요.") : undefined}
                    onChange={({ time }) =>
                      patch({
                        joins: draft.joins.map((item) =>
                          item.id === join.id ? { ...item, time } : item,
                        ),
                      })
                    }
                  />
                </Field>
                <Stack direction="row" wrap><Button
                  variant="ghost"
                  onClick={() =>
                    patch({
                      joins: draft.joins.filter((item) => item.id !== join.id),
                    })
                  }
                >
                  {mt("지점 삭제")}
                </Button></Stack>
              </div>
            ))}
            <Stack direction="row" justify="end"><Button
              className="cp-form-add"
              variant="outline"
              onClick={() =>
                patch({
                  joins: [
                    ...draft.joins,
                    { id: `join-${Date.now()}`, place: "", time: draft.time },
                  ],
                })
              }
            >
              {mt("＋ 합류 지점 추가")}
            </Button></Stack>
        </Disclosure>}
        <Disclosure title={mt("비용 설정 · 필요한 모임만")}>
          <Field
            label={mt("예상 비용 · 없으면 0원")}
            hint={mt(
              "참고용 비용 안내입니다. 앱에서 입금·결제·환불을 처리하지 않습니다.",
            )}
            htmlFor="meeting-fee"
          >
            <Input
              id="meeting-fee"
              type="number"
              min="0"
              step="1000"
              value={draft.fee}
              onChange={(e) => patch({ fee: Number(e.target.value) })}
            />
          </Field>
        </Disclosure>
        </Disclosure>
        {actions()}
      </form>
    </section>
  );
}
