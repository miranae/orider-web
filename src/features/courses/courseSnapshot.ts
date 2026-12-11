import { decodeTrack } from "../../utils/polyline";
import { courseSportsFromData, type CourseSport } from "./courseSports";

export type LatLngTuple = [number, number];

export interface ClimbInfo {
  gain: number;
  dist: number;
  cat: number;
}

export interface CourseData {
  id: string;
  name: string;
  polyline: string;
  distance: number;
  elevationGain: number;
  climbs: ClimbInfo[];
  regions: string[];
  tags: string[];
  autoTags: string[];
  segmentNames: string[];
  distanceBand: string | null;
  elevationBand: string | null;
  difficultyBand: string | null;
  bikeLaneRatioStatus: string | null;
  likeCount: number;
  createdAt: number;
  surface: string | null;
  /** 종목 태그(#2230). `null` = 러닝·자전거 둘 다. */
  sports: CourseSport[] | null;
  difficulty: number | null;
  /** 서버가 거리·획득고도로 계산한 난도 1~5(g1-web#4516). 체감난도 거르기는 `difficulty` 가 없을 때 이 값으로 비교한다. */
  computedDifficulty?: number | null;
  startLat: number;
  startLon: number;
  visibility: "public" | "private" | null;
  curated: boolean;
  creatorId: string | null;
}

export type CourseDocChange = {
  type: "added" | "modified" | "removed";
  id: string;
  data: Record<string, unknown>;
};

export type CourseSnapshotDoc = {
  id: string;
  data: Record<string, unknown>;
};

export function sampleCoursePoints(points: LatLngTuple[], maxPoints: number): LatLngTuple[] {
  if (points.length <= maxPoints) return points;
  const result: LatLngTuple[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    result.push(points[Math.round(i * step)]!);
  }
  return result;
}

function arrayOrEmpty<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

export function courseFromSnapshotData(id: string, data: Record<string, unknown>): CourseData {
  return {
    id,
    name: typeof data.name === "string" ? data.name : "",
    polyline: typeof data.polyline === "string" ? data.polyline : "",
    distance: numberOrZero(data.distance),
    elevationGain: numberOrZero(data.elevationGain),
    climbs: arrayOrEmpty<ClimbInfo>(data.climbs),
    regions: arrayOrEmpty<string>(data.regions),
    tags: arrayOrEmpty<string>(data.tags).filter((value) => typeof value === "string"),
    autoTags: arrayOrEmpty<string>(data.autoTags).filter((value) => typeof value === "string"),
    segmentNames: arrayOrEmpty<string>(data.segmentNames).filter((value) => typeof value === "string"),
    distanceBand: typeof data.distanceBand === "string" ? data.distanceBand : null,
    elevationBand: typeof data.elevationBand === "string" ? data.elevationBand : null,
    difficultyBand: typeof data.difficultyBand === "string" ? data.difficultyBand : null,
    bikeLaneRatioStatus: typeof data.bikeLaneRatioStatus === "string" ? data.bikeLaneRatioStatus : null,
    likeCount: numberOrZero(data.likeCount),
    createdAt: numberOrZero(data.createdAt),
    surface: typeof data.surface === "string" ? data.surface : null,
    sports: courseSportsFromData(data.sports),
    difficulty: typeof data.difficulty === "number" ? data.difficulty : null,
    computedDifficulty: Number.isInteger(data.computedDifficulty) && (data.computedDifficulty as number) >= 1 && (data.computedDifficulty as number) <= 5
      ? data.computedDifficulty as number : null,
    startLat: numberOrZero(data.startLat),
    startLon: numberOrZero(data.startLon),
    visibility: data.visibility === "public" || data.visibility === "private" ? data.visibility : null,
    curated: data.curated === true,
    creatorId: typeof data.creatorId === "string" ? data.creatorId : null,
  };
}

export function applyCourseDocChanges(
  prevCourses: CourseData[],
  changes: CourseDocChange[],
  polylineCache: Map<string, LatLngTuple[]>,
  polylineValueCache: Map<string, string> = new Map(),
): CourseData[] {
  const map = new Map(prevCourses.map((course) => [course.id, course]));

  for (const change of changes) {
    if (change.type === "removed") {
      map.delete(change.id);
      polylineCache.delete(change.id);
      polylineValueCache.delete(change.id);
      continue;
    }

    const course = courseFromSnapshotData(change.id, change.data);
    map.set(change.id, course);
    if (course.polyline) {
      if (polylineValueCache.get(change.id) !== course.polyline) {
        const decoded = decodeTrack(course.polyline) as LatLngTuple[];
        polylineCache.set(change.id, sampleCoursePoints(decoded, 200));
        polylineValueCache.set(change.id, course.polyline);
      }
    } else {
      polylineCache.delete(change.id);
      polylineValueCache.delete(change.id);
    }
  }

  return Array.from(map.values());
}

export function replaceCourseSnapshotDocs(
  docs: CourseSnapshotDoc[],
  polylineCache: Map<string, LatLngTuple[]>,
  polylineValueCache: Map<string, string> = new Map(),
): CourseData[] {
  const nextCache = new Map<string, LatLngTuple[]>();
  const nextValueCache = new Map<string, string>();
  const courses = docs.map((item) => {
    const course = courseFromSnapshotData(item.id, item.data);
    if (course.polyline) {
      const cached = polylineCache.get(course.id);
      if (cached && polylineValueCache.get(course.id) === course.polyline) {
        nextCache.set(course.id, cached);
      } else {
        const decoded = decodeTrack(course.polyline) as LatLngTuple[];
        nextCache.set(course.id, sampleCoursePoints(decoded, 200));
      }
      nextValueCache.set(course.id, course.polyline);
    }
    return course;
  });

  polylineCache.clear();
  for (const [courseId, points] of nextCache) {
    polylineCache.set(courseId, points);
  }
  polylineValueCache.clear();
  for (const [courseId, polyline] of nextValueCache) {
    polylineValueCache.set(courseId, polyline);
  }

  return courses;
}
