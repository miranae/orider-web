export interface SpectatorCourse {
  courseId: string;
  name: string;
  points: {lat: number; lon: number}[];
  distanceM: number;
}
export interface SpectatorRider {
  uid: string;
  displayName: string;
  lat: number;
  lng: number;
  sampledAtMs: number;
  /** 코스 없는 야외 모임은 null(서버 spectatorLocation 과 같다). */
  courseId: string | null;
  progressM: number | null;
  speedMps: number | null;
  powerWatts: number | null;
  powerExpiresAtMs: number | null;
  gapToLeaderM: number | null;
  leaderGapExpiresAtMs: number | null;
  gapToSelectedM: number | null;
  selectedGapExpiresAtMs: number | null;
  status: "RIDING" | "STOPPED" | "LOST_SIGNAL" | "FINISHED" | "DNF";
}
export interface MeetingSpectatorSnapshot {
  eventId: string;
  groupId: string;
  title: string;
  status: "OPEN" | "LIVE" | "FINISHED" | "CANCELLED";
  serverNowMs: number;
  selectedUid: string | null;
  /** locationHidden: 공개 범위 때문에 이 관람자에게 그 주행자 위치를 보내지 않음(g1-web#4268). 구 서버는 보내지 않는다. */
  participants?: {uid: string; displayName: string; status: string; locationHidden?: true}[];
  course: SpectatorCourse | null;
  locations: SpectatorRider[];
}
