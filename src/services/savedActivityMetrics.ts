import type { ActivitySummary } from "@shared/types";
import type { ActivityAnalysisSummary } from "@shared/analysis/activityAnalysisSummary";
import { ACTIVITY_METRICS_VERSION } from "@shared/types/activity-metrics";
import type { ActivityMetricsDoc, UseActivityMetricsState } from "../hooks/useActivityMetrics";
/** Only the producer's saved-coverage witness distinguishes a preserved result from new incomplete inputs. */
export function savedActivityMetrics(value: Record<string, unknown>): { metrics: ActivityMetricsDoc | null; retained: boolean } {
  const envelope = "schemaVersion" in value || "status" in value;
  if (envelope && (value.status !== "final" || !value.metrics || typeof value.metrics !== "object" || Array.isArray(value.metrics))) return { metrics: null, retained: false };
  const raw = envelope ? value.metrics as Record<string, unknown> : value;
  const retained = !envelope && raw.inputPending === true && (raw.savedInputCoverage === "complete" || raw.savedInputCoverage === "partial_terminal");
  const metrics = retained ? { ...raw, inputCoverage: raw.savedInputCoverage, inputPending: false } : raw;
  return { metrics: (envelope && typeof value.metricsRevision === "string"
    ? { ...metrics, metricsRevision: value.metricsRevision } : metrics) as unknown as ActivityMetricsDoc, retained };
}

/** Firestore and the public detail response share the analysis lifecycle. */
export function savedActivityMetricsState(raw: Record<string, unknown> | null | undefined): UseActivityMetricsState {
  if (!raw) return { status: "missing", metrics: null };
  const { metrics, retained } = savedActivityMetrics(raw);
  if (!metrics) return { status: raw.status === "pending" ? "loading" : "missing", metrics: null };
  const version = Number.isSafeInteger(metrics.version) ? metrics.version ?? 0 : 0;
  return { status: retained || raw.stale === true || version < ACTIVITY_METRICS_VERSION ? "stale" : "ready", metrics };
}

export function readSavedActivityAnalysisSummary(metrics: ActivityMetricsDoc | null | undefined) {
  return metrics?.inputPending !== true && metrics?.inputCoverage !== "pending"
    && metrics?.analysisSummary?.schemaVersion === 1 ? metrics.analysisSummary : undefined;
}

export function withCorrectedCyclingAverages(
  state: UseActivityMetricsState,
  averages?: ActivityAnalysisSummary["correctedAverages"],
  powerPreview = false,
): UseActivityMetricsState {
  if (!state?.metrics || !averages) return state;
  return { ...state, metrics: {
    ...state.metrics,
    avgPower: powerPreview ? state.metrics.avgPower : averages.averagePower,
    avgHr: averages.averageHeartRate,
    maxHr: averages.maxHeartRate,
    avgCadence: averages.averageCadence,
    maxCadence: averages.maxCadence,
  } };
}

/** A historical result cannot borrow averages or timing from the current activity projection. */
export function savedActivitySummary(metrics: ActivityMetricsDoc): ActivitySummary {
  const finite = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
  const scaled = (value: unknown, factor: number) => { const n = finite(value); return n === null ? null : n * factor; };
  // Legacy ActivitySummary types require some numbers; missing historical observations remain null at runtime.
  return {
    distance: metrics.distanceSource === null ? null : finite(metrics.distanceM) ?? scaled(metrics.distanceKm, 1000),
    ridingTimeMillis: scaled(metrics.durationSec, 1000), elapsedTimeMillis: scaled(metrics.durationSec, 1000),
    movingTimeSec: finite(metrics.movingTimeSec), pauseTimeSec: finite(metrics.pauseTimeSec),
    averageSpeed: finite(metrics.avgSpeedKph), maxSpeed: finite(metrics.maxSpeedKph),
    averageCadence: finite(metrics.avgCadence), maxCadence: finite(metrics.maxCadence),
    averageHeartRate: finite(metrics.avgHr), maxHeartRate: finite(metrics.maxHr),
    averagePower: finite(metrics.avgPower), maxPower: finite(metrics.maxPower), normalizedPower: finite(metrics.np),
    elevationGain: finite(metrics.elevationGainM), calories: finite(metrics.caloriesKcal),
    relativeEffort: finite(metrics.trimp), tss: finite(metrics.tss), streamTrimpTss: finite(metrics.streamTrimpTss),
    swolf: finite(metrics.swimMetrics?.swolfAvg),
    ...metrics.analysisSummary?.correctedAverages,
  } as unknown as ActivitySummary;
}
