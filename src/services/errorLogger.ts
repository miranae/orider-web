import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { captureError } from "./sentry";
import { getRuntimeConfig } from "./runtimeConfig";
import { approvedCallableEndpoint, postApprovedCallable } from "../embedded/approvedCallableGateway";
import { WEB_MESSAGE_TYPES } from "../embedded/bridge";
import { httpsCallable, type HttpsCallable } from "firebase/functions";
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 오류 로깅 기본값. 임베드 데이터 요청 오류는 services를 주입할 수 있다.
import { ensureAppCheckReady, functions } from "./firebase";

/**
 * callable 은 호출 시점에 lazy 생성한다. 모듈 로드 시점에 만들면 main.tsx 의
 * initFirebase() 보다 먼저 평가돼 functions 가 undefined 인 채 캡쳐되고, 이후 호출이
 * 동기적으로 `Cannot read properties of undefined (reading '_url')` 를 던져
 * 에러 로깅이 매번 크래시 → Sentry 폭주(429)하던 회귀가 있었다. (errorLogger 는
 * App→hooks 경유로 init 전에 import 된다.) functions 는 ESM live-binding 이라
 * init 후 호출 시점엔 정상 인스턴스로 보인다.
 */
let _logClientErrorFn: HttpsCallable<unknown, unknown> | null = null;
const RECENT_ERROR_WINDOW_MS = 10_000;
const MAX_RECENT_ERROR_KEYS = 200;
const ERROR_BACKUP_TIMEOUT_MS = 10_000;
const EMBEDDED_ANONYMOUS_FAILURES = new Map([
  ["embedded.authChangeCacheReset", "embedded-cache-reset-failed"],
  ["embedded.bridgeSend", "embedded-bridge/send-failed"],
  ["embedded.accountIsolation.release", "embedded-account-isolation-release-failed"],
  ["embedded.activityRead", "embedded-callable-read-failed"],
]);

function anonymousEmbeddedContext(source: string, context?: Record<string, unknown>) {
  if (source === "embedded.bridgeSend") {
    return { type: WEB_MESSAGE_TYPES.find(type => type === context?.type) };
  }
  if (source === "embedded.activityRead") {
    const route = ["getActivityDiscovery", "getPublicAthleteTotals", "getActivityPhotoData", "getActivityPublicStreams", "getPublicSegmentMetadata"].find(route => route === context?.route);
    const phase = ["app-check", "id-token", "endpoint", "transport", "body", "http", "timeout", "contract"]
      .find(phase => phase === context?.phase);
    const rawStatus = context?.status;
    const status = typeof rawStatus === "number" && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
      ? rawStatus : undefined;
    return { route, phase, status };
  }
  return undefined;
}
type ErrorTimes = Map<string, number>;
const recentClientErrors: ErrorTimes = new Map();
let scopedClientErrors = new WeakMap<object, { guest: ErrorTimes; users: WeakMap<object, ErrorTimes> }>();

function recentErrorsFor(services: object | undefined, user: object | null | undefined): ErrorTimes {
  if (!services) return recentClientErrors;
  let scope = scopedClientErrors.get(services);
  if (!scope) {
    scope = { guest: new Map(), users: new WeakMap() };
    scopedClientErrors.set(services, scope);
  }
  if (!user) return scope.guest;
  let times = scope.users.get(user);
  if (!times) {
    times = new Map();
    scope.users.set(user, times);
  }
  return times;
}

function shouldSuppressClientError(times: ErrorTimes, source: string, message: string, scope: string, now = Date.now()): boolean {
  const key = `${source}\u0000${message}\u0000${scope}`;
  const previousAt = times.get(key);
  if (previousAt != null && now - previousAt < RECENT_ERROR_WINDOW_MS) return true;

  times.set(key, now);
  if (times.size > MAX_RECENT_ERROR_KEYS) {
    for (const [candidate, seenAt] of times) {
      if (now - seenAt >= RECENT_ERROR_WINDOW_MS || times.size > MAX_RECENT_ERROR_KEYS) {
        times.delete(candidate);
      }
    }
  }
  return false;
}

/** 테스트 간 모듈 전역 중복 방지 상태를 격리한다. */
export function __resetClientErrorDedupeForTests(): void {
  recentClientErrors.clear();
  scopedClientErrors = new WeakMap();
}

function getLogClientErrorFn(): HttpsCallable<unknown, unknown> | null {
  if (!_logClientErrorFn && functions) {
    _logClientErrorFn = httpsCallable(functions, "logClientError");
  }
  return _logClientErrorFn;
}

/**
 * 클라이언트 에러를 Sentry + 서버(error_logs)에 이중 기록.
 * **절대 throw 하지 않는다** — 로깅 실패가 앱을 깨뜨리거나 에러를 재귀 유발하지 않도록
 * 동기 throw 까지 try/catch 로 삼킨다.
 */
