import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { z } from 'zod';
import type { FirebaseServices } from '../../contexts/FirebaseServicesContext';
import { callApprovedEmbeddedMutation } from '../../embedded/callApprovedActivityRead';
import { logClientError } from '../../services/errorLogger';
import { getRuntimeConfig, isEmulatorRuntime, isFunctionsGatewayRuntime } from '../../services/runtimeConfig';
import { firebaseDiagnosticCode } from '../../utils/firebaseErrors';
import { cumulativeDistances } from '../courseEngine/geo';
import { BUILTIN_COURSES, loadBuiltinCoursePlan, type BuiltinCourse } from './builtinCourseCatalog';
import { indoorCourseIssue, type CourseTrack, type Meeting } from './domain';
import { courseGeometrySha256, indoorCourseHash } from '../indoor-leaderboard/courseHash';
import { applyCoursePlan, clearCourse, readGpxCoursePlan, type CoursePlan } from './meetingCoursePlan';

/**
 * 공식 실내 코스 (#2528). 목록과 경로는 서버가 정본이고, 서버에 공개된 코스가 없거나 조회에 실패하면
 * 저장소에 든 목록을 쓴다. 두 목록은 섞지 않는다.
 */
type Localized = Record<string, string>;
export type ServerIndoorCourse = {
  /** 모임 `courseSource.id` 로 저장하는 값. */
  id: string;
  contentId: string;
  name: string;
  names: Localized;
  descriptions: Localized;
  /** 소개의 한 줄. 없으면 설명을 보인다. */
  headlines?: Localized;
  distanceKm?: number;
  coverUrl?: string;
  /** 서버 본문 점열의 해시. 순위의 `courseHash` 를 만들기 전에 받은 점열을 확인한다. */
  geometrySha256?: string;
};
export type IndoorCourse = BuiltinCourse | ServerIndoorCourse;
export type IndoorCatalog = {
  courses: readonly IndoorCourse[];
  /** 서버가 내린 코스. 서버는 새 모임에서 이 id 를 거부한다. */
  unlisted: ReadonlySet<string>;
  /** false 면 서버 목록을 확인하지 못했다. */
  reachable: boolean;
};

const CATALOG_TIMEOUT_MS = 5_000;
const CONTENT_TIMEOUT_MS = 15_000;

const localized = z.object({ ko: z.string().min(1), en: z.string().min(1) }).catchall(z.string());
const image = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) });
// 소개는 보기에만 쓴다. 형식이 어긋난 항목은 버리고 코스는 고를 수 있게 둔다.
const listIntro = z.object({ headline: localized, cover: image.optional().catch(undefined) }).optional().catch(undefined);
const spotSchema = z.object({
  atMeters: z.number().nonnegative(), name: localized,
  text: localized.optional().catch(undefined), photo: image.optional().catch(undefined),
});
const packIntro = z.object({
  story: localized.optional().catch(undefined), spots: z.array(spotSchema).optional().catch(undefined),
}).optional().catch(undefined);
const entrySchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_]{0,47}$/),
  courseId: z.string().regex(/^builtin_[a-z0-9][a-z0-9_]{0,47}$/),
  names: localized,
  descriptions: localized,
  listed: z.boolean(),
  order: z.number().int(),
  distanceMeters: z.number().positive().optional().catch(undefined),
  geometrySha256: z.string().regex(/^[0-9a-f]{64}$/).optional().catch(undefined),
  intro: listIntro,
  // 3D 관전 배경. 없거나 모양이 달라도 코스 목록은 그대로 쓴다.
  backdrop: z.object({ assetId: z.string().min(1), format: z.unknown() }).optional().catch(undefined),
});
const catalogSchema = z.union([
  z.object({ unchanged: z.literal(true), digest: z.string() }),
  z.object({ unchanged: z.literal(false), digest: z.string(), courses: z.array(entrySchema) }),
]);
const contentSchema = z.object({ packJson: z.string() });
const packSchema = z.object({
  courseId: z.string(),
  points: z.array(z.object({
    latitude: z.number().finite(),
    longitude: z.number().finite(),
    elevationM: z.number().finite().nullish(),
  })).min(2),
  intro: packIntro,
});

