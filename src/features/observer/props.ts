/** 옵저버 모듈이 받는 값. 모임·행사·Firebase 를 모른다. */
import type { ObserverCourse as ModuleCourse, ObserverPackEnv, ObserverViewMode } from "../../vendor/world-observer";

/** 화면이 쓰는 코스. 모듈 코스에 식별자와 이름을 더한다. */
export type ObserverCourse = ModuleCourse & {courseId: string; name: string};
/** 위치가 어디서 왔는지. 월드 프레임이 실제로 화면을 덮고 있을 때만 "world". */
export type PositionSource = "world" | "fallback";
/** 3D 팩 연결. 계정 구분값과 배경 이름은 화면이 안다. */
export interface ObserverPackHost {
  env: ObserverPackEnv;
  userKey: string;
  backdropAssetId(): Promise<string | null>;
}

export interface ObserverRider {
  /** 화면 안 식별자. 공개 화면은 uid 대신 배번을 문자열로 넘긴다. */
  uid: string;
  name: string;
  /** 서버 순위만. 숨겨야 하면 null. */
  rank: number | null;
  /** WAITING, LOCATION_PENDING, RIDING, STOPPED, LOST_SIGNAL, FINISHED, DNF 등 */
  status: string;
  /** 마지막으로 받은 자리. 없으면 아직 위치가 없다. */
  position: {lat: number; lng: number} | null;
  speedMps: number | null;
  gapToLeaderM: number | null;
  powerWatts: number | null;
  /** bpm. 서버가 보낸 화면만 넘긴다. */
  heartRate?: number | null;
  /** 마지막 위치 표본의 시각. 그려진 표본을 진단하는 화면만 넘긴다. */
  sampledAtMs?: number;
}

export interface ObserverPreferences {
  selectedUid: string | null;
  mapMode: "course" | "rider";
  view?: ObserverViewMode;
  auto?: boolean;
  stage?: "3d" | "map";
}

export interface ObserverText {
  stage: string; rankBoard: string; leader: string; prev: string; next: string; views: string;
  viewName: Record<ObserverViewMode, string>;
  auto: string; toMap: string; to3d: string; fullscreen: string; exitFullscreen: string; minimap: string; elevation: string;
  notice: (kind: "lead" | "pass" | "finish", name: string, other: string) => string;
  beforeStart: string; loading3d: (percent: number) => string; loadingLabel: string; failed3d: string; noRiders: string;
  lost: string; noSelection: string; canvas: string; creditOsm: string; status: (code: string) => string;
  speed: string; gap: string; power: string; heartRate: string; showCourse: string; mapTitle: string;
}
