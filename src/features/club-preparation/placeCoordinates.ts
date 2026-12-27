import type { CoursePoint } from './domain';

const COORDINATES = /^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/;

/** 「37.51170, 126.99460」처럼 위도·경도만 적힌 장소. 이름이 없던 코스 출발점을 예전에는 이렇게 채웠다. */
export function placeCoordinates(place: string): CoursePoint | undefined {
  const match = COORDINATES.exec(place);
  if (!match) return undefined;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : undefined;
}
