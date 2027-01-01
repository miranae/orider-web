import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { useTranslation } from "react-i18next";
import "./resources";
import EventMap, { type LocationData } from "../../components/event/EventMap";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useRetainedPageVisible } from "../../contexts/RetainedPageContext";
import { logClientError } from "../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { BUILTIN_COURSES } from "../club-preparation/builtinCourseCatalog";
import { indoorCourseText, loadIndoorCatalog, loadIndoorCoursePlan } from "../club-preparation/indoorCourseCatalog";
import { mt } from "../club-preparation/meetingText";
import { toObserverCourse } from "../event/observer/eventObserver";
import type { ObserverCourse } from "../observer/props";
import {
  isLocalWorldEventEnabled, isProductionWorldEventEnabled, placeWorldMarkers, useWorldEvent, worldLocation,
} from "../ride-world/useWorldEvent";

export interface CourseSpectateScope { geometry?: string; length?: number; loop?: boolean }

interface Props extends CourseSpectateScope {
  courseId: string;
  viewer: User;
  /** 새로고침을 누른 횟수. 경로를 못 읽었으면 다시 읽는다. */
  attempt?: number;
}

function useDocumentVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState === "visible");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

/** 공식 실내 코스의 경로. 읽지 못하면 null 이고, 다시 보일 때와 `attempt` 가 바뀔 때 다시 읽는다. */
function useCoursePath(courseId: string, visible: boolean, attempt: number) {
  const services = useFirebaseServices();
  const { i18n } = useTranslation();
  const [loaded, setLoaded] = useState<{ language: string; course: ObserverCourse } | null>(null);
  const language = i18n.language;
  const done = loaded?.language === language && loaded.course.courseId === courseId;
  useEffect(() => {
    if (done || !visible) return undefined;
    let current = true;
    void (async () => {
      const catalog = await loadIndoorCatalog(services);
      const course = catalog.courses.find(item => item.id === courseId) ?? BUILTIN_COURSES.find(item => item.id === courseId);
      if (!course) return;
      const { track } = await loadIndoorCoursePlan(course, services);
      if (!current || !track) return;
      const line = toObserverCourse(courseId, indoorCourseText(course, language, mt).name,
        track.points.map(point => [point.lat, point.lon] as const), track.distanceKm * 1000);
      if (line) setLoaded({ language, course: line });
    })().catch(failure => {
      logClientError("courseSpectate.path", new Error("Course path failed"), { code: firebaseDiagnosticCode(failure) },
        services, services.auth?.currentUser);
    });
    return () => { current = false; };
  }, [courseId, language, services, visible, attempt, done]);
  return loaded?.course.courseId === courseId ? loaded.course : null;
}

/** 코스 경로 위에 지금 달리는 사람을 보인다. 경로를 모르거나 관전이 거절되면 아무것도 그리지 않는다. */
export default function CourseSpectateMap({ courseId, geometry, length, loop, viewer, attempt = 0 }: Props) {
  const { t } = useTranslation("voiceRoom");
  const services = useFirebaseServices();
  // 문서가 숨었거나 다른 탭으로 가려진 동안에는 구독을 닫는다.
  const shown = useRetainedPageVisible();
  const visible = useDocumentVisible() && shown;
  const course = useCoursePath(courseId, visible, attempt);
  const enabled = course !== null && (isProductionWorldEventEnabled() || isLocalWorldEventEnabled());
  const [denied, setDenied] = useState(false);
  // 거절되면 구독 대상을 비운다. 방이 바뀌거나 다시 보이거나 새로고침하면 새로 구독해 다시 판단한다.
  useEffect(() => setDenied(false), [courseId, geometry, length, loop, visible, attempt]);
  // 숨긴 화면(<Activity>)은 지도를 파괴하지만 "이미 경로에 맞춤" 기억은 남긴다. 다시 보일 때 지도를 새로 만든다.
  const [mapGeneration, setMapGeneration] = useState(0);
  useEffect(() => setMapGeneration(generation => generation + 1), []);
  const frame = useWorldEvent(enabled && visible && !denied ? { courseId, geometry, length, loop } : undefined,
    viewer, undefined, undefined, false, true, undefined, () => setDenied(true));
  const path = useMemo(() => course ? [course.points.map(point => [point.lat, point.lon] as [number, number])] : [], [course]);
  if (!course || !enabled || denied) return null;
  // 관전 프레임에는 이름과 계정 ID 가 없어 점만 보인다. 아래 라이더 목록과 잇지 않는다.
  const locations: LocationData[] = placeWorldMarkers(frame?.markers ?? [], course)
    .map(marker => ({ ...worldLocation(marker), rideKind: undefined }));
  return (
    <section className="voice-room__map" aria-label={t("mapLabel", { course: course.name })}>
      <EventMap key={`${courseId}:${mapGeneration}`} locations={locations} courseLatlngs={path} participantDisplay="none"
        selectedUid={null} onSelectParticipant={() => {}}
        onLogError={(source, error, context) => logClientError(source, error, context, services, viewer)} />
    </section>
  );
}
