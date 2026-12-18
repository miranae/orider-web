import { useTranslation } from "react-i18next";
import type { ActivityMetricsSection } from "@shared/types/activity-metrics";
import type { UseActivityMetricsState } from "../../../hooks/useActivityMetrics";
import { Chip, Spinner, Stack, Text } from "../../../theme/components";

export function previousAnalysisTime(state: UseActivityMetricsState | undefined, language: string) {
  if (state?.status !== "stale") return null;
  const { computedAt, inputPending, inputCoverage } = state.metrics;
  if (inputPending === true || inputCoverage === "pending" || computedAt == null || !Number.isFinite(computedAt)) return null;
  return new Date(computedAt).toLocaleString(language, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function analysisReadiness(state: UseActivityMetricsState | undefined, section: ActivityMetricsSection | undefined) {
  const status = section ? state?.metrics?.sectionReadiness?.sections?.[section]?.status : undefined;
  return {
    pending: status === "pending",
    reference: status === "partial_terminal",
    recalculating: section != null && state?.status === "stale"
      && state.metrics.pendingSectionReadiness?.sections?.[section]?.status === "pending",
  };
}

export function ActivityAnalysisProgress({ message }: { message: string }) {
  return <div role="status">
    <Stack direction="row" align="center" gap="var(--space-2)">
      <Spinner /><Text variant="bodySmall" tone="secondary">{message}</Text>
    </Stack>
  </div>;
}

export function ActivityAnalysisReadiness({ status, time, label }: {
  status: ReturnType<typeof analysisReadiness>;
  time: string | null;
  label?: string;
}) {
  const { t } = useTranslation("activity");
  const qualify = (message: string) => label ? `${label} · ${message}` : message;
  return <>
    {(status.pending || status.recalculating) && <ActivityAnalysisProgress message={qualify(t("analysisReading.sectionPending"))} />}
    {time && !status.pending && <Text as="p" variant="bodySmall" tone="secondary">{qualify(t("analysisReading.zonePrevious", { time }))}</Text>}
  </>;
}

export function ActivityRouteReadiness({ state, owner, hasRoute }: {
  state: UseActivityMetricsState | undefined;
  owner: boolean;
  hasRoute: boolean;
}) {
  const { t } = useTranslation("activity");
  if (!owner && !hasRoute) return null;
  const status = analysisReadiness(state, "route");
  return <>
    {status.reference && hasRoute && <Chip>{t("analysisReading.zoneReference")}</Chip>}
    <ActivityAnalysisReadiness status={status} time={null} />
  </>;
}
