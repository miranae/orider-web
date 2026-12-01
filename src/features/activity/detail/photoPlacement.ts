import { isRoutePosition, type RoutePosition } from "../../../utils/routeGeometry";
import { detectTimestampUnit, normalizeEpochMilliseconds } from "../../../utils/timestampUnit";
import { extractGpsFromFile, extractTakenAtTextFromFile } from "./photoGps";

/** 주행 시작 전·종료 후 이 시간까지는 주행 중 사진으로 본다(앱 shared `ActivityPhotoPlacement` 와 같은 값). */
export const RIDE_WINDOW_TOLERANCE_MS = 120_000;

/**
 * 저장된 사진 위치를 `[위도, 경도]` 로 맞춘다. 옛 문서는 배열, 업로드 콜러블이 쓴 문서는 `{ lat, lon }` 이다.
 * 맵을 그대로 넘기면 지도가 좌표로 받지 않아 사진 표식이 그려지지 않는다.
 */
export function normalizePhotoLocation(raw: unknown): RoutePosition | null {
  if (isRoutePosition(raw)) return (raw[0] === 0 && raw[1] === 0) ? null : [raw[0], raw[1]];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const { lat, lon } = raw as { lat?: unknown; lon?: unknown };
    const position = [lat, lon];
    if (isRoutePosition(position) && !(position[0] === 0 && position[1] === 0)) return [position[0], position[1]];
  }
  return null;
}

export interface PhotoTrackPoint { timeMs: number; position: RoutePosition }

/** 기록 스트림(상대 초 또는 절대시각과 좌표)을 사진 자리 계산용 경로로 만든다. 좌표가 빈 표본은 건너뛴다. */
export function photoTrackFromStreams(activityStartMs: number | undefined, time: unknown, latlng: unknown): PhotoTrackPoint[] {
  if (!Array.isArray(time) || !Array.isArray(latlng)) return [];
  const track: PhotoTrackPoint[] = [];
  for (let index = 0; index < Math.min(time.length, latlng.length); index += 1) {
    const sampleTime = time[index], position = latlng[index];
    if (typeof sampleTime !== "number" || !Number.isFinite(sampleTime) || sampleTime < 0 || !isRoutePosition(position)) continue;
    if (position[0] === 0 && position[1] === 0) continue;
    const timeMs = detectTimestampUnit(sampleTime) === "relative_sec"
      ? (activityStartMs ?? NaN) + sampleTime * 1000 : normalizeEpochMilliseconds(sampleTime);
    if (typeof timeMs !== "number" || !Number.isFinite(timeMs)) continue;
    track.push({ timeMs, position: [position[0], position[1]] });
  }
  return track;
}

/**
 * 사진을 찍은 시각에 가장 가까운 경로 점. 주행 시간대 밖이면 null — 주행과 무관한 사진을 경로 위에 지어내 놓지 않는다.
 * 사진에 좌표가 없을 때만 쓴다(좌표가 있으면 그 좌표가 먼저다).
 */
export function locatePhotoByTime(takenAtMs: number | null | undefined, track: PhotoTrackPoint[]): RoutePosition | null {
  if (typeof takenAtMs !== "number" || !Number.isFinite(takenAtMs) || track.length === 0) return null;
  let first = Infinity, last = -Infinity, nearest: PhotoTrackPoint | null = null, nearestGap = Infinity;
  for (const point of track) {
    if (point.timeMs < first) first = point.timeMs;
    if (point.timeMs > last) last = point.timeMs;
    const gap = Math.abs(point.timeMs - takenAtMs);
    if (gap < nearestGap) { nearestGap = gap; nearest = point; }
  }
  if (takenAtMs < first - RIDE_WINDOW_TOLERANCE_MS || takenAtMs > last + RIDE_WINDOW_TOLERANCE_MS) return null;
  return nearest ? nearest.position : null;
}

/**
 * EXIF 촬영 시각(`yyyy:MM:dd HH:mm:ss`)을 epoch ms 로. 사진에 시간대(`+09:00` 꼴)가 적혀 있으면 그것을,
 * 없으면 기기 시간대(`deviceOffsetMinutes` — UTC 보다 앞서면 양수)를 쓴다. 형식이 다르면 null.
 */
export function exifTakenAtMs(dateTimeOriginal: string | null | undefined, offsetTime: string | null | undefined, deviceOffsetMinutes: number): number | null {
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(dateTimeOriginal?.trim() ?? "");
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number, number];
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null;
  const offset = /^([+-])(\d{2}):(\d{2})$/.exec(offsetTime?.trim() ?? "");
  const offsetMinutes = offset && Number(offset[2]) <= 14 && Number(offset[3]) <= 59
    ? (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === "-" ? -1 : 1)
    : deviceOffsetMinutes;
  return Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
}

/**
 * 올릴 사진의 자리. 사진에 좌표가 있으면 그것을, 없으면 찍은 시각에 라이더가 있던 경로 위 지점을 쓴다.
 * 둘 다 없으면(주행 시간대 밖·기록 좌표 없음·기록을 아직 못 읽음) null — 자리를 지어내지 않는다.
 * 캔버스로 줄이기 전에 불러야 한다(줄이면 EXIF 가 사라진다).
 */
export async function resolveUploadPhotoLocation(
  file: File, activityStartTime: unknown, streams: { time?: unknown; latlng?: unknown } | null | undefined,
): Promise<RoutePosition | null> {
  const gps = await extractGpsFromFile(file);
  if (gps) return gps;
  const taken = await extractTakenAtTextFromFile(file);
  if (!taken) return null;
  return locatePhotoByTime(
    exifTakenAtMs(taken.dateTimeOriginal, taken.offsetTime, -new Date().getTimezoneOffset()),
    photoTrackFromStreams(normalizeEpochMilliseconds(activityStartTime), streams?.time, streams?.latlng),
  );
}
