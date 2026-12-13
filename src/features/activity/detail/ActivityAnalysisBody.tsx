import ActivityIntensityTiles, { type IntensityTile } from "./ActivityIntensityTiles";
import { readSavedActivityAnalysisSummary } from "../../../services/savedActivityMetrics";
import { capDecimals } from "../../../utils/numberDisplay";
import { Fragment, isValidElement, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ActivityOverviewPresentation } from "@shared/types/activity-overview";
import { ActivityPowerComparison } from "./ActivityPowerComparison";
import AnalysisTab, { type ActivityAnalysisSections } from "../../../components/AnalysisTab";
import type { useActivityOverview } from "../../../hooks/useActivityOverview";
import type { UseActivityMetricsState } from "../../../hooks/useActivityMetrics";
import GlossaryProvider from "../../../components/common/GlossaryProvider";
import GlossaryText from "../../../components/common/GlossaryText";
import { LocalizedLink } from "../../../components/LocalizedLink";
import { activityThresholdHref } from "./activityThresholdHref";
import FuelSplitBar from "../../../components/FuelSplitBar";
import { Chip, Disclosure, IconButton, Section, Stack, Stat, Text } from "../../../theme/components";
import { ICON_SIZE } from "../../../theme/tokens/icon";
import { RefreshCw } from "lucide-react";
import { criticalDistribution, PowerZoneReadings } from "./PowerZoneReadings";
import { ActivityAnalysisProgress, ActivityAnalysisReadiness, analysisReadiness, previousAnalysisTime } from "./ActivityAnalysisReadiness";
import { FitnessShift, ZoneTimeBar, IntensityGauge, OverviewPowerCurve, PercentMeter, formatSpan, powerDurationSeconds } from "./ActivityOverviewCharts";

interface Props {
  overview: ReturnType<typeof useActivityOverview>;
  analysisProps: ComponentProps<typeof AnalysisTab> | null;
  serverMetrics?: UseActivityMetricsState;
  isOwner: boolean;
  preview: boolean;
  ftpW: number | null;
  totalCalories: number | null;
  storedLoad: number | null;
  sharedStats: { averagePower: number | null; averageCadence: number | null; averageHeartRate: number | null; maxHeartRate: number | null };
  timeline: ReactNode;
  provenance: ReactNode;
  benchmark: ReactNode;
  peakInspector: ReactNode;
  sensorFallback: ReactNode;
  powerControls?: ReactNode;
  intensityRoute?: Parameters<typeof ActivityIntensityTiles>[0]["activity"];
  summaryOutside?: boolean;
  showAveragePower?: boolean;
}

function readable(node: ReactNode): boolean {
  if (node == null || typeof node === "boolean") return false;
  if (typeof node === "string") return node.trim().length > 0;
  if (Array.isArray(node)) return node.some(readable);
  if (isValidElement<{ children?: ReactNode }>(node) && node.type === Fragment) return readable(node.props.children);
  return true;
}

/** A section belongs to a reader's question; existing card boundaries do not determine its contents. */
function Topic({ id, testId, title, children, visible = true, section, reference }: { id: string; testId?: string; title: string; children: ReactNode; visible?: boolean; section?: "power" | "zones"; reference?: ReactNode }) {
  if (!visible || !readable(children)) return null;
  return <Section className="activity-analysis-topic" title={title} actions={reference} headingId={`analysis-topic-${id}`} data-analysis-topic={id} data-testid={testId} data-analysis-section={section}>
    <div className="activity-analysis-topic__body">{children}</div>
  </Section>;
}

