import { createContext, useContext, useEffect, useRef } from "react";
import { debugLog } from "../services/errorLogger";
import { isPermissionDeniedError } from "../utils/firebaseErrors";
import type { EmbeddedBridge } from "./bridge";

export const EMBEDDED_CONTENT_DEADLINE_MS = 9_000;
export const ACTIVITY_ANALYSIS_CONTENT_DEADLINE_MS = 30_000;

const measuredSurfaces: Readonly<Record<string, string>> = {
  clubs: "club",
  "club-detail": "club",
  explore: "explore",
  "course-detail": "explore",
  "segment-detail": "explore",
  "event-detail": "explore",
  "activity-analysis": "activity_analysis",
};

export type SurfaceFailureReason = "network" | "timeout" | "denied" | "not_found" | "unknown";

export function surfaceFailureReason(error: unknown): SurfaceFailureReason {
  const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code.split("/").pop() : undefined;
  if (isPermissionDeniedError(error) || code === "unauthenticated") return "denied";
  if (code === "not-found") return "not_found";
  if (code === "deadline-exceeded" || error instanceof DOMException && error.name === "TimeoutError") return "timeout";
  if (navigator.onLine === false || code === "unavailable" || code === "network-request-failed" || error instanceof TypeError && /failed to fetch|load failed|networkerror|network request failed/i.test(error.message)) return "network";
  return "unknown";
}

type Send = (type: Parameters<EmbeddedBridge["send"]>[0], payload: unknown, requestId?: string) => void;
let nextEntry = 0;

export function createSurfaceLoading(kind: string, send: Send, showFailure: (reason: SurfaceFailureReason | null) => void, trackContent = true) {
  const surface = measuredSurfaces[kind];
  const contentDeadlineMs = kind === "activity-analysis"
    ? ACTIVITY_ANALYSIS_CONTENT_DEADLINE_MS
    : EMBEDDED_CONTENT_DEADLINE_MS;
  let flow: {
    id: number; requestId: string; started: number; ready: boolean;
    content: boolean; initialContent: boolean; failed: boolean; retained: boolean;
  } | null = null;
  let visible = true;
  let timer: number | undefined;
  let frame: number | undefined;
  let deadlineExpired = false;
  const log = (phase: string, source?: string, reason?: SurfaceFailureReason) => {
    if (!flow) return;
    debugLog("embedded_surface_loading", {
      surface, kind, entry: flow.id, entryType: flow.retained ? "retained" : "new",
      phase, source, reason, atMs: Date.now(),
    });
  };
  const cancelWork = () => {
    window.clearTimeout(timer);
    window.cancelAnimationFrame(frame ?? 0);
  };
  const error = (code: string, reason: SurfaceFailureReason, requestId?: string) => {
    if (!flow || flow.failed) return;
    flow.failed = true;
    cancelWork();
    log("surface.error", undefined, reason);
    send("surface.error", { code, ...(reason === "unknown" ? {} : { reason }) }, requestId);
    showFailure(reason);
  };
  const arm = () => {
    window.clearTimeout(timer);
    if (!visible || !flow || flow.ready && (!trackContent || flow.content) || flow.failed) return;
    timer = window.setTimeout(() => {
      deadlineExpired = true;
      const reason = navigator.onLine === false ? "network" : "timeout";
      error("surface_load_failed", reason);
    }, Math.max(0, contentDeadlineMs - (performance.now() - flow.started)));
  };
  const firstContent = (cached: boolean) => {
    if (!trackContent || !flow || !visible || flow.content) return;
    showFailure(null);
    window.cancelAnimationFrame(frame ?? 0);
    // Content has committed. Report when the visible webview is about to paint it.
    frame = window.requestAnimationFrame(() => {
      if (!flow || !visible || flow.content) return;
      flow.content = true;
      flow.initialContent = true;
      flow.failed = false;
      deadlineExpired = false;
      if (flow.ready) window.clearTimeout(timer);
      log("first_content");
      send("telemetry.event", {
        name: "embedded_surface_loading", surface, milestone: "first_content",
        elapsedMs: Math.max(0, Math.min(120_000, Math.round(performance.now() - flow.started))),
        loadState: flow.retained || cached ? "warm" : "cold",
      }, flow.requestId);
    });
  };
  return {
    enabled: surface !== undefined,
    trackContent(next: boolean) {
      if (trackContent === next) return;
      trackContent = next;
      cancelWork();
      if (flow && next) flow.started = performance.now();
      arm();
    },
    hasInitialContent: () => flow?.initialContent === true,
    keepInlineError: () => window.clearTimeout(timer),
    start(requestId?: string) {
      if (!surface) return;
      cancelWork();
      const id = ++nextEntry;
      deadlineExpired = false;
      flow = { id, requestId: requestId || `web-surface-${id}`, started: performance.now(), ready: false, content: false, initialContent: false, failed: false, retained: false };
      showFailure(null);
      log("entry");
      arm();
    },
    stop() {
      cancelWork();
      flow = null;
    },
    visibility(next: boolean, requestId?: string) {
      if (visible === next) return;
      visible = next;
      cancelWork();
      if (!flow || !visible) return;
      if (flow.ready || flow.content) {
        const id = ++nextEntry;
        flow = { ...flow, id, requestId: requestId || `web-surface-${id}`, retained: true, content: false };
        log("entry");
      }
      flow.started = performance.now();
      arm();
    },
    ready(payload: unknown) {
      if (!flow || flow.ready) return;
      flow.ready = true;
      if (!trackContent || flow.content) {
        window.clearTimeout(timer);
        if (deadlineExpired) {
          deadlineExpired = false;
          flow.failed = false;
          showFailure(null);
        }
      }
      log("surface.ready");
      send("surface.ready", payload);
    },
    error,
    firstContent,
    log,
  };
}

export const SurfaceLoadingContext = createContext<ReturnType<typeof createSurfaceLoading> | null>(null);

/** Report the first usable result of the page's primary data source, including an empty result. */
export function useEmbeddedContent(source: string, status: {
  loading?: boolean;
  error?: unknown;
  reason?: SurfaceFailureReason;
  code?: string;
  attempt?: number;
  cached?: boolean;
  inlineRefreshError?: boolean;
}) {
  const flow = useContext(SurfaceLoadingContext);
  const { loading, error, reason, code = "surface_load_failed", attempt, cached = false, inlineRefreshError = false } = status;
  const phase = useRef<"idle" | "loading" | "complete">("idle");
  const lastAttempt = useRef(attempt);
  useEffect(() => {
    if (!flow) return;
    if (lastAttempt.current !== attempt) {
      lastAttempt.current = attempt;
      phase.current = "idle";
    }
    if (phase.current === "idle" || (loading && phase.current !== "loading")) {
      flow.log("data_start", source);
    }
    if (loading) {
      phase.current = "loading";
      return;
    }
    if (phase.current !== "complete") flow.log("data_complete", source);
    phase.current = "complete";
    if (error || reason) {
      if (inlineRefreshError && flow.hasInitialContent()) flow.keepInlineError();
      else flow.error(code, reason ?? surfaceFailureReason(error));
    } else flow.firstContent(cached);
  }, [flow, source, loading, error, reason, code, attempt, cached, inlineRefreshError]);
  return flow !== null;
}

/** Report a failed prerequisite when the child that owns the content read has not mounted. */
export function useEmbeddedLoadFailure(error: unknown) {
  const flow = useContext(SurfaceLoadingContext);
  useEffect(() => {
    if (error) flow?.error("surface_load_failed", surfaceFailureReason(error));
  }, [error, flow]);
}
