/** 방 프레임의 행을 지도 좌표에 놓는다. 그리기 전용이다. */
import type { courseLine } from "./playback";
import type { RoomRow } from "./room-frame";

export type CourseLine = Pick<ReturnType<typeof courseLine>, "pointAt">;
export interface PlacedRow {
  lat: number;
  lng: number;
  /** 코스 위 거리(m). 코스 위치를 모르면 null. */
  courseM: number | null;
  headingDeg: number | null;
}

/**
 * 실내 블록의 행과 실외 블록의 순위 있는 행은 방 코스 길이(`lengthM`)에 대한 `positionM` 비율로 호스트 코스 위에 놓는다.
 * 그 밖의 실외 행(GPS 만 있으면 `positionM` 이 0)은 좌표를 쓴다. 코스를 모르면 좌표가 있을 때 좌표를 쓴다.
 * 위치가 유효하지 않거나 좌표를 만들 수 없으면 null.
 */
export function placeRoomRow({person}: RoomRow, lengthM: number, outdoor: boolean, line: CourseLine | null,
  courseDistanceM: number): PlacedRow | null {
  if (!person.valid) return null;
  // 방위 0 은 값이 없는 것과 가릴 수 없어 없음으로 둔다.
  const headingDeg = person.headingDeg || null;
  if (line && lengthM > 0 && courseDistanceM > 0 && (!outdoor || person.rank > 0)) {
    const courseM = person.positionM / lengthM * courseDistanceM;
    return {...line.pointAt(courseM), courseM, headingDeg};
  }
  if (person.lat === 0 && person.lon === 0 || Math.abs(person.lat) > 90 || Math.abs(person.lon) > 180) return null;
  return {lat: person.lat, lng: person.lon, courseM: null, headingDeg};
}
