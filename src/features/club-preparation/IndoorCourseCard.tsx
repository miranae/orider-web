import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Button, Disclosure, Stack } from "../../theme/components";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { twoDecimals } from "./checkpointPresentation";
import {
  indoorCourseText,
  loadIndoorCourseDetail,
  type IndoorCourse,
  type IndoorCourseDetail,
  type ServerIndoorCourse,
} from "./indoorCourseCatalog";
import { mt } from "./meetingText";

const ElevationChart = lazy(() => import("../../components/ElevationChart"));

const km = (value: number) => `${twoDecimals(value).toLocaleString()}km`;

/** 1 km 당 상승으로 나눈다: 10 m 미만 평지, 30 m 미만 구릉, 그 이상 오르막. */
function terrain(gainM: number, distanceKm: number): string {
  const perKm = gainM / distanceKm;
  return perKm < 10 ? mt("평지") : perKm < 30 ? mt("구릉") : mt("오르막");
}

/** 못 받은 사진은 자리까지 지운다. */
function CoursePhoto({ src, alt }: { src?: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return <img className="cp-indoor-course-photo" src={src} alt={alt} loading="lazy" width={1600} height={900} onError={() => setFailed(true)} />;
}

/** 펼쳤을 때 본문을 한 번 읽는다. 다시 접었다 펴도 받은 값을 쓴다. */
function CourseDetail({ course, language }: { course: ServerIndoorCourse; language: string }) {
  const services = useFirebaseServices();
  const [detail, setDetail] = useState<IndoorCourseDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const load = async () => {
    if (pending.current) return;
    pending.current = true;
    setFailed(false);
    try {
      setDetail(await loadIndoorCourseDetail(course, services, language));
    } catch (failure) {
      logClientError("CoursePreparation.indoorCourseDetail", new Error("Indoor course detail failed"),
        { code: firebaseDiagnosticCode(failure), courseId: course.id }, services, services.auth?.currentUser);
      setFailed(true);
    } finally {
      pending.current = false;
    }
  };
  const loadOnce = useRef(load);
  useEffect(() => { void loadOnce.current(); }, []);

  if (failed) return (
    <Stack direction="row" align="center" wrap>
      <p role="alert">{mt("코스 소개를 불러오지 못했어요.")}</p>
      <Button size="sm" touchHeight onClick={() => void load()}>{mt("코스 소개 다시 불러오기")}</Button>
    </Stack>
  );
  if (!detail) return <p role="status">{mt("코스 소개를 불러오고 있어요.")}</p>;
  const { elevationGainM, profile } = detail;
  return (
    <>
      {elevationGainM !== undefined && (
        <dl className="cp-review-summary">
          <div><dt>{mt("상승고도")}</dt><dd>{Math.round(elevationGainM).toLocaleString()}m</dd></div>
          <div><dt>{mt("지형")}</dt><dd>{terrain(elevationGainM, detail.distanceKm)}</dd></div>
        </dl>
      )}
      {profile.length >= 2 && (
        <ErrorBoundary fallback={() => null}>
          <div role="img" aria-label={`${mt("고도표")} ${Math.round(Math.min(...profile.map(point => point.elevation)))}m – ${Math.round(Math.max(...profile.map(point => point.elevation)))}m`}>
            <Suspense fallback={null}>
              <ElevationChart data={profile} height={160} colorByGrade />
            </Suspense>
          </div>
        </ErrorBoundary>
      )}
      {detail.story && <p>{detail.story}</p>}
      {detail.spots.length > 0 && (
        <>
          <strong>{mt("볼거리")}</strong>
          <ul className="cp-indoor-course-spots">
            {detail.spots.map((spot, index) => (
              <li key={index}>
                <p><span className="cp-muted">{km(spot.atMeters / 1000)}</span> <strong>{spot.name}</strong></p>
                {spot.text && <p>{spot.text}</p>}
                <CoursePhoto src={spot.photoUrl} alt={spot.name} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export default function IndoorCourseCard({ course, language, loading, disabled, onImport }: {
  course: IndoorCourse;
  language: string;
  loading: boolean;
  disabled: boolean;
  onImport: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const nameId = useId();
  const text = indoorCourseText(course, language, mt);
  // 저장소 목록은 목록 문서가 없어 이름과 설명만 보인다.
  const server = "contentId" in course ? course : null;
  return (
    <li>
      <div className="cp-indoor-course-text">
        <strong id={nameId}>{text.name}</strong>
        <p className="cp-muted">{text.description}</p>
        {server?.distanceKm !== undefined && <p className="cp-muted">{km(server.distanceKm)}</p>}
      </div>
      <Button size="sm" touchHeight loading={loading} disabled={disabled} aria-describedby={nameId} onClick={onImport}>
        {mt("이 코스 가져오기")}
      </Button>
      <CoursePhoto src={server?.coverUrl} alt="" />
      {server && (
        <Disclosure
          className="cp-indoor-course-more"
          title={<>{mt("코스 자세히 보기")}<span className="sr-only"> {text.name}</span></>}
          onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}
        >
          {opened && <CourseDetail key={language} course={server} language={language} />}
        </Disclosure>
      )}
    </li>
  );
}