type Entry = z.infer<typeof entrySchema>;
const cache = new WeakMap<Functions, { digest: string; entries: Entry[] }>();
const emulatorClients = new WeakSet<Functions>();

async function call(services: FirebaseServices, name: 'getIndoorCourseCatalog' | 'getIndoorContent', data: object): Promise<unknown> {
  const viewer = services.auth.currentUser;
  if (services.scope === 'embedded') return callApprovedEmbeddedMutation(services, viewer, name, data);
  await services.ensureAppCheckReady();
  if (services.auth.currentUser !== viewer) throw new Error('account_changed');
  const functions = isFunctionsGatewayRuntime(getRuntimeConfig())
    ? services.functions : getFunctions(services.functions.app, 'asia-northeast3');
  if (isEmulatorRuntime() && functions !== services.functions && !emulatorClients.has(functions)) {
    connectFunctionsEmulator(functions, 'localhost', Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001));
    emulatorClients.add(functions);
  }
  return (await httpsCallable(functions, name)(data)).data;
}

/** App Check 준비까지 포함해 기다리는 시간을 제한한다. 늦게 온 응답은 버린다. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('indoor-course/timeout')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function readEntries(services: FirebaseServices): Promise<Entry[]> {
  const known = services.functions && cache.get(services.functions);
  const reply = catalogSchema.parse(await within(CATALOG_TIMEOUT_MS,
    call(services, 'getIndoorCourseCatalog', known ? { digest: known.digest } : {})));
  if (reply.unchanged) {
    if (!known) throw new Error('indoor-course/unexpected-unchanged');
    return known.entries;
  }
  cache.set(services.functions, { digest: reply.digest, entries: reply.courses });
  return reply.courses;
}

/** 소개 사진은 공개 읽기라 토큰 없이 주소로 받는다(orider-g1-web#4806). */
function courseImageUrl(services: FirebaseServices, photo: { sha256: string } | undefined): string | undefined {
  const bucket = services.functions?.app.options?.storageBucket;
  if (!photo || !bucket) return undefined;
  const origin = isEmulatorRuntime() ? `http://localhost:${import.meta.env.VITE_STORAGE_EMULATOR_PORT || 9199}` : 'https://firebasestorage.googleapis.com';
  return `${origin}/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(`indoor-course-images/${photo.sha256}.webp`)}?alt=media`;
}

/** 코스에 게시된 3D 배경 에셋 id. 없으면 null. 조회 실패는 던진다. */
export async function loadIndoorCourseBackdrop(services: FirebaseServices, courseId: string): Promise<string | null> {
  return (await readEntries(services)).find(entry => entry.courseId === courseId)?.backdrop?.assetId ?? null;
}

/** 실패해도 던지지 않는다 — 저장소 목록으로 모임을 만들 수 있어야 한다. */
export async function loadIndoorCatalog(services: FirebaseServices): Promise<IndoorCatalog> {
  let entries: Entry[];
  try {
    entries = await readEntries(services);
  } catch (failure) {
    logClientError('indoorCourseCatalog.list', new Error('Indoor course list failed'),
      { code: firebaseDiagnosticCode(failure) }, services, services.auth?.currentUser);
    return { courses: BUILTIN_COURSES, unlisted: new Set(), reachable: false };
  }
  const listed = entries.filter(entry => entry.listed).sort((a, b) => a.order - b.order)
    .map(entry => ({
      id: entry.courseId, contentId: entry.id, name: entry.names.ko, names: entry.names, descriptions: entry.descriptions,
      headlines: entry.intro?.headline,
      distanceKm: entry.distanceMeters === undefined ? undefined : entry.distanceMeters / 1000,
      coverUrl: courseImageUrl(services, entry.intro?.cover),
      geometrySha256: entry.geometrySha256,
    }));
  return {
    courses: listed.length ? listed : BUILTIN_COURSES,
    unlisted: new Set(entries.filter(entry => !entry.listed).map(entry => entry.courseId)),
    reachable: true,
  };
}

/**
 * 저장된 코스 id 에 대응하는 공식 코스. `unavailable` 은 서버가 새 모임에 받지 않는 코스,
 * `unknown` 은 목록을 확인하지 못해 알 수 없는 코스다.
 */
