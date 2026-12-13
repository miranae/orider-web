import { useTranslation } from "react-i18next";
import type { Activity } from "@shared/types";
import type { UseActivityMetricsState } from "../../../hooks/useActivityMetrics";
import { DataTable, Text } from "../../../theme/components";
import { readSavedActivityAnalysisSummary } from "../../../services/savedActivityMetrics";
import { isImplausibleAvgSpeed, isImplausibleMaxSpeed } from "../../../utils/activitySanity";
import { previousAnalysisTime } from "./ActivityAnalysisReadiness";
import { activitySensorOrigin } from "./activitySensorOrigin";

/** Saved values stay separate from the chart's observed values and selection. */
export function ActivityStoredChartStats({ activity, state, speedInMiles }: {
  activity: Activity;
  state: UseActivityMetricsState;
  speedInMiles: boolean;
}) {
  const { t, i18n } = useTranslation("activity");
  const metrics = state.metrics;
  if (!metrics || metrics.inputPending === true || metrics.inputCoverage === "pending") return null;
  const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  const savedSummary = readSavedActivityAnalysisSummary(metrics);
  const corrected = savedSummary?.correctedAverages;
  const powerSource = savedSummary?.sensors?.powerSource;
  const rows = [
    { key: "speed", label: t("overlay.speed"), unit: speedInMiles ? "mph" : "km/h",
      avg: isImplausibleAvgSpeed(metrics.avgSpeedKph) ? null : metrics.avgSpeedKph,
      max: isImplausibleMaxSpeed(metrics.maxSpeedKph) ? null : metrics.maxSpeedKph },
    { key: "power", label: powerSource
      ? t(powerSource === "virtualPowerOverride" || powerSource === "watts_calc" ? "page.chartVirtualPower" : "page.chartMeasuredPower")
      : t("overlay.power"), unit: "W", avg: corrected ? corrected.averagePower : metrics.avgPower,
      max: metrics.maxPower3s ?? metrics.maxPower },
    { key: "hr", label: t("overlay.hr"), unit: "bpm", avg: metrics.avgHr, max: metrics.maxHr },
    { key: "cadence", label: t("overlay.cadence"), unit: "rpm", avg: metrics.avgCadence, max: metrics.maxCadence },
  ].filter(row => finite(row.avg) || finite(row.max));
  if (!rows.length) return null;
  const format = (row: typeof rows[number], value: number | null | undefined) => finite(value)
    ? `${row.key === "speed" ? (speedInMiles ? value / 1.609344 : value).toFixed(1) : Math.round(value)} ${row.unit}`
    : "—";
  const time = previousAnalysisTime(state, i18n.language);
  const streamOrigin = activitySensorOrigin(activity);
  const storedOrigin = metrics.sensorOriginActivityId;
  return <div>
    <DataTable caption={t("analysisChart.savedStats")} stickyFirstColumn={false} rowHeaderWidth="compact"
      rows={rows} rowKey={row => row.key} emptyLabel={t("page.chartsUnavailable")} columns={[
        { id: "metric", header: t("analysisChart.statMetric"), rowHeader: true, cell: row => row.label },
        { id: "avg", header: t("peakInspector.average"), align: "end", cell: row => format(row, row.avg) },
        { id: "max", header: t("peakInspector.maximum"), align: "end", cell: row => format(row, row.max) },
      ]} />
    {time && <Text as="p" variant="caption" tone="secondary">{t("analysisReading.zonePrevious", { time })}</Text>}
    {streamOrigin && storedOrigin && streamOrigin !== storedOrigin &&
      <Text as="p" variant="caption" tone="secondary">{t("analysisChart.changedSensorRecording")}</Text>}
  </div>;
}
