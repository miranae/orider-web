import { useEffect, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingSkeleton } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Alert, Button } from "../../theme/components";
import { firebaseDiagnosticCode, isPermissionDeniedError } from "../../utils/firebaseErrors";
import { loadSavedCourse, toCoursePlan } from "./courseCatalog";
import { parseMeetingDraft, type Meeting } from "./domain";
import { copyClubMeeting } from "./meetingCopy";
import { applyCoursePlan, clearCourse, type CoursePlan } from "./meetingCoursePlan";
import { checkOfficialRoute, type OfficialRouteCheck } from "./indoorCourseCatalog";
import { draftScope, readDraft } from "./meetingDrafts";
import { missingCourseStartLocation } from "./meetingPlaceMap";
import MeetingForm from "./MeetingForm";

async function checkCourse(
  meeting: Meeting, recovered: boolean, original: Meeting, services: ReturnType<typeof useFirebaseServices>,
): Promise<OfficialRouteCheck> {
  const { courseSource: source } = meeting;
  if (source?.kind === "builtin") {
    if (meeting.venue !== "indoor") return { meeting: clearCourse(meeting) };
    // 저장된 경로를 그대로 쓴다. 공식 경로와 다르면 작성 화면에서 묻는다.
    const checked = await checkOfficialRoute(meeting, source.id, services, original);
    if (recovered || !checked.meeting.courseSource) return checked;
    return { ...checked, meeting: {
      ...checked.meeting, courseReady: false, courseInfoVersion: 1,
      courseStops: checked.meeting.courseCheckpoints?.map(point => point.name) ?? [],
    } };
  }
  return { meeting: await checkOtherCourse(meeting, recovered, services) };
}

async function checkOtherCourse(meeting: Meeting, recovered: boolean, services: ReturnType<typeof useFirebaseServices>) {
  const { courseSource: source } = meeting;
  let plan: CoursePlan | undefined;
  if (source?.kind === "saved-course" && source.id && /^[A-Za-z0-9_-]{1,128}$/.test(source.id)) {
    const course = await loadSavedCourse(source.id, services).catch(error => {
      if (isPermissionDeniedError(error) || (error instanceof Error && error.message === "코스 메타데이터 조회 실패 (403)")) return null;
      throw error;
    });
    if (course) plan = toCoursePlan(course);
  } else if (source?.kind === "gpx" && meeting.venue === "outdoor" && (meeting.courseTrack?.points.length ?? 0) >= 2) {
    return validateEmbeddedCourse(meeting);
  } else if (source?.kind === "segments" && meeting.venue === "outdoor" && meeting.segments?.length) {
    return validateEmbeddedCourse(meeting);
  } else if (!source && !meeting.courseTrack && !meeting.segments?.length) {
    return meeting;
  }
  if (plan && meeting.venue !== "indoor" && source?.kind === "saved-course") {
    // 복구한 초안은 코스를 아직 쓸 수 있는지만 확인한다. 원본을 다시 적용하면 직접 고친 체크포인트·메모·거리가 사라진다.
    if (recovered) return meeting;
    return { ...applyCoursePlan(meeting, { ...plan, source: { ...plan.source, importedAt: source?.importedAt } }), courseReady: false };
  }
  return clearCourse(meeting);
}

function validateEmbeddedCourse(meeting: Meeting): Meeting {
  try {
    return parseMeetingDraft(meeting);
  } catch {
    return clearCourse(meeting);
  }
}

type Props = Omit<ComponentProps<typeof MeetingForm>, "initial" | "reopen" | "reopenDraft"> & {
  source: Meeting;
  draftNamespace: string;
};

export default function ReopenMeetingForm({ source, draftNamespace, ...props }: Props) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const [seed] = useState(() => {
    const initial = copyClubMeeting(source);
    const recovered = readDraft(`${draftNamespace}.${draftScope(initial, false)}`).meeting;
    return { initial, recovered, candidate: recovered ?? initial };
  });
  const [result, setResult] = useState<(OfficialRouteCheck & { removed: boolean }) | "error">();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    void checkCourse(seed.candidate, !!seed.recovered, seed.initial, services).then(checked => {
      if (current) setResult({ ...checked, removed: !!seed.candidate.courseSource && !checked.meeting.courseSource });
    }, error => {
      if (!current) return;
      setResult("error");
      logClientError("ReopenMeetingForm.checkCourse", new Error("Meeting course lookup failed"),
        { code: firebaseDiagnosticCode(error) }, services, viewer);
    });
    return () => { current = false; };
  }, [seed, services, attempt]);

  if (!result) return <LoadingSkeleton kind="list" count={3} />;
  if (result === "error") return <>
    <ErrorState title={t("journey.courseRetry")} onRetry={() => { setResult(undefined); setAttempt(n => n + 1); }} />
    <Button onClick={() => setResult({ meeting: clearCourse(seed.candidate), removed: true })}>
      {t("journey.skipCourse")}
    </Button>
  </>;

  const needsPlace = missingCourseStartLocation(result.meeting);
  const meeting = needsPlace ? {
    ...result.meeting,
    place: "",
    joins: result.meeting.joins.map((join, index) =>
      index === 0 && join.place.trim() === result.meeting.place.trim() ? { ...join, place: "" } : join),
  } : result.meeting;
  return <>
    {result.removed && <Alert variant="info">{t("journey.courseRemoved")}</Alert>}
    {needsPlace && <Alert variant="info">{t("journey.courseStartNeedsPlace")}</Alert>}
    <MeetingForm {...props} draftNamespace={draftNamespace} reopen
      initial={seed.recovered ? seed.initial : meeting}
      routeChoice={result.choice} routeCompareFailed={result.compareFailed}
      reopenDraft={seed.recovered ? meeting : undefined} />
  </>;
}
