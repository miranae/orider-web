import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { SEARCH_PAGE_SIZE } from "../../constants/pagination";
import { readStoredElevationProfile } from './segmentCatalog';
import { decodePolyline } from '../../utils/polyline';
import { cumulativeDistances } from '../courseEngine/geo';
import type { CourseCheckpoint, CoursePoint, CourseTrack } from './domain';
import type { CoursePlan } from './meetingCoursePlan';
import { listPublicCourses } from '../../services/publicCourses';
import { matchesCourseSearch, tokenizeCourseSearch } from '../courses/courseCatalog';
import { courseFromSnapshotData } from '../courses/courseSnapshot';
import { isVisibleCourseDocData } from '../courses/courseVisibility';

export type SavedCourseChoice = {
  id: string;
  name: string;
  description?: string;
  distanceKm?: number;
  elevationGainM?: number;
  checkpoints: CourseCheckpoint[];
  track?: CourseTrack;
  segmentIds?: string[];
};
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonnegative = (value: unknown): value is number => finite(value) && value >= 0;
const coordinate = (lat: unknown, lon: unknown): boolean => finite(lat) && finite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/**
 * 공개 코스의 필요한 필드만 가져온다. 고저차로 누적 획고를 추정하지 않는다.
 * `visibility` 가 없는 코스는 공개다 — 서버(course.ts)·상세(courseDetailAsset)와 같은 기준. 운영 코스 135개 중
 * 118개가 이 필드 없이 저장돼 있어, `=== 'public'` 로 거르면 모임 화면에 17개만 보였다(2026-11-15).
 */
export function parseSavedCourse(id: string, data: Record<string, unknown>): SavedCourseChoice | null {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !isVisibleCourseDocData(data) || (data.visibility ?? 'public') !== 'public' || typeof data.name !== 'string' || !data.name.trim()) return null;
  const name = data.name.trim().slice(0, 300);
  const distanceKm = nonnegative(data.distance) ? data.distance / 1000 : undefined;
  const elevationGainM = nonnegative(data.elevationGain) ? data.elevationGain : undefined;
  const checkpoints: CourseCheckpoint[] = Array.isArray(data.waypoints) ? data.waypoints.slice(0, 100).flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    if (!coordinate(value.latitude, value.longitude)) return [];
    return [{ name: typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 300) : `체크포인트 ${index + 1}`, type: typeof value.type === 'string' ? value.type.slice(0, 100) : undefined, note: typeof value.note === 'string' ? value.note.slice(0, 1000) : undefined, lat: value.latitude as number, lon: value.longitude as number, distanceKm: nonnegative(value.distanceFromStartMeters) ? value.distanceFromStartMeters / 1000 : undefined, source: 'course' as const }];
  }).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)) : [];
  let points: CoursePoint[] = [];
  if (Array.isArray(data.trackPoints)) {
    const raw = data.trackPoints;
    const stride = Math.max(1, Math.ceil(raw.length / 1800));
    points = raw.flatMap((point, index) => {
      if (index % stride !== 0 && index !== raw.length - 1) return [];
      if (!point || typeof point !== 'object') return [];
      const value = point as Record<string, unknown>;
      if (!coordinate(value.lat, value.lon)) return [];
      return [{ lat: value.lat as number, lon: value.lon as number, ...(finite(value.alt) ? { ele: value.alt } : {}) }];
    });
  }
  if (points.length < 2 && typeof data.polyline === 'string' && data.polyline.length <= 200_000) {
    try {
      const decoded = decodePolyline(data.polyline, 20_000);
      const stride = Math.max(1, Math.ceil(decoded.length / 1800));
      points = decoded.flatMap(([lat, lon], index) => (index % stride === 0 || index === decoded.length - 1) && coordinate(lat, lon) ? [{lat, lon}] : []);
    } catch { points = []; }
  }
  const elevationProfile = readStoredElevationProfile(Array.isArray(data.elevationProfile) ? data.elevationProfile.map(point => point && typeof point === 'object' ? { distance: point.d, elevation: point.e } : point) : undefined);
  const distances = cumulativeDistances(points);
  const measuredDistance = (distances[distances.length - 1] ?? 0) / 1000;
  const track: CourseTrack | undefined = points.length > 1 ? { fileName: name, points, segmentStarts: [0], distanceKm: distanceKm ?? measuredDistance, elevationGainM, elevationProfile } : undefined;
  return { id, name, description: typeof data.description === 'string' ? data.description.slice(0, 5000) : undefined, distanceKm, elevationGainM, checkpoints, track, segmentIds: Array.isArray(data.segmentIds) ? data.segmentIds.filter((value): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)).slice(0, 50) : undefined };
}

let readiness: Promise<void> | undefined;
async function catalogServices(injected?: FirebaseServices) {
  if (injected) return injected;
  // eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 fallback만 초기화한다. 임베드 CoursePreparation은 services를 주입한다.
  const services = await import('../../services/firebase');
  readiness ??= (async () => { if (!services.getFirebaseApp()) await services.initFirebase(); })().catch(error => { readiness = undefined; throw error; });
  await readiness;
  return { firestore: services.firestore, auth: services.auth, functions: services.functions, ensureAppCheckReady: services.ensureAppCheckReady, getAppCheckToken: services.getAppCheckToken };
}

export function loadCourseCatalogPage(cursor: string | null = null, injected?: FirebaseServices) {
  return searchCourseCatalog('', injected, cursor);
}

/** 첫 낱말은 서버에서 찾고 나머지 낱말은 검색용 메타데이터에서 확인한다. */
export async function searchCourseCatalog(text: string, injected?: FirebaseServices, cursor: string | null = null) {
  const [keyword, ...remainingTokens] = tokenizeCourseSearch(text);
  if (text.trim() && !keyword) return { items: [], cursor: null, hasMore: false };

  const page = await listPublicCourses(await catalogServices(injected), {
    mode: 'picker', limit: SEARCH_PAGE_SIZE, cursor, keyword,
  });
  const items = page.rows.flatMap(({ id, data }) => {
    if (remainingTokens.length && !matchesCourseSearch(courseFromSnapshotData(id, data), remainingTokens)) return [];
    const course = parseSavedCourse(id, data);
    return course ? [course] : [];
  });
  return { items, cursor: page.nextCursor, hasMore: page.nextCursor !== null };
}

/** 고른 코스 하나의 경로까지 읽는다(상세와 같은 트랙 파일·캐시). 지금은 가져올 수 없는 코스면 null. */
export async function loadSavedCourse(id: string, injected?: FirebaseServices): Promise<SavedCourseChoice | null> {
  const { loadCourseSource } = await import('../courses/courseDetailAsset');
  const data = await loadCourseSource(await catalogServices(injected), id);
  return data ? parseSavedCourse(id, data) : null;
}

export async function loadCourseCatalog(): Promise<SavedCourseChoice[]> { return (await loadCourseCatalogPage()).items; }

export function toCoursePlan(course: SavedCourseChoice): CoursePlan {
  return { source: { kind: 'saved-course', id: course.id, name: course.name, importedAt: Date.now() }, distanceKm: course.distanceKm, elevationGainM: course.elevationGainM, checkpoints: structuredClone(course.checkpoints), track: course.track ? structuredClone(course.track) : undefined, segments: [] };
}
