import type { WorldErrorReporter } from "./worldReadiness";

const REPEAT_REPORT_INTERVAL_MS = 10 * 60_000;

/**
 * 재연결을 되풀이하는 월드 구독이 같은 실패(source·메시지·close 코드·단계)를 매번 보고해
 * logClientError 요청 제한(429)에 걸리던 문제(#1938) — 같은 실패는 10분에 한 번만 보고한다.
 */
export function throttleWorldReports(report: WorldErrorReporter, now: () => number = Date.now): WorldErrorReporter {
  const reportedAt = new Map<string, number>();
  return (source, error, context) => {
    const message = error instanceof Error ? error.message : String(error);
    const key = [source, message, context.code, context.phase].join("\u0000");
    const previous = reportedAt.get(key);
    if (previous !== undefined && now() - previous < REPEAT_REPORT_INTERVAL_MS) return;
    reportedAt.set(key, now());
    report(source, error, context);
  };
}
