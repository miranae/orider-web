import type { CourseCheckpoint } from "./domain";

export type CheckpointEndpoint = "start" | "finish";

const START_NAMES = new Set(["출발", "start", "출발지", "출발점"]);
const FINISH_NAMES = new Set(["도착", "finish", "end", "goal", "도착지", "도착점"]);

/**
 * 출발·도착 지점을 가려낸다. GPX 가져오기는 이름만 「출발」「도착」으로 넣고 유형을 비워 두므로
 * (meetingCoursePlan) 유형 코드가 없으면 맨 앞·맨 끝 지점의 이름으로 판정한다.
 * 중간 지점은 이름이 같아도 출발·도착으로 보지 않는다.
 */
export function checkpointEndpoint(point: Pick<CourseCheckpoint, "name" | "type">, index: number, count: number): CheckpointEndpoint | null {
  const type = point.type?.trim().toUpperCase();
  if (type === "START") return "start";
  if (type === "FINISH") return "finish";
  const name = point.name.trim().toLowerCase();
  if (index === 0 && START_NAMES.has(name)) return "start";
  if (index === count - 1 && FINISH_NAMES.has(name)) return "finish";
  return null;
}

/** 지도의 경로 끝점 점(출발 초록·도착 빨강)과 같은 색 계열을 쓴다. */
export const ENDPOINT_COLOR: Record<CheckpointEndpoint, { variable: string; fallback: string }> = {
  start: { variable: "--color-success", fallback: "oklch(0.58 0.15 144)" },
  finish: { variable: "--color-error", fallback: "oklch(0.58 0.17 20)" },
};

/** 캔버스(고도표)는 CSS 변수를 읽지 못하므로 그릴 때 실제 값으로 바꾼다. */
export function readEndpointColor(endpoint: CheckpointEndpoint): string {
  const { variable, fallback } = ENDPOINT_COLOR[endpoint];
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim() || fallback;
}