export function officialIndoorCourse(catalog: IndoorCatalog, id: string): IndoorCourse | 'unavailable' | 'unknown' {
  const listed = catalog.courses.find(course => course.id === id);
  if (listed && !catalog.unlisted.has(id)) return listed;
  if (catalog.unlisted.has(id)) return 'unavailable';
  // 서버 목록에 아직 없는 저장소 코스는 서버가 계속 받는다.
  return BUILTIN_COURSES.find(course => course.id === id) ?? (catalog.reachable ? 'unavailable' : 'unknown');
}

const pick = (values: Localized, language: string) => values[language] || values[language.split('-')[0]!] || values.en!;

/** `description` 은 목록의 한 줄이다. 소개의 `headline` 이 있으면 그것을 쓴다. */
export function indoorCourseText(course: IndoorCourse, language: string, bundled: (key: string) => string): { name: string; description: string } {
  if (!('contentId' in course)) return { name: bundled(course.name), description: bundled(course.description) };
  return { name: pick(course.names, language), description: pick(course.headlines ?? course.descriptions, language) };
}

async function readCoursePack(course: ServerIndoorCourse, services: FirebaseServices) {
  const reply = contentSchema.parse(await within(CONTENT_TIMEOUT_MS, call(services, 'getIndoorContent', { id: course.contentId })));
  const pack = packSchema.parse(JSON.parse(reply.packJson));
  if (pack.courseId !== course.id) throw new Error('indoor-course/content-mismatch');
  return pack;
}

/**
 * 앱이 이 코스를 탈 때 쓰는 점열의 `courseHash`. 간소화하지 않은 서버 본문으로 만들고,
 * 목록의 경로 해시와 다르면 다른 순위를 보이지 않도록 던진다.
 */
export async function loadIndoorCourseHash(course: ServerIndoorCourse, services: FirebaseServices): Promise<string> {
  const { points } = await readCoursePack(course, services);
  if (await courseGeometrySha256(points) !== course.geometrySha256) throw new Error('indoor-course/geometry-mismatch');
  return indoorCourseHash(points);
}

async function readCourseContent(course: ServerIndoorCourse, services: FirebaseServices) {
  const pack = await readCoursePack(course, services);
  // GPX 업로드·저장소 코스와 같은 파싱·간소화를 거쳐야 저장된 경로와 비교할 수 있다.
  const points = pack.points.map(point => `<trkpt lat="${point.latitude}" lon="${point.longitude}">${
    point.elevationM === null || point.elevationM === undefined ? '' : `<ele>${point.elevationM}</ele>`}</trkpt>`).join('');
  return { intro: pack.intro, plan: readGpxCoursePlan(`<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`, `${course.contentId}.gpx`) };
}

export type IndoorCourseDetail = {
  distanceKm: number;
  elevationGainM?: number;
  /** 거리·고도(m). 고도가 빠진 점이 있으면 비운다. */
  profile: { distance: number; elevation: number }[];
  story?: string;
  spots: { atMeters: number; name: string; text?: string; photoUrl?: string }[];
};

/** 펼친 코스의 본문. 거리·고도는 가져올 때와 같은 파싱 결과를 쓴다. */
export async function loadIndoorCourseDetail(course: ServerIndoorCourse, services: FirebaseServices, language: string): Promise<IndoorCourseDetail> {
  const { intro, plan } = await readCourseContent(course, services);
  const track = plan.track!;
  const distances = cumulativeDistances(track.points);
  const profile = track.elevationProfile ?? (track.points.every(point => point.ele !== undefined)
    ? track.points.map((point, index) => ({ distance: distances[index]!, elevation: point.ele! })) : []);
  return {
    distanceKm: track.distanceKm,
    elevationGainM: plan.elevationGainM,
    profile,
    story: intro?.story && pick(intro.story, language),
    spots: (intro?.spots ?? []).map(spot => ({
      atMeters: spot.atMeters, name: pick(spot.name, language),
      text: spot.text && pick(spot.text, language), photoUrl: courseImageUrl(services, spot.photo),
    })),
  };
}

