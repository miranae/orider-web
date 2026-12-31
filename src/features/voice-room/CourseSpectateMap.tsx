import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { useTranslation } from "react-i18next";
import "./resources";
import EventMap, { type LocationData } from "../../components/event/EventMap";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useRetainedPageVisible } from "../../contexts/RetainedPageContext";
import { logClientError } from "../../services/errorLogger";
import { getPublicUserProfiles } from "../../services/publicProfiles";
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

/** 공식 실내 코스의 경로. 목록에서 읽지 못하면 null 이다. */
function useCoursePath(courseId: string) {
  const services = useFirebaseServices();
  const { i18n } = useTranslation();
  const [loaded, setLoaded] = useState<ObserverCourse | null>(null);
  const language = i18n.language;
  useEffect(() => {
    let current = true;
    void (async () => {
      const catalog = await loadIndoorCatalog(services);
      const course = catalog.courses.find(item => item.id === courseId) ?? BUILTIN_COURSES.find(item => item.id === courseId);
      if (!course) return;
      const { track } = await loadIndoorCoursePlan(course, services);
      if (!current || !track) return;
      setLoaded(toObserverCourse(courseId, indoorCourseText(course, language, mt).name,
        track.points.map(point => [point.lat, point.lon] as const), track.distanceKm * 1000));
    })().catch(failure => {
      logClientError("courseSpectate.path", new Error("Course path failed"), { code: firebaseDiagnosticCode(failure) },
        services, services.auth?.currentUser);
    });
    return () => { current = false; };
  }, [courseId, language, services]);
  return loaded?.courseId === courseId ? loaded : null;
}

/** 프레임에는 이름이 없어 공개 프로필에서 읽는다. */
function useRiderNames(uids: string[]) {
  const services = useFirebaseServices();
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const key = JSON.stringify([...uids].sort());
  useEffect(() => {
    const missing = (JSON.parse(key) as string[]).filter(uid => !names.has(uid));
    if (!missing.length) return undefined;
    let current = true;
    getPublicUserProfiles(missing, services.firestore, services).then(profiles => {
      // 프로필이 없는 사람도 기억해 다시 읽지 않는다.
      if (current) setNames(previous => new Map([...previous, ...missing.map(uid => [uid, profiles.get(uid)?.nickname ?? ""] as const)]));
    }).catch(failure => {
      logClientError("courseSpectate.names", failure, { count: missing.length }, services, services.auth?.currentUser);
    });
    return () => { current = false; };
  }, [key, names, services]);
  return names;
}

/** 코스 경로 위에 지금 달리는 사람을 보인다. 경로를 모르거나 관전이 거절되면 아무것도 그리지 않는다. */
export default function CourseSpectateMap({ courseId, geometry, length, loop, viewer }: Props) {
  const { t } = useTranslation("voiceRoom");
  const services = useFirebaseServices();
  // 문서가 숨었거나 다른 탭으로 가려진 동안에는 구독을 닫는다.
  const shown = useRetainedPageVisible();
  const visible = useDocumentVisible() && shown;
  const course = useCoursePath(courseId);
  const enabled = course !== null && (isProductionWorldEventEnabled() || isLocalWorldEventEnabled());
  const [denied, setDenied] = useState(false);
  // 다시 보이면 구독을 새로 하므로 거절 상태도 다시 판단한다.
  useEffect(() => setDenied(false), [courseId, visible]);
  const frame = useWorldEvent(enabled && visible ? { courseId, geometry, length, loop } : undefined,
    viewer, undefined, undefined, false, true, undefined, () => setDenied(true));
  const [selected, setSelected] = useState<string | null>(null);
  const markers = useMemo(() => placeWorldMarkers(frame?.markers ?? [], course), [frame, course]);
  const names = useRiderNames(markers.flatMap(marker => marker.uid ? [marker.uid] : []));
  const path = useMemo(() => course ? [course.points.map(point => [point.lat, point.lon] as [number, number])] : [], [course]);
  if (!course || !enabled || denied) return null;
  const locations: LocationData[] = markers.map(marker => {
    const name = (marker.uid && names.get(marker.uid)) || t("riderFallback");
    return { ...worldLocation(marker), rideKind: undefined, displayName: marker.uid === viewer.uid ? `${name} (${t("me")})` : name };
  });
  return (
    <section className="voice-room__map" aria-label={t("mapLabel", { course: course.name })}>
      <EventMap key={courseId} locations={locations} courseLatlngs={path} participantDisplay="nickname"
        selectedUid={selected} onSelectParticipant={uid => setSelected(current => current === uid ? null : uid)}
        onLogError={(source, error, context) => logClientError(source, error, context, services, viewer)} />
    </section>
  );
}
