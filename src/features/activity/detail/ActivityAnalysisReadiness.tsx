import { useTranslation } from "react-i18next";
import type { UseActivityMetricsState } from "../../../hooks/useActivityMetrics";
import { Spinner, Stack, Text } from "../../../theme/components";

export function previousAnalysisTime(state: UseActivityMetricsState | undefined, language: string) {
  if (state?.status !== "stale") return null;
  const { computedAt, inputPending, inputCoverage } = state.metrics;
  if (inputPending === true || inputCoverage === "pending" || computedAt == null || !Number.isFinite(computedAt)) return null;
  return new Date(computedAt).toLocaleString(language, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function analysisReadiness(state: UseActivityMetricsState | undefined, section: "load" | "power") {
  const status = state?.metrics?.sectionReadiness?.sections?.[section]?.status;
  return {
    pending: status === "pending",
    reference: status === "partial_terminal",
    recalculating: state?.status === "stale"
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

export function ActivityAnalysisReadiness({ status, time }: {
  status: ReturnType<typeof analysisReadiness>;
  time: string | null;
}) {
  const { t } = useTranslation("activity");
  return <>
    {(status.pending || status.recalculating) && <ActivityAnalysisProgress message={t("analysisReading.sectionPending")} />}
    {time && !status.pending && <Text as="p" variant="bodySmall" tone="secondary">{t("analysisReading.zonePrevious", { time })}</Text>}
  </>;
}
