/** 다시 읽기로 회복되지 않는 실패 — 권한·로그인·대상 모임을 실제로 잃었다. */
export function isMeetingAccessDenied(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  const reason = (error as { details?: { reason?: unknown } } | null)?.details?.reason;
  return /(?:permission-denied|unauthenticated|not-found)/.test(code) ||
    (code === "functions/failed-precondition" && reason === "account-deleting");
}
