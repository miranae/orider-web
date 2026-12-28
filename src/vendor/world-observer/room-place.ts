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
 * 코스 위치는 방 코스 길이(`lengthM`)에 대한 비율로 호스트 코스 위에, 위경도는 그 좌표에 놓는다. 순위는 보지 않는다.
 * 위치를 모르거나 코스 위치인데 코스를 모르면 null.
 */
export function placeRoomRow({person: {place}}: RoomRow, lengthM: number, line: CourseLine | null, courseDistanceM: number): PlacedRow | null {
  if (!place) return null;
  // 방위 0 은 값이 없는 것과 가릴 수 없어 없음으로 둔다.
  if (place.kind === "outdoor") return {lat: place.lat, lng: place.lon, courseM: null, headingDeg: place.headingDeg || null};
  if (!line || lengthM <= 0 || courseDistanceM <= 0) return null;
  const courseM = place.positionM / lengthM * courseDistanceM;
  return {...line.pointAt(courseM), courseM, headingDeg: null};
}
