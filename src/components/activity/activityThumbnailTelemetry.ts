import type { FirebaseApp } from "firebase/app";
import { track, trackEmbedded } from "../../services/analytics";
import { getRuntimeConfig } from "../../services/runtimeConfig";

type Stage = "previewMs" | "keyMs" | "imageMs" | "mapMs" | "liveMapMs" | "captureMs" | "encodeMs" | "uploadMs";
type Outcome = "stored" | "captured" | "live" | "fallback";
export type ThumbnailReason = "no_route" | "segment_parts" | "stored_url_failed" | "captured_url_failed"
  | "key_mismatch" | "upload_rejected" | "webp_unsupported" | "capture_timeout" | "image_timeout"
  | "preview_failed" | "missing_image" | "map_unavailable" | "capture_failed" | "stored_image" | "capture_not_allowed"
  | "capture_blank";
type Surface = "card" | "mobile_feed" | "embed" | "detail_capture";
const EVENT = "activity_map_thumbnail";

export function createActivityThumbnailTelemetry(
  shape: "wide" | "square", surface: Surface, embeddedApp?: FirebaseApp,
) {
  let startedAt: number | undefined;
  let sampled: boolean | undefined;
  let finished = false;
  const starts: Partial<Record<Stage, number>> = {};
  const durations: Partial<Record<Stage, number>> = {};
  return {
    start() {
      if (sampled !== undefined) return false;
      const configured = getRuntimeConfig().activityThumbnailSampleRate;
      const rate = typeof configured === "number" && Number.isFinite(configured) && configured >= 0 && configured <= 1
        ? configured : 0.1;
      sampled = rate > 0 && Math.random() < rate;
      if (sampled) startedAt = performance.now();
      return sampled;
    },
    active() {
      return sampled === true && !finished;
    },
    begin(stage: Stage) {
      if (sampled && !finished) starts[stage] ??= performance.now();
    },
    end(stage: Stage) {
      const start = starts[stage];
      if (start === undefined) return;
      durations[stage] = (durations[stage] ?? 0) + Math.round(performance.now() - start);
      delete starts[stage];
    },
    finish(outcome: Outcome, reason: ThumbnailReason, storedUrlFailed = false) {
      if (startedAt === undefined || finished) return;
      finished = true;
      const params = {
        ...durations, outcome, reason, shape, surface, embedded: embeddedApp ? 1 : 0,
        storedUrlFailed: storedUrlFailed ? 1 : 0, totalMs: Math.round(performance.now() - startedAt),
        // GA also adds page metadata; omit the activity route, query and referrer.
        page_location: globalThis.location.origin, page_referrer: globalThis.location.origin, page_title: "ORider",
      };
      globalThis.setTimeout(() => {
        if (embeddedApp) {
          void trackEmbedded(embeddedApp, EVENT, params).catch(() => {});
        } else {
          track(EVENT, params);
        }
      }, 0);
    },
  };
}

export type ActivityThumbnailTelemetry = ReturnType<typeof createActivityThumbnailTelemetry>;