export async function loadIndoorCoursePlan(course: IndoorCourse, services: FirebaseServices): Promise<CoursePlan> {
  if (!('contentId' in course)) return loadBuiltinCoursePlan(course);
  const { plan } = await readCourseContent(course, services);
  const segments = plan.segments.map(segment => ({ ...segment, name: segment.name.replace(`${course.contentId} · `, `${course.name} · `) }));
  return { ...plan, segments, source: { kind: 'builtin', id: course.id, name: course.name } };
}

/** 점의 수·순서, 좌표(소수 6자리), 고도(1 m)가 같으면 같은 경로다. 파일 이름 같은 부가 정보는 보지 않는다. */
export function sameCourseRoute(a: CourseTrack | undefined, b: CourseTrack | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.points.length !== b.points.length || (a.segmentStarts?.length ?? 1) !== (b.segmentStarts?.length ?? 1)) return false;
  return a.points.every((point, index) => {
    const other = b.points[index]!;
    if (Math.abs(point.lat - other.lat) >= 1e-6 || Math.abs(point.lon - other.lon) >= 1e-6) return false;
    return point.ele === undefined || other.ele === undefined ? point.ele === other.ele : Math.abs(point.ele - other.ele) <= 1;
  });
}

/** 코스에서 온 값만 바꾼다. 직접 추가한 체크포인트와 모임 작성 내용은 그대로 둔다. */
export function applyCourseRoute(meeting: Meeting, from: Meeting): Meeting {
  const checkpoints = [
    ...(from.courseCheckpoints ?? []).filter(point => point.source !== 'manual'),
    ...(meeting.courseCheckpoints ?? []).filter(point => point.source === 'manual'),
  ].sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)).slice(0, 100);
  return {
    ...meeting,
    courseSource: from.courseSource,
    courseTrack: from.courseTrack,
    distanceKm: from.distanceKm,
    elevationGainM: from.elevationGainM,
    segments: from.segments,
    courseCheckpoints: checkpoints,
    courseStops: checkpoints.map(point => point.name),
    courseInfoVersion: 1,
  };
}

export type IndoorRouteChoice = { previous: Meeting; official: Meeting };
export type OfficialRouteCheck = { meeting: Meeting; choice?: IndoorRouteChoice; compareFailed?: boolean };

/**
 * 후속 모임·다시 열기에서 쓰는 판정. 쓸 수 있는 경로가 있으면 조용히 바꾸지 않고, 공식 경로와 다를 때
 * 고를 수 있게 함께 돌려준다. `previous` 는 원래 모임의 경로다(복구한 초안은 `meeting` 과 다를 수 있다).
 */
export async function checkOfficialRoute(
  meeting: Meeting, id: string | undefined, services: FirebaseServices, previous: Meeting = meeting,
): Promise<OfficialRouteCheck> {
  if (!id) return { meeting: clearCourse(meeting) };
  const usable = (value: Meeting) => value.courseSource?.kind === 'builtin' && value.courseSource.id === id &&
    !indoorCourseIssue({ ...value, venue: 'indoor' });
  const kept = usable(meeting) ? meeting : undefined;
  const course = officialIndoorCourse(await loadIndoorCatalog(services), id);
  if (course === 'unavailable') return { meeting: clearCourse(meeting) };
  if (course === 'unknown') return kept ? { meeting: kept, compareFailed: true } : { meeting: clearCourse(meeting) };
  let official: Meeting;
  try {
    official = applyCoursePlan(clearCourse(meeting), await loadIndoorCoursePlan(course, services));
  } catch (failure) {
    if (!kept) throw failure;
    logClientError('indoorCourseCatalog.compare', new Error('Indoor course route failed'),
      { code: firebaseDiagnosticCode(failure) }, services, services.auth?.currentUser);
    return { meeting: kept, compareFailed: true };
  }
  if (indoorCourseIssue(official)) return { meeting: kept ?? clearCourse(meeting) };
  if (!kept) return { meeting: official };
  const original = usable(previous) ? previous : kept;
  return sameCourseRoute(original.courseTrack, official.courseTrack)
    ? { meeting: kept }
    : { meeting: kept, choice: { previous: original, official } };
}