export function logClientError(
  source: string,
  error: unknown,
  context?: Record<string, unknown>,
  services?: Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady" | "isSessionApproved">
    & Partial<Pick<FirebaseServices, "getAppCheckToken">>,
  requestViewer?: FirebaseServices["auth"]["currentUser"],
  dedupeScope = "",
  isRequestCurrent?: () => boolean,
) {
  // These lifecycle diagnostics contain no account data. App Check allows recording
  // failures before host approval or during revocation without borrowing a user's token.
  const anonymousMessage = services?.isSessionApproved ? EMBEDDED_ANONYMOUS_FAILURES.get(source) : undefined;
  const anonymousDiagnostic = anonymousMessage !== undefined;
  const diagnosticError = anonymousMessage === undefined ? error : new Error(anonymousMessage);
  const diagnosticContext = anonymousDiagnostic ? anonymousEmbeddedContext(source, context) : context;
  const message = diagnosticError instanceof Error ? diagnosticError.message : String(diagnosticError);
  const user = anonymousDiagnostic ? null : requestViewer === undefined ? services?.auth?.currentUser : requestViewer;
  const signedInAt = user?.metadata?.lastSignInTime ?? "";
  const requestIsCurrent = () => anonymousDiagnostic || ((!services || (
    services.auth?.currentUser === user && (user?.metadata?.lastSignInTime ?? "") === signedInAt
    && services.isSessionApproved?.(user ?? null) !== false
  )) && isRequestCurrent?.() !== false);
  const requestState = requestIsCurrent() ? "current" : "expired";
  const sourceId = typeof context?.sourceId === "string" ? context.sourceId : "";
  if (shouldSuppressClientError(recentErrorsFor(services, user), source, message, `${signedInAt}:${requestState}:${dedupeScope}:${sourceId}`)) return;

  // Sentry 에 전송 (lazy-loaded, init 전이면 큐에 저장 → load 시 flush)
  captureError(
    diagnosticError instanceof Error ? diagnosticError : new Error(message),
    { tags: { source }, extra: diagnosticContext }
  );

  const config = getRuntimeConfig();
  if (config.appEnvironment === "stage") return;

  // error_logs에도 기록 (백업). functions 미초기화 시 skip, 동기/비동기 실패 모두 흡수.
  const stack = !anonymousDiagnostic && diagnosticError instanceof Error ? diagnosticError.stack : undefined;

  if (services ? !services.auth || !services.functions : !functions) return;
  // Report late failures to Sentry, but never send them through a different account's callable.
  if (!requestIsCurrent()) return;
  const payload = { source, message, stack, context: diagnosticContext };
  void (async () => {
    let backupPhase: "endpoint" | "app-check" | "id-token" | "transport" | "http" | "body" | "timeout" = "endpoint";
    let backupStatus: number | undefined;
    try {
      if (services?.isSessionApproved) {
        // The SDK callable resolves live Auth. Use only the approved viewer's captured credentials.
        const endpoint = approvedCallableEndpoint(config, services.functions, config.firebaseFunctionsRegion || "us-central1", "logClientError");
        if (!endpoint) throw new Error("embedded-error-backup-endpoint-unavailable");
        backupPhase = "app-check";
        const appCheck = await services.getAppCheckToken?.();
        if (!requestIsCurrent()) return;
        if (!appCheck && config.useEmulators !== true) throw new Error("embedded-error-backup-app-check-unavailable");
        backupPhase = "id-token";
        const authToken = await user?.getIdToken();
        if (!requestIsCurrent()) return;
        if (user && !authToken) throw new Error("embedded-error-backup-id-token-unavailable");
        const controller = new AbortController();
        const timeout = setTimeout(() => {
          backupPhase = "timeout";
          controller.abort();
        }, ERROR_BACKUP_TIMEOUT_MS);
        try {
          backupPhase = "transport";
          const response = await postApprovedCallable(endpoint, payload, appCheck ?? null, authToken, controller.signal);
          backupStatus = response.status;
          if (!response.ok) {
            backupPhase = "http";
            throw new Error("embedded-error-backup-rejected");
          }
          backupPhase = "body";
          const body = await response.json() as { result?: { success?: boolean }; data?: { success?: boolean }; error?: unknown } | null;
          if (body?.error || (body?.result ?? body?.data)?.success !== true) throw new Error("embedded-error-backup-invalid-response");
        } finally {
          clearTimeout(timeout);
        }
        return;
      }
      await (services?.ensureAppCheckReady ?? ensureAppCheckReady)();
      if (!requestIsCurrent()) return;
      const fn = services ? httpsCallable(services.functions, "logClientError") : getLogClientErrorFn();
      if (!fn) return; // initFirebase 전 — 서버 로깅 skip (Sentry 큐로 충분)
      await fn(payload);
    } catch {
      const backupFailure = services?.isSessionApproved ? { source, phase: backupPhase, status: backupStatus } : undefined;
      if (backupFailure) {
        captureError(new Error("embedded-error-backup-failed"), { tags: { source: "errorLogger.embeddedBackup" }, extra: backupFailure });
      }
      console.warn("[errorLogger] 서버 에러 로깅 실패:", backupFailure ?? message);
    }
  })();
}

/**
 * 진단 로그 — 정상 흐름의 파생값·IO 결과를 남긴다 (에러 아님).
 *
 * `logClientError` 는 Sentry·error_logs 로 가는 **에러 전용**이라 정상 흐름 진단에 쓰면
 * 에러로 오인된다. 진단은 이 함수로 분리한다. 호출부가 브라우저 디버그 로그를 직접 남기지 않는 이유:
 * 품질 예산(`scripts/check-quality-budget.mjs`)이 `console.*` 총량을 제한하므로 한 곳에 모은다.
 */
export function debugLog(scope: string, payload: Record<string, unknown>): void {
  if (typeof console === "undefined") return;
  console.debug(`[${scope}]`, payload);
}
