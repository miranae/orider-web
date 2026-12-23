import { formatActivityDistance, formatActivityDuration, formatActivitySpeed } from "../../../utils/activitySummaryFormat";
import type { ActivityOverviewPresentation } from "@shared/types/activity-overview";
import { useTranslation } from "react-i18next";
import { Card, Chip, Stack, Stat, Text } from "../../../theme";
import { LocalizedLink } from "../../../components/LocalizedLink";
import GlossaryProvider from "../../../components/common/GlossaryProvider";
import GlossaryText from "../../../components/common/GlossaryText";
import { activityThresholdHref } from "./activityThresholdHref";
import { IntensityGauge } from "./ActivityOverviewCharts";
import type { UseActivityMetricsState } from "../../../hooks/useActivityMetrics";
import { ActivityAnalysisReadiness, analysisReadiness, previousAnalysisTime } from "./ActivityAnalysisReadiness";

interface Props {
  presentation?: ActivityOverviewPresentation;
  isOwner: boolean;
  averageHeartRate?: number | null;
  averageCadence?: number | null;
  averageSpeedKph?: number;
  workKj?: number | null;
  serverMetrics?: UseActivityMetricsState;
}

export function ActivityAnalysisSummary({ presentation: p, isOwner, averageHeartRate, averageCadence, averageSpeedKph, workKj, serverMetrics }: Props) {
  const { t, i18n } = useTranslation("activity");
  const loadStatus = analysisReadiness(serverMetrics, "load");
  if (!p) {
    if (!loadStatus.pending && !loadStatus.recalculating) return null;
    return <Card variant="flat" className="activity-analysis-summary" id="activity-analysis-summary" data-testid="K22-7">
      <Text as="h3" variant="title">{t("analysisReading.summary")}</Text>
      <ActivityAnalysisReadiness status={loadStatus} time={null} />
    </Card>;
  }
  const { session, availability } = p;
  const movingTime = formatActivityDuration(session.movingSec);
  const distance = session.distanceKm != null ? formatActivityDistance(session.distanceKm * 1000) : null;
  const averageSpeed = formatActivitySpeed(averageSpeedKph);
  const showLoad = !loadStatus.pending && session.load != null;
  const showPower = !analysisReadiness(serverMetrics, "power").pending && !loadStatus.pending;
  const source = session.loadSource;
  const estimated = source === "estimated_power" || availability?.power === "estimated";
  const measured = !estimated && (availability ? availability.power === "available"
    : session.normalizedPowerW != null || session.intensityFactor != null);
  const heartRate = source === "trimp" || (availability ? availability.heartRate === "available" : averageHeartRate != null);
  const noPower = !measured && !estimated;
  const ownerCopy = isOwner ? "Owner" : "Other";
  const thresholdMissing = p.thresholdBasis === "none";
  const noticeKey = estimated ? (session.ftpVerificationRequired ? "estimatedFtp" : "estimatedPower")
    : session.ftpVerificationRequired ? "provisionalFtp"
    : noPower && heartRate ? (source === "trimp" ? "heartRateLoad" : thresholdMissing ? "heartRateThreshold" : null)
    : noPower && source === "time" ? "timeLoad" : null;
  const notice = noticeKey ? t(`analysisReading.${noticeKey}${ownerCopy}`)
    : thresholdMissing ? t(`overviewSummary.ftpComparisonMissing${isOwner ? "" : "Other"}`) : null;

  const loadLabel = source === "estimated_power" || source === "tss" && session.loadKind === "tss" ? "TSS"
    : source === "trimp" && session.loadKind === "tss" ? "hrTSS" : t("detail.acceptedLoadLabel");
  const loadMeaning = source === "estimated_power" ? "loadEstimatedPowerMeaning" : source === "time" ? "loadTimeMeaning"
    : source === "trimp" ? "loadHrMeaning" : "loadMeaning";
  const number = (value: number) => Math.round(value * 10) / 10;
  const metric = (label: string, value?: number | null, unit?: string) =>
    value != null && Number.isFinite(value) ? <Stat compact label={label} value={number(value)} unit={unit} /> : null;

  return <GlossaryProvider scopeKey="activity-analysis-summary"><Card variant="flat" className="activity-analysis-summary" id="activity-analysis-summary" data-testid="K22-7">
    {notice && <Text as="p" variant="bodySmall" tone="secondary" data-testid="K22-14">
      {isOwner ? <LocalizedLink className="underline" to={activityThresholdHref(noPower && heartRate ? "other" : "bike")}>{notice}</LocalizedLink> : notice}
    </Text>}
    <div className="activity-analysis-summary__reading">
      <Stack direction="row" align="center" wrap gap="var(--space-2)">
        <Text as="h3" variant="title"><GlossaryText>{(!loadStatus.pending && p.coachSentence) || t("analysisReading.summary")}</GlossaryText></Text>
        {showLoad && loadStatus.reference && <Chip>{t("analysisReading.zoneReference")}</Chip>}
      </Stack>
      <ActivityAnalysisReadiness status={loadStatus} time={showLoad && loadStatus.recalculating ? previousAnalysisTime(serverMetrics, i18n.language) : null} />
      {!loadStatus.pending && (!!session.classificationReason || !!p.observedEffects?.length) && <Text as="p" variant="bodySmall" tone="secondary">{[session.classificationReason, ...(p.observedEffects ?? [])].filter(Boolean).join(" · ")}</Text>}
      {!loadStatus.pending && (session.character || p.aboveUsualVolume) && <div className="activity-analysis-summary__tags">
        {session.character && <Chip variant="accent">{t(`overviewEvidence.characters.${session.character}`)}</Chip>}
        {p.aboveUsualVolume && <Chip>{t("overviewSummary.aboveUsualVolume")}</Chip>}
      </div>}
    </div>
    <div className="activity-analysis-summary__metrics">
      {!loadStatus.pending && session.load != null && <Stat compact label={loadLabel} value={number(session.load)} description={t(`analysisReading.${loadMeaning}`)} />}
      {!measured && movingTime && <Stat compact label={t("stat.movingTime")} value={movingTime} />}
      {showPower && !noPower && session.normalizedPowerW != null && <Stat compact label={<GlossaryText>NP</GlossaryText>} value={number(session.normalizedPowerW)} unit="W" description={t("analysisReading.npMeaning")} />}
      {!estimated && heartRate && metric(t("stat.avgHr"), averageHeartRate, "bpm")}
      {measured && metric(t("analysisReading.averageCadence"), averageCadence, "rpm")}
      {showPower && estimated && metric(t("analysis.metric.work"), workKj, "kJ")}
      {noPower && !heartRate && distance != null && <Stat compact label={t("stat.distance")} value={distance.value} unit={distance.unit} />}
      {noPower && !heartRate && averageSpeed != null && <Stat compact label={t("stat.avgSpeed")} value={averageSpeed.value} unit={averageSpeed.unit} />}
      {showPower && !noPower && session.intensityFactor != null && <div className="activity-analysis-summary__gauge">
        <Stat compact label={<GlossaryText>IF</GlossaryText>} value={session.intensityFactor.toFixed(2)} description={t("analysisReading.ifMeaning")} />
        <IntensityGauge value={session.intensityFactor} />
      </div>}
    </div>
  </Card></GlossaryProvider>;
}
