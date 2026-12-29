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
  /** 월드 마커의 진행 방향(도). 없을 수 있다. */
  heading?: number | null;
  /** 코스 없는 야외 모임은 null(서버 spectatorLocation 과 같다). */
  courseId: string | null;
  progressM: number | null;
  /** 서버가 정한 순위(공동 순위 1·1·3). 화면에서 계산하지 않으며 구 서버는 보내지 않는다. */
  rank?: number | null;
  speedMps: number | null;
  powerWatts: number | null;
  powerExpiresAtMs: number | null;
  gapToLeaderM: number | null;
  leaderGapExpiresAtMs: number | null;
  gapToSelectedM: number | null;
  selectedGapExpiresAtMs: number | null;
  status: "RIDING" | "STOPPED" | "LOST_SIGNAL" | "FINISHED" | "DNF" | "UNKNOWN";
}
export interface MeetingSpectatorSnapshot {
  eventId: string;
  groupId: string;
  title: string;
  venue?: "indoor" | "outdoor";
  status: "OPEN" | "LIVE" | "FINISHED" | "CANCELLED";
  serverNowMs: number;
  selectedUid: string | null;
  /** 지정 회차에서 비참가 가이드에게만 서버가 붙인다(g1-web#4685). 명단은 동의자만 담긴다. */
  guideView?: boolean;
  /** `signalDelayed` 는 가이드 보기에서 월드 명단이 수신 끊김으로 알린 동의자다. 화면이 파생하며 서버 응답에는 없다. */
  participants?: {uid: string; displayName: string; status: string; signalDelayed?: boolean}[];
  course: SpectatorCourse | null;
  locations: SpectatorRider[];
}