export default function ActivityAnalysisBody(props: Props) {
  const { overview, analysisProps, isOwner, preview, ftpW, timeline, provenance, peakInspector, sensorFallback } = props;
  const serverMetrics = props.serverMetrics ?? analysisProps?.serverMetrics;
  const { t, i18n } = useTranslation("activity");
  const p = overview.enabled && !overview.loading && overview.response?.status === "available" ? overview.response.presentation : undefined;
  const label = (key: string) => t(`overviewEvidence.${key}`);
  const copy = (key: string) => t(`overviewSummary.${key}`);
  const num = (value: number | null | undefined, unit = "") => value != null && Number.isFinite(value) ? `${Math.round(value * 10) / 10}${unit}` : "—";
  const span = (seconds: number) => formatSpan(seconds, { hour: copy("hour"), minute: copy("minute"), second: copy("second") });
  const signed = (value: number | undefined, unit: string) => value != null && Number.isFinite(value) ? `${value > 0 ? "+" : ""}${num(value, unit)}` : "—";
  const note = (value: ReactNode) => <Text as="p" variant="bodySmall" tone="secondary"><GlossaryText>{value}</GlossaryText></Text>;
  const progress = (message: string) => <ActivityAnalysisProgress message={message} />;
  const facts = (rows: [string, ReactNode][]) => <dl className="activity-analysis-facts">{rows.map(([name, value]) => <div key={name}><Text as="dt" variant="bodySmall" tone="secondary"><GlossaryText>{name}</GlossaryText></Text><Text as="dd" variant="bodyMedium" weight={600}>{value}</Text></div>)}</dl>;
  const personal = (axes: string[]) => (p?.personal ?? []).filter(row => axes.includes(row.axis)).map(row => <div key={row.axis} className="activity-analysis-comparison">
    <PercentMeter mid value={row.personalIndex} label={<GlossaryText>{label(`axes.${row.axis}`)}</GlossaryText>} display={`${num(row.personalIndex)} · ${row.sampleCount}${copy("samples")}`} />
    {note(`${label(`bands.${row.band}`)}${p?.comparisonMetadata ? ` · ${t("overviewEvidence.scope", { days: p.comparisonMetadata.windowDays, count: row.sampleCount, character: label(`characters.${p.comparisonMetadata.character}`) })} · ${label(`completeness.${p.comparisonMetadata.historyCompleteness}`)}` : ""}`)}
  </div>);

  const render = (raw: ActivityAnalysisSections) => {
    const context = raw.context;
    const metrics = serverMetrics?.metrics;
    const sensorReadiness = metrics?.sectionReadiness?.sections;
    const powerInputPending = !preview && !analysisProps?.suppressServerPowerMetrics && sensorReadiness?.power?.status === "pending";
    const hrInputPending = !analysisProps?.suppressServerHeartRateMetrics && sensorReadiness?.heartRate?.status === "pending";
    const zonePending = (kind: "power" | "heartRate") => kind === "power" ? powerInputPending : hrInputPending;
    const previousMetricsTime = previousAnalysisTime(serverMetrics, i18n?.language);
    const pendingRevision = serverMetrics?.status === "stale" ? metrics?.pendingSectionReadiness?.sections : undefined;
    const sensorRecalculating = (kind: "power" | "heartRate") => pendingRevision?.[kind]?.status === "pending"
      && (kind === "power" ? !preview && !analysisProps?.suppressServerPowerMetrics : !analysisProps?.suppressServerHeartRateMetrics);
    const power = p?.session.discipline === "bike";
    const elevationSuspect = p?.routeLoad?.elevationSuspect === true;
    const effort = power && !analysisProps?.suppressServerPowerMetrics ? p?.thresholdWork : undefined;
    const calorieOnly = (p?.session.loadSource === "time" || p?.session.loadSource === "trimp")
      && p.availability?.power !== "available" && p.availability?.power !== "estimated";
    const energy = power && !calorieOnly && !powerInputPending && !analysisProps?.suppressServerPowerMetrics ? p?.energy : undefined;
    const canonicalFuel = energy?.fatPct != null && energy.carbPct != null;
    const currentFtp = context?.ftp ?? ftpW;
    const thresholdNotice = power
      ? (isOwner ? "ftpComparisonMissing" : "ftpComparisonMissingOther")
      : (isOwner ? "thresholdMissing" : "thresholdMissingOther");
    const estimated = !analysisProps?.suppressServerPowerMetrics && (
      p?.availability?.power === "estimated" || p?.session.loadSource === "estimated_power"
      || analysisProps?.isVirtualPower === true || analysisProps?.serverMetrics?.metrics?.isVirtualPower === true
    );
    const powerSuppressed = analysisProps?.suppressServerPowerMetrics === true;
    const hasSelectedPower = (preview || powerSuppressed) && readable(raw.power);
    const hasMeasuredPower = !powerSuppressed && !estimated && (p?.availability?.power === "available"
      || !!p?.powerFingerprint?.length || readable(raw.power) || readable(raw.powerCurve) || readable(peakInspector) || !!context?.powerCurve?.length || !!p?.peakMoment);
    const benchmark = hasMeasuredPower ? props.benchmark : null;
    const records = !estimated && p?.availability?.records === "evaluated";
    const savedPowerRows = power && !analysisProps?.suppressServerPowerMetrics ? p?.powerFingerprint ?? [] : [];
    const curveRows = savedPowerRows.filter(row => (powerDurationSeconds(row.duration) ?? 0) >= (estimated ? 300 : 1));
    // Add existing measured durations to the same curve, retaining canonical comparison fields.
    for (const point of context?.powerCurve ?? []) {
      if ((!estimated || point.durationSeconds >= 300) && !curveRows.some(row => powerDurationSeconds(row.duration) === point.durationSeconds)) {
        const seconds = point.durationSeconds;
        curveRows.push({ duration: seconds >= 3600 && seconds % 3600 === 0 ? `${capDecimals(seconds / 3600)}h` : seconds >= 60 && seconds % 60 === 0 ? `${capDecimals(seconds / 60)}m` : `${seconds}s`, watts: point.maxPower });
      }
    }
    curveRows.sort((a, b) => (powerDurationSeconds(a.duration) ?? 0) - (powerDurationSeconds(b.duration) ?? 0));
    const showsPreviousBest = records && curveRows.some(row => row.recordAchievement === "new" && row.previousBestPct != null && num(row.previousBestPct) !== num(row.allTimeBestPct));
    type PowerRow = NonNullable<ActivityOverviewPresentation["powerFingerprint"]>[number];
    const powerColumns: { label: string; value: (row: PowerRow) => string; primary?: boolean }[] = [
      { label: label("duration"), value: row => estimated ? span(powerDurationSeconds(row.duration)!) : row.duration, primary: true },
      { label: "W", value: row => num(row.watts), primary: true },
      ...(context?.weightKg ? [{ label: "W/kg", value: (row: PowerRow) => (row.watts / context.weightKg!).toFixed(2) }] : []),
      ...(currentFtp ? [{ label: "% FTP", value: (row: PowerRow) => num(row.watts / currentFtp * 100, "%") }] : []),
      { label: label("allTimeBest"), value: row => records ? num(row.allTimeBestWatts, " W") : "—" },
      { label: label("bestPct"), value: row => records ? num(row.allTimeBestPct, "%") : "—" },
      ...(showsPreviousBest ? [{ label: label("previousBestPct"), value: (row: PowerRow) => num(row.previousBestPct, "%") }] : []),
      { label: label("median"), value: row => num(row.medianWatts, " W") },
      { label: label("change"), value: row => signed(row.deltaPct, "%") },
      { label: label("rank"), value: row => num(row.competitionRank) },
      { label: label("samples"), value: row => num(row.priorSampleCount) },
      { label: "PR", value: row => records && row.recordAchievement ? label(`records.${row.recordAchievement}`) : "—" },
    ];
    const availablePowerColumns = powerColumns.filter(column => column.primary || (!estimated && curveRows.some(row => column.value(row) !== "—")));
    const powerTable = curveRows.length > 0 && <div className="activity-analysis-table" role="region" tabIndex={0} aria-label={t("detail.analysisTopics.records")}><table>
      <thead><tr>{availablePowerColumns.map(column => <th scope="col" key={column.label}>{column.label}</th>)}</tr></thead>
      <tbody>{curveRows.map(row => <tr key={row.duration}>{availablePowerColumns.map((column, index) => index === 0 ? <th scope="row" key={column.label}>{column.value(row)}</th> : <td key={column.label}>{column.value(row)}</td>)}</tr>)}</tbody>
    </table></div>;
    const presentedZones = (p?.zones ?? []).filter(zone => zone.seconds.some(seconds => seconds > 0)
      && (zone.kind === "power" ? power && !analysisProps?.suppressServerPowerMetrics : !analysisProps?.suppressServerHeartRateMetrics));
    const zones = presentedZones.filter(zone => !zonePending(zone.kind));
    if (!powerInputPending && context?.powerZones?.some(row => row.seconds > 0) && !zones.some(zone => zone.kind === "power")) {
      zones.unshift({ kind: "power", seconds: context.powerZones.map(row => row.seconds), priority: "primary" });
    }
    if (!hrInputPending && context?.hrZones?.some(row => row.seconds > 0) && !zones.some(zone => zone.kind === "heartRate")) {
      zones.push({ kind: "heartRate", seconds: context.hrZones.map(row => row.seconds), priority: "primary" });
    }
    const zoneKinds = zones.map(zone => zone.kind);
    for (const kind of ["power", "heartRate"] as const) {
      if (!zoneKinds.includes(kind) && (zonePending(kind) || sensorRecalculating(kind))) zoneKinds.push(kind);
    }
    const storedIntensity = powerInputPending ? undefined : raw.highIntensity;
    const zoneEffort = powerInputPending ? undefined : effort;
    const matchCount = zoneEffort?.matchesCount ?? storedIntensity?.matches?.count;
    const matchSeconds = zoneEffort?.matchesTotalSec ?? storedIntensity?.matches?.totalSec;
    const longestZ4 = zoneEffort?.longestZ4PlusSec ?? storedIntensity?.longestZ4PlusSec;
    const anaerobicSeconds = zoneEffort?.anaerobicSec ?? storedIntensity?.anaerobicSec;
    const workAboveFtp = zoneEffort?.aboveFtpKj ?? storedIntensity?.matches?.aboveFtpKj;
    const longestMatch = storedIntensity?.matches?.longestSec;
    const longestMatchWatts = storedIntensity?.matches?.longestW;
    const highIntensity: IntensityTile[] = [];
    if (matchCount != null) highIntensity.push([t("analysisReading.aboveFtpEfforts"), [t("analysisReading.effortCount", { count: matchCount }), matchSeconds != null ? span(matchSeconds) : null].filter(Boolean).join(" · "), undefined, "matches"]);
    if (longestZ4 != null) highIntensity.push([copy("longest"), span(longestZ4), undefined, "longestZ4Plus"]);
    if (anaerobicSeconds != null) highIntensity.push([t("analysisReading.above120Ftp"), span(anaerobicSeconds), undefined, "anaerobic"]);
    if (workAboveFtp != null) highIntensity.push([label("anaerobicWork"), num(workAboveFtp, " kJ")]);
    if (longestMatch != null && longestMatch > 0) highIntensity.push([t("analysis.metric.longestMatch"), span(longestMatch), longestMatchWatts ? num(longestMatchWatts, " W") : undefined, "longestMatch"]);
    const reservePercentages = [effort?.wPrimeDepletionPct, effort?.wPrimeRemainingPct];
    const hasSavedReserve = reservePercentages.every(value => value != null && Number.isFinite(value));
    const hasReserveModel = !estimated && (readable(raw.anaerobic) || hasSavedReserve);
    const reserveStatus = analysisReadiness(!preview && !powerSuppressed ? serverMetrics : undefined, "power");
    const reserveProgress = !estimated && (hasReserveModel || p?.availability?.power === "available")
      && (reserveStatus.pending || reserveStatus.recalculating);
    const showReserve = hasReserveModel && !reserveStatus.pending;
    const correctedAverages = readSavedActivityAnalysisSummary(metrics)?.correctedAverages;
    const savedAveragePower = correctedAverages ? correctedAverages.averagePower : metrics?.avgPower;
    const previousEstimatedAverage = estimated && !preview && serverMetrics?.status === "stale"
      && metrics?.isVirtualPower === true && metrics.inputPending !== true && metrics.inputCoverage !== "pending" && curveRows.length === 0
      && savedAveragePower != null && Number.isFinite(savedAveragePower) ? savedAveragePower : null;
    const showAveragePower = props.showAveragePower && power
      && (analysisProps?.summary?.averagePower != null || correctedAverages?.averagePower != null)
      && props.sharedStats.averagePower != null && Number.isFinite(props.sharedStats.averagePower);
    const hasPowerReadings = curveRows.length > 0 || previousEstimatedAverage != null || hasMeasuredPower;
    const recordsPending = powerInputPending || sensorRecalculating("power");
    const showPowerReadings = !powerInputPending && hasPowerReadings;
    const powerReference = showPowerReadings && !preview && sensorReadiness?.power?.status === "partial_terminal";
    const powerFromPreviousMetrics = showPowerReadings && !preview && (
      previousEstimatedAverage != null || (sensorRecalculating("power") && !!savedPowerRows.length)
      || (!savedPowerRows.length && !p?.peakMoment
        && (!!context?.powerCurve?.length || readable(raw.power) || readable(raw.powerCurve)))
    );
    const loadSource = p?.session.loadSource;
    const loadStatus = analysisReadiness(preview ? undefined : serverMetrics, "load");
    const storedLoadVisible = props.storedLoad != null || readable(raw.load) && (metrics?.tss != null || metrics?.trimp != null);
    const loadReference = loadStatus.reference && (p?.session.load != null || storedLoadVisible);
    const previousLoadTime = !preview && (storedLoadVisible && !p || loadStatus.recalculating && (storedLoadVisible || p?.session.load != null))
      ? previousMetricsTime : null;
    const loadBasis = loadSource === "estimated_power" ? t("detail.acceptedLoadEstimatedPowerBasis")
      : loadSource === "time" ? t("detail.acceptedLoadTimeBasis")
      : loadSource === "trimp" ? t("detail.acceptedLoadHrBasis")
      : p?.session.loadKind === "tss" ? t("detail.acceptedLoadTssBasis") : "";
    const fitness = p?.priorFitnessStatus;
    const post = p?.postFitnessStatus;
    const fitnessName = (key: "ctl" | "atl" | "tsb") => p?.fitnessScope === "integrated" ? copy(`integrated_${key}`) : copy(key);
    const form = (state: NonNullable<ActivityOverviewPresentation["priorFitnessStatus"]>) => p?.fitnessEvidence && p.fitnessEvidence !== "sufficient" ? label("fitnessLimited") : label(`forms.${state.formBand}`);
    const modelCalories = calorieOnly || powerInputPending ? null : energy?.totalKcal ?? context?.substrate?.totalKcal;
    const recordedCalories = props.totalCalories ?? context?.caloriesKcal ?? p?.session.caloriesKcal;
    const calorieSource = recordedCalories != null && recordedCalories === metrics?.caloriesKcal ? metrics?.caloriesSource : undefined;
    const calorieInput = calorieSource === "heart_rate" || (recordedCalories == null && loadSource === "trimp") ? "heartRate"
      : calorieSource === "power" ? "power" : undefined;
    const calorieBasis = calorieSource === "time" ? t("detail.acceptedLoadTimeBasis")
      : calorieSource === "heart_rate" ? t("detail.acceptedLoadHrBasis")
      : calorieSource === "power" ? t(estimated ? "detail.acceptedLoadEstimatedPowerBasis" : "detail.analysisTopics.caloriePowerBasis") : null;
    const powerEnergyState = !preview && !powerSuppressed ? serverMetrics : undefined;
    const hrState = !analysisProps?.suppressServerHeartRateMetrics ? serverMetrics : undefined;
    const hrStatus = analysisReadiness(hrState, "heartRate");
    const cadenceStatus = analysisReadiness(!analysisProps?.suppressServerCadenceMetrics ? serverMetrics : undefined, "cadence");
    const climbStatus = analysisReadiness(serverMetrics, "climb");
    const calorieStatus = analysisReadiness(calorieInput === "power" ? powerEnergyState : hrState, calorieInput);
    const fuelStatus = analysisReadiness(!calorieOnly && calorieInput !== "power" ? powerEnergyState : undefined, "power");
    // A recorded calorie total and modeled fuel can use different inputs.
    const activityCalories = calorieStatus.pending ? null : recordedCalories;
    const hasSavedCalories = activityCalories != null && activityCalories === metrics?.caloriesKcal;
    const hasFuel = modelCalories != null || energy != null || !calorieOnly && !powerInputPending && (readable(raw.energyFacts) || readable(raw.metabolism));
    const calorieReference = hasSavedCalories && calorieStatus.reference;
    const fuelReference = hasFuel && (calorieInput === "power" ? calorieStatus.reference : fuelStatus.reference);
    const isCalculating = (status: ReturnType<typeof analysisReadiness>) => status.pending || status.recalculating;
    const referenceBadge = (visible: boolean) => visible ? <Chip>{t("analysisReading.zoneReference")}</Chip> : undefined;
    // Producer-defined labels only. Unknown server facts remain visible; no fuzzy text routing.
    const sourceValue = (value: number | null | undefined, suffix: string) => value != null ? `${Math.round(value * 10) / 10}${suffix}` : null;
    const knownFacts: Record<string, string | null> = {};
    for (const [ko, en, value] of [
      ["분석 기준 FTP", "Analysis FTP", sourceValue(currentFtp, "W")],
      ["평균 파워", "Average power", sourceValue(props.sharedStats.averagePower, "W")],
      ["일량", "Work", sourceValue(context?.workKj, "kJ")],
      ["평균 케이던스", "Average cadence", sourceValue(props.sharedStats.averageCadence, "rpm")],
      ["평균 심박", "Average HR", sourceValue(props.sharedStats.averageHeartRate, "bpm")],
      ["최대 심박", "Max HR", sourceValue(props.sharedStats.maxHeartRate, "bpm")],
    ] as const) { knownFacts[ko] = value; knownFacts[en] = value; }
    const correctedSensors = [
      ...(readable(raw.heartRate) && correctedAverages?.averageHeartRate != null ? ["평균 심박", "Average HR"] : []),
      ...(readable(raw.heartRate) && correctedAverages?.maxHeartRate != null ? ["최대 심박", "Max HR"] : []),
      ...(readable(raw.cadence) && correctedAverages?.averageCadence != null ? ["평균 케이던스", "Average cadence"] : []),
    ];
    const remainingDetails = (p?.sportDetails ?? []).filter(row => !correctedSensors.includes(row.label)
      && (knownFacts[row.label] == null || row.value.replace(/\s+/g, "") !== knownFacts[row.label]?.replace(/\s+/g, "")));
    const detailFacts = (labels: string[]) => remainingDetails.filter(row => labels.includes(row.label));
    const extras = (labels: string[]) => { const rows = detailFacts(labels); return rows.length ? facts(rows.map(row => [row.label, row.value])) : null; };
    const extraDetails = remainingDetails.filter(row => !Object.prototype.hasOwnProperty.call(knownFacts, row.label));
    const heartRateFacts = !hrStatus.pending && <>{extras(["평균 심박", "Average HR", "최대 심박", "Max HR"])}{raw.heartRate}</>;
    const cadenceExtras = extras(["평균 케이던스", "Average cadence"]);
    const pedalingDetails = readable(raw.pedaling) || readable(raw.dynamics)
      ? <Disclosure title={t("analysisReading.pedalingDetails")}>{raw.pedaling}{raw.dynamics}</Disclosure> : null;
    const pedalingComparison = !estimated && personal(["cadenceVariability", "paceVariability", "muscularLoad"]);
    const cadenceFacts = !cadenceStatus.pending && <>{cadenceExtras}{raw.cadence}{pedalingDetails}{pedalingComparison}</>;
    const heartRateVisible = readable(heartRateFacts);
    const cadenceVisible = readable(cadenceFacts);
    const hasSpeed = readable(raw.exercise) || readable(raw.speedCurve);
    const hasElevation = readable(raw.exercise) && (metrics?.elevationGainM ?? 0) > 0 && !(p && analysisProps?.summary?.elevationGain != null);
    const hasTerrain = !elevationSuspect && !climbStatus.pending && (hasElevation || p?.routeLoad != null || readable(raw.climbs));
    return <GlossaryProvider scopeKey="activity-analysis-domains"><div className="activity-analysis-domains" data-testid="activity-analysis-domains">
      <Topic id="timeline" title={t("detail.analysisTopics.timeline")}>{timeline}</Topic>
      {raw.status}
      {overview.enabled && !p && isOwner && <div role={overview.loading ? "status" : undefined} className="activity-analysis-source-state">
        {note(t(overview.loading ? "overviewEvidence.loading" : overview.error ? "overviewEvidence.error" : overview.response?.status === "unavailable" ? `overviewEvidence.unavailable.${overview.response.reason}` : "overviewEvidence.missing"))}
        {!overview.loading && !(overview.response?.status === "unavailable" && overview.response.reason === "rollout_disabled") && <IconButton variant="ghost" size="sm" icon={<RefreshCw size={ICON_SIZE.sm} />} aria-label={label("retry")} title={label("retry")} onClick={overview.retry} />}
      </div>}
      <Topic id="training" testId="K22-9" title={t("detail.analysisTopics.training")}
        reference={loadReference ? <Chip>{t("analysisReading.zoneReference")}</Chip> : undefined}
        visible={loadStatus.pending || loadStatus.recalculating || !!p && (p.session.load != null || p.session.normalizedPowerW != null || p.session.intensityFactor != null || !!fitness || !!p.coachSentence || !!p.personal?.length || p.thresholdBasis === "none") || readable(raw.load) || props.storedLoad != null}>
        <ActivityAnalysisReadiness status={loadStatus} time={previousLoadTime} />
        {!loadStatus.pending && <>
          {p && !props.summaryOutside && <Stack gap="var(--space-3)">
            <Stack direction="row" wrap>{p.session.character && <Chip variant="accent">{label(`characters.${p.session.character}`)}</Chip>}{!!p.aboveUsualVolume && <Chip>{copy("aboveUsualVolume")}</Chip>}</Stack>
            {p.coachSentence && <Text as="p" variant="bodyLarge" tone="primary"><GlossaryText>{p.coachSentence}</GlossaryText></Text>}
            {p.session.classificationReason && note(p.session.classificationReason)}
            {!!p.observedEffects?.length && note(p.observedEffects.join(" · "))}
            <div className="activity-analysis-fact-cluster">
              {p.session.load != null && <Stat compact label={t("detail.acceptedLoadLabel")} value={num(p.session.load)} />}
              {power && p.session.normalizedPowerW != null && <Stat compact label="NP" value={num(p.session.normalizedPowerW)} unit="W" />}
              {power && p.session.intensityFactor != null && <Stat compact label="IF" value={p.session.intensityFactor.toFixed(2)} />}
            </div>
            {power && p.session.intensityFactor != null && <IntensityGauge value={p.session.intensityFactor} />}
            {p.session.load != null && note(`${t("detail.acceptedLoadDescription")} ${loadBasis}`)}
          </Stack>}
          {props.summaryOutside && p?.session.load != null && note(`${t("detail.acceptedLoadDescription")} ${loadBasis}`)}
          {provenance}
          {fitness && (post ? <FitnessShift prior={fitness} post={post} rowLabel={key => <GlossaryText>{fitnessName(key)}</GlossaryText>} metricName={fitnessName}
            priorCaption={`${copy("beforeLegend")} · ${form(fitness)} · ${fitness.asOf}`} postCaption={`${label("after")} · ${form(post)} · ${post.asOf}`} />
            : <>{facts((["ctl", "atl", "tsb"] as const).map(key => [fitnessName(key), num(fitness[key])]))}{note(`${form(fitness)} · ${fitness.asOf}`)}</>)}
          {!props.summaryOutside && p?.thresholdBasis === "none" && <div className="activity-analysis-comparison">{note(copy(thresholdNotice))}{isOwner && <LocalizedLink data-testid="analysis-threshold-cta" to={activityThresholdHref(p.session.discipline)}>{copy("thresholdMissingCta")}</LocalizedLink>}</div>}
          {p && !p.personal?.length && p.availability?.personal && p.availability.personal !== "available" && note(label(`personalStates.${p.availability.personal}`))}
          {personal(["sessionLoad", ...(p?.personal ?? []).filter(row => !["sessionLoad", "highIntensityExposure", "cadenceVariability", "paceVariability", "muscularLoad"].includes(row.axis)).map(row => row.axis)])}
          {currentFtp != null && note(`${t("detail.analysisTopics.ftpBasis")} ${num(currentFtp, " W")}`)}
          {!props.summaryOutside && p?.availability?.power === "estimated" && note(label("powerEstimated"))}
          {!props.summaryOutside && p?.session.ftpVerificationRequired && note(label("ftpVerificationRequired"))}
          {extras(["분석 기준 FTP", "Analysis FTP"])}
          {(readable(raw.load) || p?.fitnessScope === "integrated" || p?.sportFitnessStatus) && <Disclosure title={t("analysisReading.fitnessBasis")}>
            {p?.fitnessScope === "integrated" && note(label("fitnessDefinition"))}
            {p?.sportFitnessStatus && note(`${t("overviewSummary.sportOnly", { sport: label(`sports.${p.sportFitnessStatus.discipline}`) })} · CTL ${num(p.sportFitnessStatus.ctl)}${p.sportFitnessStatus.evidence !== "sufficient" ? ` · ${label("fitnessLimited")}` : ""}`)}
            {raw.load}
          </Disclosure>}
          {!readable(raw.load) && props.storedLoad != null && <Stat compact label={t("detail.analysisLoadLabel")} value={String(Math.round(props.storedLoad))} />}
        </>}
      </Topic>
      <Topic id="intensity" testId="K22-3" section="zones" title={t("detail.analysisTopics.intensity")}
        visible={zoneKinds.length > 0 || readable(raw.zones) || (!powerInputPending && readable(raw.bands)) || highIntensity.length > 0}>
        {zoneKinds.length > 0 && <div className="activity-analysis-zones">
          {zoneKinds.map(kind => {
            const zone = zones.find(item => item.kind === kind);
            const pending = zonePending(kind);
            const recalculating = sensorRecalculating(kind);
            const isPower = kind === "power";
            const limited = !pending && (zone?.provisional || sensorReadiness?.[kind]?.status === "partial_terminal");
            const previousTime = recalculating || !presentedZones.some(item => item.kind === kind) ? previousMetricsTime : null;
            return <section key={kind} className="activity-analysis-zone" aria-label={label(kind)}>
              <Stack direction="row" wrap align="center" gap="var(--space-2)">
                <Text as="h3" variant="bodyMedium" weight={600}>{label(kind)}</Text>
                {limited && <Chip>{t("analysisReading.zoneReference")}</Chip>}
              </Stack>
              {(pending || recalculating) && progress(t("analysisReading.zonePending"))}
              {zone && <>
                <ZoneTimeBar layout="rows" zone={zone} heading={t("overviewSummary.thisActivity")}
                  foldPowerTail={isPower && estimated}
                  workKj={isPower && context?.zoneKj ? zone.seconds.map((_, i) => context.zoneKj?.[`z${i + 1}` as keyof typeof context.zoneKj]) : undefined}
                  afterStrip={isPower && !estimated ? <PowerZoneReadings seiler={context?.seilerZones} bands={context?.criticalBands} powerSeconds={context?.powerZones?.map(row => row.seconds)} /> : undefined} />
                {zone.priorSampleCount != null && !estimated && note(`${label("samples")} ${num(zone.priorSampleCount)}${zone.baselinePercentages ? ` · ${label(`baselineScope.${zone.baselineScope ?? "sameCharacter"}`)}` : ""}${zone.historyCompleteness ? ` · ${label(`completeness.${zone.historyCompleteness}`)}` : ""}${zone.provisional ? ` · ${label("zoneProvisional")}` : ""}`)}
                {previousTime && note(t("analysisReading.zonePrevious", { time: previousTime }))}
              </>}
            </section>;
          })}
        </div>}
        {!hrInputPending && zones.some(zone => zone.kind === "heartRate") && context?.maxHr != null && note(`${t("detail.analysisTopics.hrBasis")} ${num(context.maxHr, " bpm")}`)}
        {raw.zones}
        {!estimated && !powerInputPending && personal(["highIntensityExposure"])}
        {!estimated && !powerInputPending && (!zones.some(zone => zone.kind === "power") || !criticalDistribution(context?.criticalBands, context?.powerZones?.map(row => row.seconds))) && readable(raw.bands) && <Disclosure title={t("analysisReading.thresholdDetails")}>{raw.bands}</Disclosure>}
        {highIntensity.length > 0 && <ActivityIntensityTiles key={JSON.stringify([props.intensityRoute?.id, metrics?.metricsRevision, metrics?.computedAt, isOwner])}
          tiles={highIntensity} isOwner={isOwner} activity={props.intensityRoute}
          metrics={!preview && !powerSuppressed && !powerInputPending ? metrics : null} />}
      </Topic>
      <Topic id="anaerobic" testId="K22-10" title={t("analysisReading.anaerobicReserve")}
        reference={showReserve && reserveStatus.reference ? <Chip>{t("analysisReading.zoneReference")}</Chip> : undefined}
        visible={showReserve || reserveProgress}>
        <ActivityAnalysisReadiness status={reserveStatus} time={showReserve && (reserveStatus.recalculating || readable(raw.anaerobic)) ? previousMetricsTime : null} />
        {showReserve && (readable(raw.anaerobic) ? raw.anaerobic : facts([
          [label("depletion"), num(effort?.wPrimeDepletionPct, "%")],
          [label("remaining"), num(effort?.wPrimeRemainingPct, "%")],
        ]))}
        {showReserve && note(t("detail.analysisTopics.wPrimeModel"))}
      </Topic>
      <Topic id="records" testId="K22-2" section="power" title={t("detail.analysisTopics.records")}
        reference={powerReference ? <Chip>{t("analysisReading.zoneReference")}</Chip> : undefined}
        visible={recordsPending || showPowerReadings || readable(props.powerControls) || hasSelectedPower}>
        {props.powerControls}
        {hasSelectedPower && raw.power}
        {recordsPending && progress(t("analysisReading.powerPending"))}
        {powerFromPreviousMetrics && previousMetricsTime && note(t(
          previousEstimatedAverage != null ? "reanalysis.revisionTime" : "analysisReading.zonePrevious", { time: previousMetricsTime },
        ))}
        {estimated && !powerInputPending && <>
          {powerTable}
          {previousEstimatedAverage != null && facts([[t("analysis.metric.avgPower"), num(previousEstimatedAverage, " W")]])}
          {note(t("analysisReading.estimatedPowerNoRecords"))}
        </>}
        {hasMeasuredPower && !preview && !powerInputPending && <>
        {showAveragePower
          ? facts([[t("analysis.metric.avgPower"), num(props.sharedStats.averagePower, " W")]])
          : extras(["평균 파워", "Average power"])}
        {(curveRows.length > 0 || readable(raw.powerCurve) || readable(benchmark)) && <ActivityPowerComparison inlineControls={curveRows.length > 0} benchmark={benchmark}
          current={curveRows.length > 0 ? (<OverviewPowerCurve interactiveReading rows={curveRows} recordsEvaluated={records} comparableMedian={p?.comparisonMetadata?.historyCompleteness === "complete" && curveRows.some(row => row.deltaPct != null && Number.isFinite(row.deltaPct) && (row.medianWatts ?? 0) > 0 && (row.priorSampleCount ?? 0) >= 3)} ftpW={currentFtp} />) : raw.powerCurve}
          evidence={curveRows.length > 0 ? <>
          {powerTable}
          {records && curveRows.some(row => row.allTimeBestPct != null) && note(label("bestScope"))}
          {showsPreviousBest && note(label("previousBestScope"))}
          {p?.comparisonMetadata && note(t("overviewEvidence.scope", { days: p.comparisonMetadata.windowDays, count: p.comparisonMetadata.priorSampleCount, character: label(`characters.${p.comparisonMetadata.character}`) }))}
</> : null} />}
        {readable(raw.power) && <Disclosure title={t("analysisReading.powerMetrics")}>{raw.power}</Disclosure>}
        {context?.weightKg != null && note(`${t("detail.analysisTopics.weightBasis")} ${num(context.weightKg, " kg")}`)}
        {p?.highlight && note(p.highlight.reason)}
        {(curveRows.length > 0 || p?.availability?.records) && note(label(`recordStates.${records ? p?.powerFingerprint?.length ? "evaluatedWithEvidence" : "evaluatedEmpty" : p?.availability?.records ?? "unavailable"}`))}
        {peakInspector}
        {p?.peakMoment && note([label("peakMoment"), p.peakMoment.segmentName, p.peakMoment.segmentPr ? label("segmentPr") : null, p.peakMoment.fromKm != null && p.peakMoment.toKm != null ? t("overviewEvidence.peakMomentAt", { from: capDecimals(p.peakMoment.fromKm), to: capDecimals(p.peakMoment.toKm) }) : null, `${span(p.peakMoment.durationSec)} · ${num(p.peakMoment.avgPowerW, " W")}`, p.peakMoment.avgSpeedKmh != null ? num(p.peakMoment.avgSpeedKmh, " km/h") : null, p.peakMoment.maxHr != null ? `${label("maxHrShort")} ${num(p.peakMoment.maxHr, " bpm")}` : null].filter(Boolean).join(" · "))}
        </>}
      </Topic>
      <Topic id="efficiency" testId="K22-11" title={t("detail.analysisTopics.efficiency")}
        visible={heartRateVisible || cadenceVisible || isCalculating(hrStatus) || isCalculating(cadenceStatus)}
        reference={referenceBadge(heartRateVisible && hrStatus.reference || cadenceVisible && cadenceStatus.reference)}>
        <ActivityAnalysisReadiness label={t("overlay.hr")} status={hrStatus}
          time={hrState && readable(raw.heartRate) ? previousMetricsTime : null} />
        {heartRateFacts}
        <ActivityAnalysisReadiness label={t("overlay.cadence")} status={cadenceStatus}
          time={!analysisProps?.suppressServerCadenceMetrics && (readable(raw.cadence) || readable(raw.pedaling) || readable(raw.dynamics)) ? previousMetricsTime : null} />
        {cadenceFacts}
      </Topic>
      <Topic id="energy" testId="K22-12" title={t("detail.analysisTopics.energy")} reference={referenceBadge(calorieReference || fuelReference)}>
        {(isCalculating(calorieStatus) || isCalculating(fuelStatus)) && progress(t("analysisReading.sectionPending"))}
        {(hasSavedCalories || hasFuel) && previousMetricsTime && note(t("analysisReading.zonePrevious", { time: previousMetricsTime }))}
        {!calorieOnly && <>{p?.recoveryGuidance && note(label("recoveryGuidance"))}
        {!p?.recoveryGuidance && p?.recovery?.hours != null && <Stat compact label={copy("recoveryHours")} value={num(p.recovery.hours)} unit={copy("hour")} />}
        {p?.recovery && facts([[label("recoveryLoad"), num(p.recovery.load)], [label("historicalCtl"), num(p.recovery.ctl)]])}
        {raw.recovery}</>}
        {(modelCalories != null || activityCalories != null) && facts([
          ...(activityCalories != null ? [[t("detail.analysisTopics.activityCalories"), num(activityCalories, " kcal")]] as [string, ReactNode][] : []),
          ...(modelCalories != null && num(modelCalories) !== num(activityCalories) ? [[t("detail.analysisTopics.modelCalories"), num(modelCalories, " kcal")]] as [string, ReactNode][] : []),
        ])}
        {activityCalories != null && calorieBasis && note(calorieBasis)}
        {canonicalFuel && <FuelSplitBar size="compact" fat={{ label: label("fat"), pct: energy!.fatPct!, kcal: energy!.fatKcal }} carb={{ label: label("carb"), pct: energy!.carbPct!, kcal: energy!.carbKcal }} />}
        {energy && !canonicalFuel && facts([
          ...(energy.fatPct != null ? [[label("fat"), num(energy.fatPct, "%")]] as [string, ReactNode][] : []),
          ...(energy.fatKcal != null ? [[`${label("fat")} · kcal`, num(energy.fatKcal, " kcal")]] as [string, ReactNode][] : []),
          ...(energy.carbPct != null ? [[label("carb"), num(energy.carbPct, "%")]] as [string, ReactNode][] : []),
          ...(energy.carbKcal != null ? [[`${label("carb")} · kcal`, num(energy.carbKcal, " kcal")]] as [string, ReactNode][] : []),
        ])}
        {energy?.fatGrams != null && facts([[label("fatGrams"), num(energy.fatGrams, " g")]])}
        {canonicalFuel && context?.substrate && (() => {
          const substrate = context.substrate;
          const different = [
            [t("detail.analysisTopics.metricFuelTotal"), energy?.totalKcal, substrate.totalKcal, " kcal"],
            [t("detail.analysisTopics.metricFuelFat"), energy?.fatPct, substrate.fatPct * 100, "%"],
            [t("detail.analysisTopics.metricFuelFatKcal"), energy?.fatKcal, substrate.fatKcal, " kcal"],
            [t("detail.analysisTopics.metricFuelCarb"), energy?.carbPct, (1 - substrate.fatPct) * 100, "%"],
            [t("detail.analysisTopics.metricFuelCarbKcal"), energy?.carbKcal, substrate.carbKcal, " kcal"],
          ] as const;
          const changed = different.filter(([, canonical, metric]) => canonical == null || Math.round(canonical * 10) !== Math.round(metric * 10));
          return changed.length ? <div className="activity-analysis-comparison">{note(t("detail.analysisTopics.fuelDifference"))}{facts(changed.map(([name, , metric, unit]) => [name, num(metric, unit)]))}</div> : null;
        })()}
        {!calorieOnly && !powerInputPending && <>{raw.energyFacts}{extras(["일량", "Work"])}{raw.metabolism}</>}
        {!calorieOnly && !powerInputPending && (energy || (context?.substrate?.totalKcal ?? 0) > 0) && note(t("detail.analysisTopics.energyModel"))}
      </Topic>
      <Topic id="terrain" testId="K22-13" title={t(elevationSuspect ? "overlay.speed" : "detail.analysisTopics.terrain")}
        reference={referenceBadge(hasTerrain && climbStatus.reference)}>
        {!elevationSuspect && isCalculating(climbStatus) && progress(t("analysisReading.sectionPending"))}
        {(hasSpeed || hasTerrain) && previousMetricsTime && note(t("analysisReading.zonePrevious", { time: previousMetricsTime }))}
        {raw.exercise}{raw.speedCurve}
        {hasTerrain && p?.routeLoad && facts([
          ...(p.routeLoad.terrain ? [[label("terrainLabel"), label(`terrain.${p.routeLoad.terrain}`)]] as [string, ReactNode][] : []),
          ...(p.routeLoad.climbCount != null ? [[label("climbs"), num(p.routeLoad.climbCount)]] as [string, ReactNode][] : []),
          ...(p.routeLoad.highestCategory ? [[label("category"), p.routeLoad.highestCategory]] as [string, ReactNode][] : []),
          ...(p.routeLoad.avgGradePct != null ? [[label("avgGrade"), num(p.routeLoad.avgGradePct, "%")]] as [string, ReactNode][] : []),
          ...(p.routeLoad.maxGradePct != null ? [[label("maxGrade"), num(p.routeLoad.maxGradePct, "%")]] as [string, ReactNode][] : []),
        ])}
        {hasTerrain && readable(raw.climbs) && <Disclosure title={t("analysisReading.climbDetails")}>{raw.climbs}</Disclosure>}{raw.runSplits}{readable(raw.laps) && <div data-testid="K22-4">{raw.laps}</div>}
      </Topic>
      {sensorFallback}
      {!!extraDetails.length && facts(extraDetails.map(row => [row.label, row.value]))}
      {preview && note(label("preview"))}
      {p && overview.response?.status === "available" && !!overview.response.partialReasons?.length && note(`${label("partial")} ${overview.response.partialReasons.map(reason => label(`partialReasons.${reason}`)).join(" · ")}`)}
      {p?.qualityNote && note(label("qualityNote"))}
    </div></GlossaryProvider>;
  };
  return <AnalysisTab {...(analysisProps ?? { activityId: null, isOwner, streams: { userId: "", time: [], distance: [] } })}
    serverMetrics={analysisProps ? serverMetrics : { status: "loading", metrics: null }} integratedPresentation={p} renderSections={render} />;
}
