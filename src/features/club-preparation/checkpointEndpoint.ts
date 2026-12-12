import type { CourseCheckpoint } from "./domain";

export type CheckpointEndpoint = "start" | "finish";

const START_VALUES = new Set(["start", "출발", "출발지", "출발점"]);
const FINISH_VALUES = new Set(["finish", "end", "goal", "도착", "도착지", "도착점"]);
const matches = (point: Pick<CourseCheckpoint, "name" | "type">, values: Set<string>) =>
  values.has(point.type?.trim().toLowerCase() ?? "") || values.has(point.name.trim().toLowerCase());

/**
 * 출발·도착 지점의 위치를 가려낸다. GPX 가져오기는 이름만 「출발」「도착」으로 넣고 유형을 비워 두며
 * (meetingCoursePlan), 주최자가 나중에 추가한 체크포인트는 배열 끝에 붙는다. 그래서 자리 대신
 * 「출발로 표시된 첫 지점」과 「도착으로 표시된 마지막 지점」을 쓴다(유형 코드나 이름).
 * 중간에 같은 이름이 또 있어도 하나씩만 출발·도착이다.
 */
export function checkpointEndpoints(points: readonly Pick<CourseCheckpoint, "name" | "type">[]): Map<number, CheckpointEndpoint> {
  const result = new Map<number, CheckpointEndpoint>();
  const start = points.findIndex(point => matches(point, START_VALUES));
  let finish = -1;
  for (let index = points.length - 1; index >= 0; index -= 1) if (matches(points[index]!, FINISH_VALUES)) { finish = index; break; }
  if (start >= 0) result.set(start, "start");
  if (finish >= 0 && finish !== start) result.set(finish, "finish");
  return result;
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
