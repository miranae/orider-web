import { BUNDLED_FUNCTIONS_BASES, getRuntimeConfig } from "./runtimeConfig";

const LAST = "orider:verification-report-at";
const CLICK = "orider:home-click-at";
const WINDOW_MS = 30 * 60_000;
let lastAttempt = 0;

function recent(now: number, timestamp: number, duration: number) {
  return timestamp > 0 && now >= timestamp && now - timestamp < duration;
}

// These signals are untrusted operational hints. Never use them for access decisions.
export function reportWebVerificationRefusal(error: unknown): void {
  try {
    const e = error as { code?: unknown; customData?: { httpStatus?: unknown } } | null;
    // A throttled SDK call did not perform a new exchange.
    if (e?.code !== "appCheck/initial-throttle" || e.customData?.httpStatus !== 403) return;
    if (location.origin !== "https://orider.co.kr" && location.origin !== "https://www.orider.co.kr") return;
    const cfg = getRuntimeConfig();
    const base = BUNDLED_FUNCTIONS_BASES.production;
    if (cfg.appEnvironment !== "production" || cfg.deploymentProfile !== "bundled-production" ||
        cfg.firebaseFunctionsBase !== base || cfg.useEmulators) return;
    const now = Date.now();
    if (recent(now, lastAttempt, WINDOW_MS)) return;
    const home = /^\/(?:ko|en)\/?$/.test(location.pathname);
    let clicked = false;
    try {
      if (recent(now, Number(sessionStorage.getItem(LAST)), WINDOW_MS)) return;
      clicked = home && recent(now, Number(sessionStorage.getItem(CLICK)), 60000);
      sessionStorage.removeItem(CLICK);
      sessionStorage.setItem(LAST, String(now));
    } catch {
      // Fall back to a per-document limit when storage is unavailable.
    }
    lastAttempt = now;
    const automated = navigator.webdriver || /HeadlessChrome/i.test(navigator.userAgent);
    const client = automated ? "automation" : clicked || navigator.userActivation?.hasBeenActive ? "interaction" : "unknown";
    const surface = home ? "home" : "other";
    // Cloud Run already logs HEAD requests. No credential, referrer, body or retry.
    // Browsers reject no-cors requests before dispatch unless redirect mode is follow.
    void fetch(`${base}/readyz?web_ac403=v1_${surface}_${client}`, {
      method: "HEAD", mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer",
      cache: "no-store", redirect: "follow", keepalive: true,
    }).catch(() => {});
  } catch {
    // A diagnostic must never replace the original Firebase rejection.
  }
}
