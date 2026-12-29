/** 옵저버 모듈의 공개 타입. 화면은 three 를 모르고, 3D 장면은 관전 명단·순위를 모른다. */
import type { ObserverLostReason } from "./errors";

/** 드론: 옆 위에서 둘러보기, 추격: 등 뒤에서 따라가기, 1인칭: 라이더 눈높이. */
export type ObserverViewMode = "drone" | "chase" | "firstPerson";

/** `UNKNOWN`: 상태를 모른다. 위치는 그리되 주행 중으로 보지 않는다. */
export type ObserverStatus = "RIDING" | "STOPPED" | "LOST_SIGNAL" | "FINISHED" | "DNF" | "UNKNOWN";

/** 호스트가 넘기는 주행자 한 명의 최신 상태. 월드 프레임이면 `createWorldEventFeed` 가 만든다. */
export interface ObserverRider {
  /** 계정 id. 공개 관전 마커처럼 계정이 없으면 마커 id 다. */
  uid: string;
  name?: string;
  sampledAtMs: number;
  lat: number;
  lng: number;
  /** 서버가 계산한 코스 위 거리(m). 없으면 null. */
  courseM: number | null;
  speedMps: number | null;
  /** 진행 방향(도, 북=0 시계 방향). 없으면 null. */
  headingDeg?: number | null;
  /** 서버가 정한 순위. 모듈은 계산하지 않는다. */
  rank: number | null;
  /** 서버가 정한 선두와의 격차(m). */
  gapToLeaderM: number | null;
  status: ObserverStatus;
}

export interface ObserverCourse {
  points: readonly { lat: number; lon: number }[];
  distanceM: number;
  /** 순환 코스. 알면 넣는다. 없으면 처음과 끝이 몇 m 안이고 왕복이 아닐 때만 순환으로 본다. */
  loop?: boolean;
  /** 결승이 코스 위 이 거리에 있고 한 번만 지날 때만 넣는다. 순환 코스의 결승 장면은 이 값이 있어야 나온다. */
  finishM?: number;
}

/** 한 화면 프레임에 그릴 주행자. 재생기가 표본 사이를 이어서 만든다. */
export interface ObserverPose {
  uid: string;
  /** 코스 위 거리(m). 장면이 배경 도로 길이에 맞춘다. 그리기 전용이다. */
  courseM: number;
  /** 진행 방향 오른쪽이 +. 표시용 자리이며 측정값이 아니다. */
  lateralM: number;
  speedMps: number;
  /** false 면 페달을 멈추고 흐리게 그린다(정차·신호 끊김·완주). */
  riding: boolean;
  /** 서버 값이 아닌 표시용 유니폼 색. sRGB 0~1. */
  jersey: readonly [number, number, number];
  /** 코스를 거꾸로 달린다. 장면이 라이더와 따라가는 카메라를 돌린다. */
  reverse?: boolean;
}

/**
 * 이름표 자리. 장면 왼쪽 위가 (0, 0)인 CSS 픽셀. 화면 밖이면 목록에 없다.
 * 언덕·건물 뒤의 주행자도 중계 화면처럼 이름표를 낸다.
 */
export interface ObserverLabel { uid: string; x: number; y: number; distanceM: number }

export interface ObserverRoad {
  lengthM: number;
  loop: boolean;
  /** 같은 간격 표본. 고도 막대와 미니맵이 쓴다. */
  samples: readonly { eastM: number; northM: number; upM: number }[];
}

export interface ObserverAssets {
  /** 배경 파일(.bbw) 원본 */
  backdrop: ArrayBuffer;
  rider: ArrayBuffer;
  bike: ArrayBuffer;
}

export interface ObserverSceneOptions {
  assets: ObserverAssets;
  /** 코스 길이(m). 배경 도로 길이와 2% 넘게 다르면 거절한다. */
  courseDistanceM: number;
  canvasLabel: string;
  /** 매 프레임 장면이 부른다. */
  sample: (nowMs: number) => readonly ObserverPose[];
  onLabels: (labels: readonly ObserverLabel[]) => void;
  /** 이름표나 라이더를 누르거나 짧게 톡 쳤을 때 */
  onPick: (uid: string) => void;
  /** 사용자가 끌거나 확대해 시점을 바꿨을 때. 자동 중계를 끄는 데 쓴다. */
  onUserCamera: () => void;
  /** 더 그릴 수 없을 때. 화면은 지도로 돌아간다. */
  onLost: (reason: ObserverLostReason) => void;
  /** 전체 화면처럼 페이지 스크롤이 없을 때 true. 휠과 세로 끌기를 장면이 받는다. */
  captureWheel?: boolean;
  /** 여는 중이면 그만두고, 연 뒤면 닫는다. */
  signal?: AbortSignal;
}

export interface ObserverScene {
  road: ObserverRoad;
  /** 대상이 바뀌면 카메라가 끊기지 않고 옮겨 간다. 멀면(300m 넘게) 바로 바꾼다. */
  setTarget(uid: string | null): void;
  setView(mode: ObserverViewMode): void;
  setCaptureWheel(capture: boolean): void;
  resetCamera(): void;
  dispose(): void;
}

/** `scene/index.ts` 가 내보내는 유일한 함수. `loadObserverScene` 으로만 부른다. */
export type MountObserverScene = (host: HTMLElement, options: ObserverSceneOptions) => Promise<ObserverScene>;
