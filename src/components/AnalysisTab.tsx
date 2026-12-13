import { isImplausibleAvgSpeed, isImplausibleMaxSpeed } from "../utils/activitySanity";
import { capDecimals } from "../utils/numberDisplay";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ActivityStreams, ActivitySummary } from "@shared/types";
import type { ActivityAnalysisSummary } from "@shared/analysis/activityAnalysisSummary";
import type { SplitRow } from "@shared/types/activity-metrics";
import { resolveObservedDistanceKm } from "@shared/training/activityDistanceEvidence";
import type { ActivityOverviewPresentation } from "@shared/types/activity-overview";
import { buildClimbTableRows, formatClimbEntryTime } from "../utils/climbMetrics";
import { formatPace as formatDisplayPace } from "../utils/units";
import { useLocale } from "../contexts/LocaleContext";
import ZoneDistributionChart from "./ZoneDistributionChart";
import PowerCurveChart from "./PowerCurveChart";
import SpeedCurveChart from "./SpeedCurveChart";
import MetabolismCard from "./MetabolismCard";
import "./analysis-tab.css";
import InfoTip from "./InfoTip";
import type { GlossaryTermId } from "../utils/termGlossary";
import { VirtualPowerBadge } from "./activity/VirtualPowerBadge";
import { Button, Chip, Text } from "../theme/components";
import { useActivityMetrics, type ActivityMetricsDoc, type UseActivityMetricsState } from "../hooks/useActivityMetrics";
import { ActivityAnalysisSignInCard } from "../features/activity/detail/ActivityDetailStates";
import RunAnalysisPanel from "./activity/RunAnalysisPanel";
import ServerMetricsBanner from "./activity/ServerMetricsBanner";
import { buildCyclingDynamicsCards, type CyclingDynamicsCardDescriptor } from "../features/activity/detail/cyclingDynamicsPresentation";
import { LocalizedLink as Link } from "./LocalizedLink";
import { FOCUS_TARGETS, thresholdSettingsHref, withFocus } from "../services/focusTarget";
import { Resolvable } from "./redesign";
import { buildClimbSegmentProposalPath } from "../features/segmentCreation/climbPromotion";
import {
  POLARIZATION_DESCRIPTION,
  criticalBands as presentCriticalBands,
  hrZoneDistribution,
  powerCurvePoints,
  speedCurvePoints,
  powerZoneDistribution,
  seilerZones as presentSeilerZones,
  wPrimeBalance as presentWPrimeBalance,
} from "../features/activity/detail/metricsPresentation";

/**
 * 활동 분석 탭 — **서버 `activity_metrics` 를 그린다. 계산하지 않는다.** (#2437)
 *
 * 이전엔 이 파일이 스트림에서 NP·TSS·존·파워커브·디커플링·TRIMP 를 22곳에서 다시 계산했고,
 * 그 사본(`src/utils/advancedMetrics.ts` 등 5개)은 서버와 본문이 갈라져 같은 활동이 화면과
 * 서버에서 다른 값을 냈다. 다른 사용자의 활동을 볼 때 서버 값을 못 읽어 재계산이 필요했던
 * 것인데, 이제 `activity_metrics` 읽기가 활동 가시성을 따르므로 그 이유가 사라졌다.
 *
 * 값이 아직 없으면(계산 중·미계산) **숫자 대신 상태**를 보인다 — 0 이나 빈 계산으로 채우지
 * 않는다. 그게 이 에픽이 없애려는 결함이다.
 */
type AccentColor = "lime" | "aqua" | "amber" | "rose" | "violet" | "ink";
const ACCENT: Record<AccentColor, string> = {
  lime: "var(--lime)",
  aqua: "var(--aqua)",
  amber: "var(--amber)",
  rose: "var(--rose)",
  violet: "var(--violet)",
  ink: "var(--ink-0)",
};

/** 임계영역 영문 라벨 → glossary 키 (calculateCriticalBands 의 고정 라벨) */
const BAND_GLOSSARY_KEY: Record<string, GlossaryTermId> = {
  "Sweet Spot": "sweetSpot",
  "VO2max": "vo2max",
  "Anaerobic": "anaerobic",
};

export interface ActivityAnalysisSections {
  status?: ReactNode; calories?: ReactNode; load?: ReactNode; power?: ReactNode; anaerobic?: ReactNode;
  dynamics?: ReactNode; pedaling?: ReactNode; heartRate?: ReactNode; bands?: ReactNode;
  cadence?: ReactNode; energyFacts?: ReactNode; recovery?: ReactNode; exercise?: ReactNode; metabolism?: ReactNode; zones?: ReactNode; bestEfforts?: ReactNode;
  powerCurve?: ReactNode; speedCurve?: ReactNode; climbs?: ReactNode; runSplits?: ReactNode; laps?: ReactNode;
  highIntensity?: { matches?: ActivityMetricsDoc["matches"]; longestZ4PlusSec?: number | null; anaerobicSec?: number; };
  context?: { seilerZones?: ReturnType<typeof presentSeilerZones>; criticalBands?: ReturnType<typeof presentCriticalBands>; ftp: number | null; weightKg: number | null; caloriesKcal: number | null; substrate: ActivityMetricsDoc["substrate"]; zoneKj: ActivityMetricsDoc["zoneKj"] | undefined; workKj: number | null | undefined; maxHr: number | null; hrZones: ReturnType<typeof hrZoneDistribution> | null; powerZones: ReturnType<typeof powerZoneDistribution> | null; powerCurve: ReturnType<typeof powerCurvePoints> };
}

interface MetricCardProps {
  label: string;
  hideUnavailable?: boolean;
  value: string | null | undefined;
  unit?: string;
  description?: string;
  color?: AccentColor;
  tone?: "default" | "good" | "warn" | "bad";
  /** 제목을 직접 눌러 여는 간단한 용어 설명. 개인화 해설 시트와 구분한다. */
  tooltip?: string;
  termId?: GlossaryTermId;
}

function MetricCard({ hideUnavailable, label, value, unit, description, color = "ink", tone, tooltip, termId }: MetricCardProps) {
  const { t } = useTranslation("termGlossary");
  if (hideUnavailable && value == null) return null;
  const baseColor = ACCENT[color];
  const accent = tone === "good" ? "var(--lime)"
    : tone === "warn" ? "var(--amber)"
    : tone === "bad" ? "var(--rose)"
    : baseColor;
  return (
    <div style={{
      padding: "var(--space-3) var(--space-4)",
      borderRadius: "var(--r-xl)",
      background: "var(--bg-2)",
      border: "1px solid var(--line-soft)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)", marginBottom: "var(--space-1-5)" }}>
        <span style={{ width: 5, height: 5, borderRadius: "50%", background: accent, flexShrink: 0 }} />
        <Text variant="label" weight={600} style={{ letterSpacing: "normal" }}>
          {tooltip ? <InfoTip title={termId ? t(`terms.${termId}.label`) : label}
            content={termId ? t(`terms.${termId}.description`) : tooltip}
            label={t("openLabel", { term: label })} termId={termId}>{label}</InfoTip> : label}
        </Text>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "var(--space-1)", lineHeight: 1 }}>
        <Text variant="dataHero" style={{ fontSize: "var(--fs-xl)", color: value != null ? accent : "var(--ink-3)", whiteSpace: "nowrap", flexShrink: 0 }}>
          {value ?? "—"}
        </Text>
        {value != null && unit && <Text variant="unit" style={{ whiteSpace: "nowrap", flexShrink: 0 }}>{unit}</Text>}
      </div>
      {description && (
        <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", marginTop: 'var(--space-1)' }}>{description}</div>
      )}
    </div>
  );
}

/** 번역된 제목도 명시한 공유 ID를 통해 같은 정의로 연결한다. */
function MetricTerm({ termId, label }: { termId: GlossaryTermId; label: string }) {
  const { t } = useTranslation("termGlossary");
  return <InfoTip title={t(`terms.${termId}.label`)} content={t(`terms.${termId}.description`)}
    label={t("openLabel", { term: label })} termId={termId}>{label}</InfoTip>;
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** 시:분:초 (시간이 0이어도 0:mm:ss로 강제) */
function formatHms(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function formatPace(secPerKm: number): string {
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

interface AnalysisTabProps {
  onSelectLap?: (lap: ActivityAnalysisSummary["laps"][number]) => void;
  canSelectLap?: (lap: ActivityAnalysisSummary["laps"][number]) => boolean;
  onSelectRunEffort?: (range: { startOffsetSec: number; endOffsetSec: number }) => void;
  onSelectRunSplit?: (split: SplitRow | null) => void;
  onViewRunSplitLocation?: () => void;
  canViewRunSplitLocation?: boolean;
  activityId?: string | null;
  /** 소유자 여부 — 설정 이동·클라임 세그먼트 생성 같은 소유자 동작에만 쓴다. 활동 단위 분석은 활동을 볼 수 있는 누구에게나 같다 (P1). */
  isOwner?: boolean;
  /** 모델과 함께 렌더할 때 같은 metrics 문서를 다시 구독하지 않는다. */
  serverMetrics?: UseActivityMetricsState;
  integratedPresentation?: ActivityOverviewPresentation;
  renderSections?: (sections: ActivityAnalysisSections) => ReactNode;
  embeddedSections?: boolean;
  overviewRecovery?: ActivityOverviewPresentation["recovery"] | null;
  /** 현재 센서 provenance가 서버 계산 입력과 달라진 채널만 서버 파생 지표를 숨긴다. */
  suppressServerPowerMetrics?: boolean;
  suppressServerHeartRateMetrics?: boolean;
  suppressServerCadenceMetrics?: boolean;
  /** 활동 시작 epoch (초 또는 밀리초). 클라임 진입 실제 현지 시각 계산에 사용. */
  startTime?: number | null;
  /** 랩·센서 표시용. 생리 지표와 분석 컨텍스트는 서버 정본만 사용한다. */
  streams: ActivityStreams;
  analysisSummary?: ActivityAnalysisSummary;
  summary?: ActivitySummary;
  sport?: "ride" | "run" | "swim" | "other";
  streamsSignInRequired?: boolean;
  /** 통합 분석 화면이 이미 스트림 로그인 안내를 표시하는 경우 중복을 숨긴다. */
  showStreamSignInPrompt?: boolean;
  onSignIn?: () => void;
  isVirtualPower?: boolean;
  virtualPowerParams?: {
    riderWeightKg: number;
    bikeWeightKg: number;
    rollingResistance: number;
    cdA: number;
  };
}

interface ServerMetricSuppression {
  power: boolean;
  heartRate: boolean;
  cadence: boolean;
}
interface SelectedSensorAverages {
  power?: number | null;
  heartRate?: number | null;
}
type FilteredActivityMetricsDoc = Omit<ActivityMetricsDoc, "workoutType" | "workoutTypeConfidence" | "zoneKj" | "lrBalance"> & {
  workoutType?: ActivityMetricsDoc["workoutType"];
  workoutTypeConfidence?: number;
  zoneKj?: ActivityMetricsDoc["zoneKj"];
  lrBalance?: ActivityMetricsDoc["lrBalance"];
};

export function filterInvalidatedServerMetrics(
  metrics: ActivityMetricsDoc | null,
  suppression: ServerMetricSuppression,
  selected: SelectedSensorAverages = {},
): FilteredActivityMetricsDoc | null {
  if (!metrics) return null;
  const filteredMetrics: FilteredActivityMetricsDoc = { ...metrics };
  if (suppression.power || suppression.heartRate) {
    delete filteredMetrics.workoutType;
    delete filteredMetrics.workoutTypeConfidence;
  }
  const cyclingMetrics = metrics.cyclingMetrics
    ? {
        ...metrics.cyclingMetrics,
        longestZ4PlusSec: suppression.power ? null : metrics.cyclingMetrics.longestZ4PlusSec,
        cadenceStdDev: suppression.cadence ? null : metrics.cyclingMetrics.cadenceStdDev,
        ...(suppression.cadence ? { coastingPct: undefined, coastingSec: undefined, longestCoastSec: undefined } : {}),
      }
    : undefined;

  if (suppression.power) {
    Object.assign(filteredMetrics, {
      avgPower: selected.power ?? null,
      maxPower: null,
      maxPower3s: null,
      np: null,
      if: null,
      tss: null,
      vi: null,
      xPower: null,
      workKj: null,
      cp: null,
      wPrime: null,
      cpR2: null,
      matches: undefined,
      zonesSec: undefined,
      powerZoneSec: [],
      seilerZoneSec: null,
      polarization: null,
      wPrimeBalance: null,
      substrate: null,
      fatMax: null,
      zoneKj: undefined,
      wPrimeMinJ: null,
      mmp: {},
      peakEfforts: undefined,
      aet: undefined,
      loadAxes: undefined,
      thresholdFlags: undefined,
      lrBalance: undefined,
      cyclingDynamics: undefined,
    });
  }
  if (suppression.heartRate) {
    Object.assign(filteredMetrics, {
      avgHr: selected.heartRate ?? null,
      maxHr: null,
      peakHr: {},
      trimp: null,
      streamTrimpTss: null,
      sufferScore: null,
      hrZoneSec: [],
      hrZoneBoundaries: null,
      aet: undefined,
      loadAxes: undefined,
    });
  }

  const decoupling = suppression.heartRate || (suppression.power && metrics.decoupling?.basis !== "speed_hr" && metrics.decoupling?.basis !== "hr_only")
    ? {
        ...metrics.decoupling,
        ef: null,
        decouplingPct: null,
        hrDriftPct: suppression.heartRate ? null : metrics.decoupling?.hrDriftPct ?? null,
      }
    : metrics.decoupling;

  return {
    ...filteredMetrics,
    sufferScore: suppression.heartRate ? null : metrics.sufferScore,
    quadrant: suppression.power || suppression.cadence ? null : metrics.quadrant,
    cyclingMetrics,
    decoupling,
    zoneKj: suppression.power ? undefined : metrics.zoneKj,
    lrBalance: suppression.power ? undefined : metrics.lrBalance,
    cyclingDynamics: suppression.power ? undefined : metrics.cyclingDynamics,
    climbs: suppression.power && Array.isArray(metrics.climbs)
      ? metrics.climbs.map((climb) => ({
          ...climb,
          avgPower: null,
          wPerKg: null,
          normalizedPower: null,
        }))
      : metrics.climbs,
    splits: suppression.heartRate && Array.isArray(metrics.splits)
      ? metrics.splits.map((split) => ({ ...split, avgHr: null }))
      : metrics.splits,
  };
}

export function calculateKjPerHour(workKj: number | null, durationSec: number): number | null {
  if (workKj == null || durationSec <= 0) return null;
  return (workKj / durationSec) * 3600;
}

function WPrimeBalChart({ series, wPrimeMaxJ, idxMin }: { series: number[]; wPrimeMaxJ: number; idxMin: number }) {
  const w = 480, h = 110;
  const n = series.length;
  if (n < 2 || wPrimeMaxJ <= 0) return null;
  const sx = (i: number) => (i / (n - 1)) * w;
  const sy = (v: number) => h - (Math.max(0, Math.min(v, wPrimeMaxJ)) / wPrimeMaxJ) * h;
  const line = series.map((v, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)} ${sy(v).toFixed(1)}`).join(" ");
  const area = `M0 ${h} ` + series.map((v, i) => `L${sx(i).toFixed(1)} ${sy(v).toFixed(1)}`).join(" ") + ` L${w} ${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: 110, display: "block" }} preserveAspectRatio="none">
      {[0.25, 0.5, 0.75].map((p) => <line key={p} x1="0" x2={w} y1={h * p} y2={h * p} stroke="var(--grid-soft)" />)}
      <path d={area} fill="var(--amber)" opacity="0.15" />
      <path d={line} stroke="var(--amber)" strokeWidth="1.5" fill="none" />
      <circle cx={sx(idxMin)} cy={sy(series[idxMin]!)} r="3.5" fill="var(--rose)" />
    </svg>
  );
}

export default function AnalysisTab({
  activityId, isOwner = false, serverMetrics: suppliedServerMetrics, integratedPresentation, renderSections, embeddedSections = false, overviewRecovery = null, startTime, streams, analysisSummary, summary, sport, isVirtualPower, virtualPowerParams,
  onSelectLap, canSelectLap, onSelectRunEffort, onSelectRunSplit, onViewRunSplitLocation, canViewRunSplitLocation,
  streamsSignInRequired = false, showStreamSignInPrompt = true, onSignIn,
  suppressServerPowerMetrics = false, suppressServerHeartRateMetrics = false, suppressServerCadenceMetrics = false,
}: AnalysisTabProps) {
  // 소유자는 정본(`activity_metrics`), 뷰어는 공개 projection(`activity_metrics_public`) 을 읽는다.
  // rules 는 정본을 owner 로 제한하므로 리터럴 true 를 넘기면 뷰어는 permission-denied 끝에
  // 영원히 "없음" 을 본다 — 훅이 소유 여부로 컬렉션을 고른다.
  const ownServerMetrics = useActivityMetrics(suppliedServerMetrics === undefined ? activityId ?? null : null, isOwner);
  const serverMetrics = suppliedServerMetrics ?? ownServerMetrics;
  // 스트림 센서 후보가 신뢰 게이트에서 거부된 채널의 서버 지표는 숨긴다 — 리터럴 false 로 두면 이 억제가 사라진다.
  const sm = useMemo(() => filterInvalidatedServerMetrics(serverMetrics.metrics, {
    power: suppressServerPowerMetrics, heartRate: suppressServerHeartRateMetrics, cadence: suppressServerCadenceMetrics,
  }, {
    power: summary?.averagePower ?? null,
    heartRate: summary?.averageHeartRate ?? null,
  }), [serverMetrics.metrics, suppressServerPowerMetrics, suppressServerHeartRateMetrics, suppressServerCadenceMetrics, summary?.averageHeartRate, summary?.averagePower]);
  const visibleServerMetrics = (serverMetrics.metrics && sm
    ? { ...serverMetrics, metrics: sm }
    : serverMetrics) as UseActivityMetricsState;
  const { t } = useTranslation("activity");
  const { units, locale } = useLocale();
  const M_PER_MI = 1609.344;
  const M_PER_FT = 0.3048;
  const distVal = (km: number) => units === 'imperial' ? (km * 1000 / M_PER_MI).toFixed(2) : km.toFixed(2);
  const distUnit = units === 'imperial' ? 'mi' : 'km';
  const speedVal = (kph: number) => units === 'imperial' ? (kph * 1000 / M_PER_MI).toFixed(1) : kph.toFixed(1);
  const speedUnit = units === 'imperial' ? 'mph' : 'km/h';
  const elevValRound = (m: number) => units === 'imperial' ? Math.round(m / M_PER_FT) : Math.round(m);
  const elevUnit = units === 'imperial' ? 'ft' : 'm';

  // ── 서버 값을 화면 변수로. 계산은 없다 — 이름은 이전 JSX 가 쓰던 것을 유지한다.
  // 계산에 쓰인 컨텍스트는 서버 스냅샷이 정본이다. 프로필 현재값과 다르면(FTP 갱신 뒤) 그
  // 차이가 화면에 드러나야 한다 — 프로필로 덮으면 IF 와 FTP 가 서로 다른 값에서 나온다.
  const ftp = sm?.contextSnapshot?.ftp ?? null;
  const hasFtp = ftp != null && ftp > 0;
  const maxHr = sm?.contextSnapshot?.maxHr ?? sm?.hrZoneBoundaries?.referenceBpm ?? null;
  const hasMaxHr = maxHr != null;
  const weightKg = sm?.contextSnapshot?.weightKg ?? null;
  const hasPower = sm != null && (sm.np != null || sm.avgPower != null);
  const hasHr = sm != null && sm.avgHr != null;
  const hrContextMissing = hasHr && !hasMaxHr;
  // 스트림이 없으면 주인만 연동(Strava·FIT 가져오기) 화면으로 — 남의 활동은 글자 그대로.
  const noStreamsResolve = isOwner ? { to: "/settings/connections" } : undefined;
  const hrZonesEmptyDescription = t(hrContextMissing ? "overviewEvidence.hrContextMissing" : "analysis.empty.hrZonesDesc");
  const np = sm?.np ?? null;
  const ifactor = sm?.if ?? null;
  const tss = sm?.tss ?? null;
  const vi = sm?.vi ?? null;
  const xPower = sm?.xPower ?? null;
  // 최대 파워는 3초 창 — 1초 최대는 스파이크에 취약하다. 서버가 3초를 못 냈으면 1초로.
  const powerStats = { avg: sm?.avgPower ?? null, max: sm?.maxPower3s ?? sm?.maxPower ?? null };
  const workKj = sm && hasPower ? sm.workKj : null;
  const durationSec = sm?.durationSec ?? 0;
  const powerDurationSec = sm?.movingTimeSec ?? sm?.durationSec ?? 0;
  const kjPerHr = calculateKjPerHour(workKj, powerDurationSec);
  const hrStats = { avg: sm?.avgHr ?? null, max: sm?.maxHr ?? null };
  const hrDrift = sm?.decoupling?.hrDriftPct ?? null;
  const ef = sm?.decoupling?.ef ?? null;
  const decoupling = sm?.decoupling?.decouplingPct ?? null;
  const speedBasedDecoupling = sm?.decoupling?.basis === "speed_hr";
  const hasSpeedHrDecoupling = speedBasedDecoupling && finiteSavedMetric(decoupling);
  const trimp = sm?.trimp ?? null;
  const recovery = overviewRecovery;
  const cadenceStats = { avg: sm?.avgCadence ?? null, max: sm?.maxCadence ?? null };
  // 상세 분석은 제공자 summary 사본이 아니라 ETL 정본을 표시한다.
  const validateSpeed = renderSections || sport === "ride";
  const speed = {
    avgKph: validateSpeed && isImplausibleAvgSpeed(sm?.avgSpeedKph) ? null : sm?.avgSpeedKph ?? null,
    maxKph: validateSpeed && isImplausibleMaxSpeed(sm?.maxSpeedKph) ? null : sm?.maxSpeedKph ?? null,
  };
  const hasStoredRideSpeed = sport === "ride" && finiteSavedMetric(speed.maxKph) && speed.maxKph > 0
    && sm?.inputPending !== true && sm?.inputCoverage !== "pending";
  const distanceKm = sm ? resolveObservedDistanceKm(sm, summary?.distance) : null;
  const elevGain = sm?.elevationGainM ?? null;
  const showElevationGain = !(renderSections && sm?.sectionReadiness?.sections?.climb?.status === "pending")
    && !integratedPresentation?.routeLoad?.elevationSuspect && !(integratedPresentation && summary?.elevationGain != null);
  const hrZones = useMemo(() => (sm && hasHr ? hrZoneDistribution(sm) : null), [sm, hasHr]);
  const powerZones = useMemo(() => (sm && hasPower ? powerZoneDistribution(sm) : null), [sm, hasPower]);
  const seilerZones = useMemo(() => (sm && hasPower && sport !== "run" && sport !== "swim" ? presentSeilerZones(sm) : null), [sm, hasPower, sport]);
  const polarization = sm?.polarization ?? null;
  const criticalBands = useMemo(() => (sm && hasPower ? presentCriticalBands(sm) : null), [sm, hasPower]);
  const powerCurve = useMemo(() => (sm && hasPower ? powerCurvePoints(sm) : []), [sm, hasPower]);
  // 속도 커브는 파워와 무관하다 — 파워계 없는 라이더에게 이것이 유일한 노력 축이다.
  const speedCurve = useMemo(() => (sm ? speedCurvePoints(sm) : []), [sm]);
  const matches = sm && hasPower && sm.matches
    ? { count: sm.matches.count, totalSeconds: sm.matches.totalSec, peakPower: sm.matches.peakW ?? null, longestSeconds: sm.matches.longestSec ?? 0, longestAvgPower: sm.matches.longestW || null }
    : null;
  const estimatedPower = isVirtualPower || sm?.isVirtualPower === true || integratedPresentation?.availability?.power === "estimated" || integratedPresentation?.session.loadSource === "estimated_power";
  const cp = sm && hasPower && !estimatedPower && sm.cp != null && sm.wPrime != null
    ? { cp: sm.cp, wPrime: sm.wPrime, rSquared: sm.cpR2 ?? null }
    : null;
  const wbal = useMemo(() => (sm && cp ? presentWPrimeBalance(sm) : null), [sm, cp]);
  // 서버 클라임만 쓴다 — 클라이언트 검출 폴백은 없다(빈 배열).
  const climbRows = useMemo(() => buildClimbTableRows(sm?.climbs, [], {
    distance: streams.distance,
    time: streams.time,
    activityStartTime: startTime,
    elapsedDurationSec: summary?.elapsedTimeMillis != null
      ? summary.elapsedTimeMillis / 1000
      : summary?.ridingTimeMillis != null ? summary.ridingTimeMillis / 1000 : null,
    routeOffsetSec: streams.device_temperature?.routeOffsetSec,
    routeRecordStartTimeMs: streams.device_temperature?.startTimeMs,
  }), [sm?.climbs, startTime, summary?.elapsedTimeMillis, summary?.ridingTimeMillis, streams.device_temperature?.routeOffsetSec, streams.device_temperature?.startTimeMs, streams.distance, streams.time]);
  const runSplits = useMemo(() => (sport === "run" ? (sm?.splits ?? []).map((s) => ({
    km: s.km,
    paceSecPerKm: s.paceSec,
    gapSecPerKm: s.gapSec,
    avgHr: s.avgHr,
    avgCadence: s.avgCadence ?? null,
    elevationGain: s.elevGain,
    elevationLoss: s.elevLoss ?? null,
  })) : []), [sm?.splits, sport]);
  const overallGap = sport === "run" ? sm?.runMetrics?.gapAvgSec ?? null : null;
  const peakKey = [5, 60, 300, 1200, 3600];
  const peakRows = useMemo(() => peakKey.map((d) => {
    const pt = powerCurve.find((p) => p.durationSeconds === d);
    return { duration: d, watts: pt?.maxPower ?? null, wkg: pt && weightKg ? pt.maxPower / weightKg : null };
  }), [powerCurve, weightKg]);
  // 기질(지방/탄수) 카드는 아직 원시 파워로 웹이 적분한다 — 서버 정본 이전 대상(남은 항목).
  const laps = analysisSummary?.laps ?? streams.laps;
  const caloriesKcal = sm?.caloriesKcal ?? (analysisSummary ? analysisSummary.caloriesFallbackKcal : streams.calories);

  // 파워 존 뷰 토글: Coggan 7존 ↔ Seiler 3존
  const [powerZoneView, setPowerZoneView] = useState<"coggan" | "seiler">("coggan");
  const cyclingDynamicsCards = buildCyclingDynamicsCards({
    cyclingDynamics: sm?.cyclingDynamics,
    lrBalance: sm?.lrBalance,
  });

  const cyclingDynamicsDescription = (card: CyclingDynamicsCardDescriptor): string => {
    switch (card.kind) {
      case "balance": return t("analysis.metric.pedalBalanceDesc", { value: card.detailValue });
      case "torqueEffectiveness": return t("analysis.metric.torqueEffectivenessDesc");
      case "pedalSmoothness": return card.detailValue
        ? t("analysis.metric.pedalSmoothnessCombined", { value: card.detailValue })
        : t("analysis.metric.pedalSmoothnessDesc");
      case "platformCenterOffset": return t("analysis.metric.platformCenterOffsetDesc");
      case "powerPhaseLeft":
      case "powerPhaseRight": {
        const [arc, peak] = card.detailValue?.split("|") ?? [];
        return peak
          ? t("analysis.metric.powerPhasePeakDesc", { arc, peak })
          : t("analysis.metric.powerPhaseDesc", { arc });
      }
      case "coverage": {
        const [samples, source] = card.detailValue?.split("|") ?? [];
        return t("analysis.metric.dynamicsCoverageDesc", {
          samples,
          source: source === "session" ? t("analysis.metric.dynamicsSourceSession") : t("analysis.metric.dynamicsSourceRecords"),
        });
      }
    }
  };

  const cyclingDynamicsLabel = (card: CyclingDynamicsCardDescriptor): string => {
    switch (card.kind) {
      case "balance": return t("analysis.metric.pedalBalance");
      case "torqueEffectiveness": return t("analysis.metric.torqueEffectiveness");
      case "pedalSmoothness": return t("analysis.metric.pedalSmoothness");
      case "platformCenterOffset": return t("analysis.metric.platformCenterOffset");
      case "powerPhaseLeft": return t("analysis.metric.powerPhaseLeft");
      case "powerPhaseRight": return t("analysis.metric.powerPhaseRight");
      case "coverage": return t("analysis.metric.dynamicsCoverage");
    }
  };

  const cyclingDynamicsGlossary = (card: CyclingDynamicsCardDescriptor): string => {
    switch (card.kind) {
      case "balance": return t("analysis.glossary.pedalBalance");
      case "torqueEffectiveness": return t("analysis.glossary.torqueEffectiveness");
      case "pedalSmoothness": return t("analysis.glossary.pedalSmoothness");
      case "platformCenterOffset": return t("analysis.glossary.platformCenterOffset");
      case "powerPhaseLeft":
      case "powerPhaseRight": return t("analysis.glossary.powerPhase");
      case "coverage": return t("analysis.glossary.dynamicsCoverage");
    }
  };

  // 러닝은 파워·심박이 없어도 보여줄 분석이 있다 — 스플릿·GAP·페이스 편차는 GPS 만으로 나온다.
  // 이 조건을 빼면 센서 없이 달리는 가장 흔한 구성에서 러닝 분석 전체가 unreachable 이 된다
  // (스플릿 16개를 계산해두고 "스트림이 없다" 고 답하던 상태).
  const hasRunAnalysis = sport === "run" && (
    runSplits.length > 0
    || overallGap != null
    || sm?.runMetrics?.paceStdDevSec != null
    || sm?.runMetrics?.minPaceSecPerKm != null
  );

  const cyclingDynamicsSection = cyclingDynamicsCards.length > 0 && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.cyclingDynamics")}</h3>
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {cyclingDynamicsCards.map((card) => (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections}
                key={card.kind}
                color={card.kind === "balance" ? "aqua" : card.kind === "coverage" ? "ink" : "violet"}
                label={cyclingDynamicsLabel(card)}
                value={card.value}
                unit={card.unit}
                description={cyclingDynamicsDescription(card)}
                tooltip={cyclingDynamicsGlossary(card)}
              />
            ))}
          </div>
        </div>
      );

  if (sport === "run" && sm) {
    return <div className="activity-analysis-content space-y-6"><ServerMetricsBanner state={visibleServerMetrics} suppressPowerMetrics suppressHeartRateMetrics showStatusWithoutMetrics /><RunAnalysisPanel embeddedSections={embeddedSections} effortFacts={streams.runningBestEffortsFacts} onSelectEffort={onSelectRunEffort} effortsReady={visibleServerMetrics.status === "ready"} previousAnalysis={visibleServerMetrics.status === "stale"} metrics={sm as ActivityMetricsDoc} summary={summary} suppressCadence={suppressServerCadenceMetrics} onSelectSplit={onSelectRunSplit} onViewSplitLocation={onViewRunSplitLocation} canViewSplitLocation={canViewRunSplitLocation} />{laps && laps.length > 0 && <AnalysisLapTable laps={laps} ftp={ftp} sport={sport} onSelectLap={onSelectLap} canSelectLap={canSelectLap} />}</div>;
  }

  const integratedPower = integratedPresentation?.session.discipline === "bike" && !suppressServerPowerMetrics ? integratedPresentation : undefined;

  const summaryFuel = integratedPower?.energy;
  const substrate = sm?.substrate;
  const fuelSplitCovered = summaryFuel?.fatPct != null && summaryFuel.carbPct != null && substrate != null
    && Math.round(summaryFuel.fatPct * 10) === Math.round(substrate.fatPct * 1000)
    && Math.round(summaryFuel.carbPct * 10) === Math.round((1 - substrate.fatPct) * 1000)
    && summaryFuel.fatKcal === substrate.fatKcal && summaryFuel.carbKcal === substrate.carbKcal
    && summaryFuel.totalKcal === substrate.totalKcal;
  const presentedHrZone = !suppressServerHeartRateMetrics ? integratedPresentation?.zones?.find(zone => zone.kind === "heartRate") : undefined;
  const hrZoneCovered = !!presentedHrZone?.seconds.length && presentedHrZone.seconds.length === hrZones?.length
    && hrZones.every((zone, index) => zone.seconds === presentedHrZone.seconds[index]);
  const powerStatsVisible = !integratedPresentation || [
    (sport === "ride" || sport === "run") && summary?.averagePower != null ? null : powerStats.avg,
    powerStats.max,
    integratedPower?.session.normalizedPowerW != null ? null : np,
    xPower, vi,
    weightKg ? powerStats.avg : null,
    weightKg ? np : null,
  ].some(value => value != null);
  const supplementalPowerCurve = !integratedPower?.powerFingerprint?.length ? powerCurve : powerCurve.filter(point => !integratedPower.powerFingerprint!.some(row => {
    const match = /^(\d+)([smh])$/.exec(row.duration);
    return match && Number(match[1]) * (match[2] === "h" ? 3600 : match[2] === "m" ? 60 : 1) === point.durationSeconds;
  }));

  const hasIndependentPedaling = [sm?.cyclingMetrics?.cadenceStdDev, sm?.cyclingMetrics?.coastingSec, sm?.cyclingMetrics?.longestCoastSec].some(value => typeof value === "number" && Number.isFinite(value));
  if (!renderSections && !hasPower && !hasHr && !hasIndependentPedaling && cyclingDynamicsCards.length === 0 && !hasRunAnalysis
    && !hasStoredRideSpeed && !hasSpeedHrDecoupling && !laps?.length && caloriesKcal == null && climbRows.length === 0) {
    // 서버 분석 문서가 아직 없거나 로딩 중이면 "스트림 없음" 이 아니다 — 모름을 없음으로 그리지 않는다.
    // kill switch — 서버가 이 면을 껐다. 빈 화면으로 두면 "데이터가 없다" 로 읽힌다.
    if (serverMetrics.status === "disabled") {
      return (
        <div className="rounded-[var(--r-lg)] border border-dashed px-4 py-8 text-center" style={{ background: 'var(--bg-1)', borderColor: 'var(--line-soft)' }} data-testid="analysis-disabled">
          <div className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-1)' }}>{t("analysis.empty.pausedTitle")}</div>
          <div className="text-[length:var(--fs-xs)] mt-1" style={{ color: 'var(--ink-3)' }}>{t("analysis.empty.pausedDesc")}</div>
        </div>
      );
    }
    if (serverMetrics.status === "loading") {
      return (
        <div className="rounded-[var(--r-lg)] border border-dashed px-4 py-8 text-center" style={{ background: 'var(--bg-1)', borderColor: 'var(--line-soft)' }} data-testid="analysis-loading">
          <div className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-1)' }}>{t("analysis.empty.computingTitle")}</div>
          <div className="text-[length:var(--fs-xs)] mt-1" style={{ color: 'var(--ink-3)' }}>{t("analysis.empty.computingDesc")}</div>
        </div>
      );
    }
    if (streamsSignInRequired) return showStreamSignInPrompt ? <ActivityAnalysisSignInCard onSignIn={onSignIn} /> : null;
    if (serverMetrics.status === "missing") {
      return (
        <div className="rounded-[var(--r-lg)] border border-dashed px-4 py-8 text-center" style={{ background: 'var(--bg-1)', borderColor: 'var(--line-soft)' }} data-testid="analysis-missing">
          <div className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-1)' }}>{t("analysis.empty.noServerMetricsTitle")}</div>
          <div className="text-[length:var(--fs-xs)] mt-1" style={{ color: 'var(--ink-3)' }}>{t("analysis.empty.noServerMetricsDesc")}</div>
        </div>
      );
    }
    return (
      <div className="rounded-[var(--r-lg)] border border-dashed px-4 py-8 text-center" style={{ background: 'var(--bg-1)', borderColor: 'var(--line-soft)' }}>
        <div className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-1)' }}>
          <Resolvable resolve={noStreamsResolve}>{t("analysis.empty.noStreamsTitle")}</Resolvable>
        </div>
        <div className="mx-auto mt-1 max-w-[420px] text-[length:var(--fs-xs)] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
          <Resolvable resolve={noStreamsResolve}>{t("analysis.noData")}</Resolvable>
        </div>
      </div>
    );
  }

  // 디커플링 톤 (5% 미만 우수, 5-10% 보통, 10%+ 드리프트)
  const decoupTone = decoupling == null ? "default"
    : decoupling < 5 ? "good" : decoupling < 10 ? "warn" : "bad";

  const hasLongestPedalingEffort = !renderSections && hasPower && finiteSavedMetric(sm?.cyclingMetrics?.longestZ4PlusSec);
  const showPowerDerivedDetails = hasPower && (!renderSections || !estimatedPower);
  const hasPedalingMetrics = finiteSavedMetric(sm?.cyclingMetrics?.cadenceStdDev) || showPowerDerivedDetails && !!sm?.quadrant
    || hasLongestPedalingEffort || finiteSavedMetric(sm?.cyclingMetrics?.coastingSec) || finiteSavedMetric(sm?.cyclingMetrics?.longestCoastSec);
  const assembledZones = hasHr && sm?.sectionReadiness?.sections?.heartRate?.status !== "pending"
    && !presentedHrZone?.seconds.some(seconds => seconds > 0) && !hrZones?.some(zone => zone.seconds > 0) && (
    <div role="region" aria-label={t("analysis.zones.hr")}>
      <Text as="p" variant="bodySmall" tone="secondary">
        <Resolvable resolve={hrContextMissing && isOwner ? { to: thresholdSettingsHref("bike", FOCUS_TARGETS.maxHr) } : undefined}>
          {hrContextMissing ? t(isOwner ? "analysisReading.hrZonesLockedOwner" : "analysisReading.hrZonesLockedOther") : hrZonesEmptyDescription}
        </Resolvable>
      </Text>
    </div>
  );
  const sections: ActivityAnalysisSections = {
    status: <>
      {/* Phase A.7: 서버 메트릭 배너 (있으면 표시) */}
      <ServerMetricsBanner
        state={visibleServerMetrics}
        showStatusWithoutMetrics={hasIndependentPedaling || cyclingDynamicsCards.length > 0
          || (!analysisSummary && !streams.time?.length && (hasHr || hasPower || hasStoredRideSpeed || hasSpeedHrDecoupling))}
        suppressPowerMetrics={suppressServerPowerMetrics || serverMetrics.metrics?.avgPower != null}
        suppressHeartRateMetrics={suppressServerHeartRateMetrics || serverMetrics.metrics?.avgHr != null}
      />

      {/* FTP/maxHR 기본값 경고 */}
      {hasPower && !hasFtp && (
        <div className="rounded-[var(--r-lg)] px-4 py-2.5 text-[length:var(--fs-xs)]" style={{ background: 'color-mix(in srgb, var(--amber) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--amber) 30%, transparent)', color: 'var(--amber)' }}>
          {/* 주인이 누르면 FTP 칸으로 — 저장하면 과거 분석에도 다시 반영된다. 남에게는 해결 경로가 없어 글자 그대로. */}
          <Resolvable resolve={isOwner ? { to: thresholdSettingsHref("bike", FOCUS_TARGETS.ftp) } : undefined}>{t("overviewEvidence.ftpMissing")}</Resolvable>
        </div>
      )}
      {!renderSections && hrContextMissing && (
        <div className="rounded-[var(--r-lg)] px-4 py-2.5 text-[length:var(--fs-xs)]" style={{ background: 'color-mix(in srgb, var(--amber) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--amber) 30%, transparent)', color: 'var(--amber)' }}>
          <Resolvable resolve={isOwner ? { to: thresholdSettingsHref(sport === "run" || sport === "swim" ? sport : "bike", FOCUS_TARGETS.maxHr) } : undefined}>{t("overviewEvidence.hrContextMissing")}</Resolvable>
        </div>
      )}

    </>,
    load: renderSections && ![tss, np, ifactor, trimp, sm?.sufferScore, durationSec > 0 ? durationSec : null].some(value => value != null) ? null : <>
      {/* 부하 (Load) — intervals.icu 스타일 핵심 지표 */}
      <div>
        <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t(renderSections ? "detail.analysisTopics.storedMetrics" : "analysis.section.load")}</h3>
        {sm && <Text as="p" variant="bodySmall" tone="secondary" style={{ marginBottom: "var(--space-4)" }}>{t("detail.analysisMetricSource")}</Text>}
        <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
          <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("detail.analysisLoadLabel")} value={tss?.toFixed(0)} description={t("detail.analysisLoadDescription")} termId="tss" tooltip={t("analysis.glossary.tss")} />
          {renderSections && integratedPower?.session.normalizedPowerW == null && np != null && <MetricCard hideUnavailable color="violet" label="NP" value={Math.round(np).toString()} unit="W" termId="np" />}
          {(integratedPower?.session.intensityFactor == null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label="IF" value={ifactor?.toFixed(2)} description={hasFtp ? t("analysis.metric.ifDesc", { ftp }) : t("overviewEvidence.ftpMissing")} termId="if" tooltip={t("analysis.glossary.if")} />}
          <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label="TRIMP" value={trimp != null ? Math.round(trimp).toString() : null} description={t("analysis.metric.trimpDesc")} termId="trimp" tooltip={t("analysis.glossary.trimp")} />
          {sm?.sufferScore != null && (
            <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label={t("analysis.metric.sufferScore")} value={Math.round(sm.sufferScore).toString()} description={t("analysis.metric.sufferScoreDesc")} tooltip={t("analysis.glossary.sufferScore")} />
          )}
          <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.duration")} value={durationSec > 0 ? formatHms(durationSec) : null} description={t("analysis.metric.durationDesc")} tooltip={t("analysis.glossary.duration")} />
        </div>
      </div>

    </>,
    power: (hasPower && powerStatsVisible && (!renderSections || !estimatedPower || suppressServerPowerMetrics) && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <h3 className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.power")}</h3>
            {isVirtualPower && <VirtualPowerBadge params={virtualPowerParams} resolve={isOwner ? { to: withFocus("/settings/device", FOCUS_TARGETS.virtualPower) } : undefined} />}
          </div>
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {!(integratedPresentation && (sport === "ride" || sport === "run") && summary?.averagePower != null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.avgPower")} value={powerStats.avg != null ? Math.round(powerStats.avg).toString() : null} unit="W" tooltip={t("analysis.glossary.avgPower")} />}
            <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.maxPower")} value={powerStats.max != null ? Math.round(powerStats.max).toString() : null} unit="W" description={t("analysis.metric.maxPowerDesc")} tooltip={t("analysis.glossary.maxPower")} />
            {!renderSections && (integratedPower?.session.normalizedPowerW == null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label="NP" value={np != null ? Math.round(np).toString() : null} unit="W" description={t("analysis.metric.npDesc")} termId="np" tooltip={t("analysis.glossary.np")} />}
            {!renderSections && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label="xPower" value={xPower != null ? Math.round(xPower).toString() : null} unit="W" description={t("analysis.metric.xPowerDesc")} termId="xpower" tooltip={t("analysis.glossary.xpower")} />}
            <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="amber" label="VI" value={vi?.toFixed(2)} description={t("analysis.metric.viDesc")} termId="vi" tooltip={t("analysis.glossary.vi")} />
            {weightKg && (
              <>
                <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.wkgAvg")} value={powerStats.avg != null ? (powerStats.avg / weightKg).toFixed(2) : null} unit="W/kg" tooltip={t("analysis.glossary.wkgAvg")} />
                <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("analysis.metric.wkgNp")} value={np != null ? (np / weightKg).toFixed(2) : null} unit="W/kg" tooltip={t("analysis.glossary.wkgNp")} />
              </>
            )}
          </div>
        </div>
      )),
    highIntensity: renderSections && hasPower && hasFtp ? { matches: sm?.matches, longestZ4PlusSec: sm?.cyclingMetrics?.longestZ4PlusSec, anaerobicSec: sm?.zonesSec?.anaerobic } : undefined,
    anaerobic: (hasPower && (cp || (!renderSections && matches && matches.count > 0)) && (
        <div>
          {!renderSections && <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.criticalPower")}</h3>}
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {cp && (
              <>
                <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("analysis.metric.cp")} value={Math.round(cp.cp).toString()} unit="W" description={cp.rSquared != null ? t("analysis.metric.cpDesc", { value: cp.rSquared.toFixed(2) }) : undefined} termId="cp" tooltip={t("analysis.glossary.cp")} />
                <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="amber" label={t("analysis.metric.wPrime")} value={Math.round(cp.wPrime / 1000).toString()} unit="kJ" description={t("analysis.metric.wPrimeDesc")} termId="wprime" tooltip={t("analysis.glossary.wprime")} />
              </>
            )}
            {!renderSections && matches && matches.count > 0 && (
              <>
                {(integratedPower?.thresholdWork?.matchesCount == null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label={t("analysis.metric.matches")} value={matches.count.toString()} unit={t("analysis.metric.matchesUnit")} description={t("analysis.metric.matchesDesc", { ftp })} tooltip={t("analysis.glossary.matches")} />}
                {(integratedPower?.thresholdWork?.matchesTotalSec == null || integratedPower.thresholdWork.matchesCount == null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label={t("analysis.metric.matchesTime")} value={formatDuration(matches.totalSeconds)} description={matches.peakPower != null ? t("overviewEvidence.peakPower", { value: Math.round(matches.peakPower) }) : undefined} tooltip={t("analysis.glossary.matchesTime")} />}
                <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label={t("analysis.metric.longestMatch")} value={matches.longestSeconds > 0 ? formatDuration(matches.longestSeconds) : null} description={matches.longestAvgPower != null ? `${Math.round(matches.longestAvgPower)}W` : undefined} tooltip={t("analysis.glossary.longestMatch")} />
              </>
            )}
          </div>

          {wbal && cp && (
            <div className="mt-4">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[length:var(--fs-xs)] font-medium" style={{ color: 'var(--ink-2)' }}><MetricTerm termId="wprimeBal" label={t("analysis.metric.wPrimeBal")} /></span>
                </div>
                <span className="text-[length:var(--fs-xs)] tabular-nums" style={{ color: 'var(--rose)' }}>
                  {t("analysis.metric.wPrimeBalMin", { pct: Math.round((wbal.minJ / cp.wPrime) * 100) })}
                </span>
              </div>
              <WPrimeBalChart series={wbal.series} wPrimeMaxJ={cp.wPrime} idxMin={wbal.idxMin} />
            </div>
          )}
        </div>
      )),
    dynamics: (cyclingDynamicsSection),
    pedaling: hasPedalingMetrics && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.pedalQuality")}</h3>
          {showPowerDerivedDetails && sm?.quadrant && (
            <div className="grid grid-cols-2 gap-3">
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="amber" label={t("analysis.metric.q4")} value={Math.round(sm.quadrant.q4Pct).toString()} unit="%" description={t("analysis.metric.q4Desc")} tooltip={t("analysis.glossary.quadrant")} />
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.q1")} value={Math.round(sm.quadrant.q1Pct).toString()} unit="%" description={t("analysis.metric.q1Desc")} tooltip={t("analysis.glossary.quadrant")} />
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="ink" label={t("analysis.metric.q3")} value={Math.round(sm.quadrant.q3Pct).toString()} unit="%" description={t("analysis.metric.q3Desc")} tooltip={t("analysis.glossary.quadrant")} />
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.q2")} value={Math.round(sm.quadrant.q2Pct).toString()} unit="%" description={t("analysis.metric.q2Desc")} tooltip={t("analysis.glossary.quadrant")} />
            </div>
          )}
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {!renderSections && hasPower && sm?.cyclingMetrics?.longestZ4PlusSec != null && sm.cyclingMetrics.longestZ4PlusSec >= 0 && integratedPower?.thresholdWork?.longestZ4PlusSec == null && (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="amber" label={t("analysis.metric.longestZ4")} value={formatDuration(sm.cyclingMetrics.longestZ4PlusSec)} description={t("analysis.metric.longestZ4Desc")} tooltip={t("analysis.glossary.longestZ4")} />
            )}
            {finiteSavedMetric(sm?.cyclingMetrics?.cadenceStdDev) && (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("analysis.metric.cadenceConsistency")} value={sm.cyclingMetrics.cadenceStdDev.toFixed(0)} unit="rpm σ" description={t("analysis.metric.cadenceConsistencyDesc")} tooltip={t("analysis.glossary.cadenceConsistency")} />
            )}
            {finiteSavedMetric(sm?.cyclingMetrics?.longestCoastSec) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.longestCoast")} value={formatDuration(sm.cyclingMetrics.longestCoastSec)} tooltip={t("analysis.glossary.coasting")} />}
            {finiteSavedMetric(sm?.cyclingMetrics?.coastingSec) && !finiteSavedMetric(sm.cyclingMetrics.coastingPct) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.coastingTime")} value={formatDuration(sm.cyclingMetrics.coastingSec)} tooltip={t("analysis.glossary.coasting")} />}
            {finiteSavedMetric(sm?.cyclingMetrics?.coastingPct) && finiteSavedMetric(sm.cyclingMetrics.coastingSec) && (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.coasting")} value={Math.round(sm.cyclingMetrics.coastingPct).toString()} unit="%" description={t("analysis.metric.coastingDesc", { duration: formatDuration(sm.cyclingMetrics.coastingSec) })} tooltip={t("analysis.glossary.coasting")} />
            )}
          </div>
        </div>
      ),
    heartRate: ((hasHr || hasSpeedHrDecoupling) && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.hr")}</h3>
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {(renderSections || !(integratedPresentation && summary?.averageHeartRate != null)) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label={t("analysis.metric.avgHr")} value={hrStats.avg != null ? Math.round(hrStats.avg).toString() : null} unit="bpm" tooltip={t("analysis.glossary.avgHr")} />}
            {(renderSections || !(integratedPresentation && summary?.maxHeartRate != null)) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="rose" label={t("analysis.metric.maxHr")} value={hrStats.max != null ? Math.round(hrStats.max).toString() : null} unit="bpm" tooltip={t("analysis.glossary.maxHr")} />}
            <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections}
              label={t("analysis.metric.hrDrift")}
              value={hrDrift != null ? `${hrDrift >= 0 ? "+" : ""}${hrDrift.toFixed(1)}%` : null}
              description={t("analysis.metric.hrDriftDesc")}
              tone={hrDrift == null ? "default" : Math.abs(hrDrift) < 3 ? "good" : Math.abs(hrDrift) < 6 ? "warn" : "bad"}
              termId="hrDrift" tooltip={t("analysis.glossary.hrDrift")}
            />
            {showPowerDerivedDetails && !speedBasedDecoupling && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.ef")} value={ef != null ? ef.toFixed(2) : null} description={t("analysis.metric.efDesc")} termId="ef" tooltip={t("analysis.glossary.ef")} />}
            {speedBasedDecoupling ? (
              <MetricCard hideUnavailable label={t("analysis.metric.speedHrDecoupling")}
                value={hasSpeedHrDecoupling ? `${decoupling >= 0 ? "+" : ""}${decoupling.toFixed(1)}%` : null}
                description={t("analysis.run.paceHrDecouplingDesc")} />
            ) : showPowerDerivedDetails && (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections}
                label={t("analysis.metric.decoupling")}
                value={decoupling != null ? `${decoupling >= 0 ? "+" : ""}${decoupling.toFixed(1)}%` : null}
                description={t("analysis.metric.decouplingDesc")}
                tone={decoupTone}
                termId="decoupling" tooltip={t("analysis.glossary.decoupling")}
              />
            )}
          </div>
          {!speedBasedDecoupling && (!renderSections || showPowerDerivedDetails) && decoupling != null && (
            <div className="text-[length:var(--fs-xs)] mt-2" style={{ color: 'var(--ink-3)' }}>
              {decoupling < 5
                ? t("analysis.decoupling.good")
                : decoupling < 10
                  ? t("analysis.decoupling.warn")
                  : t("analysis.decoupling.bad")}
            </div>
          )}
        </div>
      )),
    bands: (criticalBands && criticalBands.some((b) => b.seconds > 0) && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.criticalBands")}</h3>
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {criticalBands.map((b) => (
              <div key={b.label} style={{
                padding: "var(--space-3) var(--space-4)",
                borderRadius: "var(--r-xl)",
                background: "var(--bg-2)",
                border: "1px solid var(--line-soft)",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)", marginBottom: "var(--space-1-5)" }}>
                  <span style={{ width: 5, height: 5, borderRadius: "50%", background: b.color, flexShrink: 0 }} />
                  <Text variant="label" weight={600}>
                    {BAND_GLOSSARY_KEY[b.label] ? <MetricTerm termId={BAND_GLOSSARY_KEY[b.label]!} label={b.label} />
                      : b.label === "Threshold" ? <InfoTip title={b.label} content={t("analysis.glossary.threshold")} label={t("termGlossary:openLabel", { term: b.label })}>{b.label}</InfoTip>
                      : b.label}
                  </Text>
                </div>
                <Text as="div" variant="dataHero" style={{ fontSize: "var(--fs-xl)", color: b.seconds > 0 ? b.color : "var(--ink-3)", lineHeight: 1 }}>
                  {b.seconds > 0 ? formatDuration(b.seconds) : "—"}
                </Text>
                <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", marginTop: 'var(--space-1)' }}>{b.range}</div>
              </div>
            ))}
          </div>
        </div>
      )),
    exercise: renderSections && ![integratedPresentation && summary?.distance != null ? null : distanceKm, showElevationGain ? elevGain : null, speed.avgKph, speed.maxKph].some(value => value != null) ? null : ((cadenceStats.avg != null || speed.avgKph != null || speed.maxKph != null || distanceKm != null || elevGain != null || caloriesKcal != null) && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.exerciseData")}</h3>
          <div className="activity-analysis-metric-grid grid grid-cols-2 md:grid-cols-4 gap-3">
            {!(integratedPresentation && summary?.distance != null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.distance")} value={distanceKm != null ? distVal(distanceKm) : null} unit={distUnit} tooltip={t("analysis.glossary.distance")} />}
            {showElevationGain && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.elevGain")} value={elevGain != null && elevGain > 0 ? elevValRound(elevGain).toString() : null} unit={elevUnit} termId="elevationGain" tooltip={t("analysis.glossary.elevGain")} />}
            {!(!renderSections && integratedPresentation && summary?.averageSpeed != null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.avgSpeed")} value={speed.avgKph != null ? speedVal(speed.avgKph) : null} unit={speedUnit} tooltip={t("analysis.glossary.avgSpeed")} />}
            {!(!renderSections && integratedPresentation && summary?.maxSpeed != null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.maxSpeed")} value={speed.maxKph != null ? speedVal(speed.maxKph) : null} unit={speedUnit} tooltip={t("analysis.glossary.maxSpeed")} />}
            {!renderSections && !(integratedPresentation && (sport === "ride" || sport === "run" || sport === "swim") && summary?.averageCadence != null) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("analysis.metric.avgRpm")} value={cadenceStats.avg != null ? Math.round(cadenceStats.avg).toString() : null} unit="rpm" termId="cadence" tooltip={t("analysis.glossary.avgRpm")} />}
            {!renderSections && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("analysis.metric.maxRpm")} value={cadenceStats.max != null ? Math.round(cadenceStats.max).toString() : null} unit="rpm" termId="cadence" tooltip={t("analysis.glossary.maxRpm")} />}
            {sport === "run" && sm?.runMetrics?.minPaceSecPerKm != null && (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.fastestKm")} value={formatPace(sm.runMetrics.minPaceSecPerKm)} unit="/km" tooltip={t("analysis.glossary.fastestKm")} />
            )}
            {sport === "run" && sm?.runMetrics?.paceStdDevSec != null && (
              <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="aqua" label={t("analysis.metric.paceConsistency")} value={formatPace(sm.runMetrics.paceStdDevSec)} unit="σ" description={t("analysis.metric.paceConsistencyDesc")} tooltip={t("analysis.glossary.paceConsistency")} />
            )}

          </div>
        </div>
      )),
    metabolism: (hasPower && sport !== "run" && sport !== "swim" && sm.substrate && (
        <MetabolismCard
          showFuelSplit={renderSections ? summaryFuel?.fatPct == null || summaryFuel.carbPct == null : !fuelSplitCovered}
          substrate={sm.substrate}
          fatMax={sm.fatMax}
          compact={!!renderSections}
          showModelNotes={!renderSections}
          isVirtualPower={isVirtualPower}
        />
      )),
    zones: renderSections ? assembledZones : (((hasHr && !hrZoneCovered) || hasPower) && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-1.5">
              <h3 className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-1)' }}><MetricTerm termId="zones" label={t("analysis.section.zones")} /></h3>
            </div>

            {seilerZones && (
              <div className="flex items-center gap-1 rounded-[var(--r-md)] p-0.5" style={{ background: 'var(--bg-2)' }}>
                <button
                  onClick={() => setPowerZoneView("coggan")}
                  className="px-2.5 py-1 rounded-[var(--r-sm)] text-[length:var(--fs-xs)] font-medium transition-colors"
                  style={powerZoneView === "coggan"
                    ? { background: 'var(--bg-0)', color: 'var(--ink-0)', boxShadow: '0 1px 2px color-mix(in srgb, var(--bg-0) 15%, transparent)' }
                    : { color: 'var(--ink-3)' }}
                  aria-pressed={powerZoneView === "coggan"}
                >
                  {t("analysis.seiler.cogganTab")}
                </button>
                <button
                  onClick={() => setPowerZoneView("seiler")}
                  className="px-2.5 py-1 rounded-[var(--r-sm)] text-[length:var(--fs-xs)] font-medium transition-colors"
                  style={powerZoneView === "seiler"
                    ? { background: 'var(--bg-0)', color: 'var(--ink-0)', boxShadow: '0 1px 2px color-mix(in srgb, var(--bg-0) 15%, transparent)' }
                    : { color: 'var(--ink-3)' }}
                  aria-pressed={powerZoneView === "seiler"}
                >
                  {t("analysis.seiler.seilerTab")}
                </button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {hasHr && !hrZoneCovered && (
              <ZoneDistributionChart
                title={t("analysis.zones.hr")}
                zones={hrZones ?? []}
                emptyTitle={t("analysis.empty.hrZonesTitle")}
                emptyDescription={hrZonesEmptyDescription}
              />
            )}
            {powerZoneView === "coggan" && powerZones && (
              <div>
                {!integratedPower?.zones?.some(zone => zone.kind === "power" && zone.seconds.length > 0) && <ZoneDistributionChart
                  title={t("analysis.zones.power")} surface="sheen"
                  zones={powerZones}
                  emptyTitle={t("analysis.empty.powerZonesTitle")}
                  emptyDescription={t("analysis.empty.powerZonesDesc")}
                />}

                {sm?.zoneKj && (
                  <div className="mt-3">
                    <div className="text-[length:var(--fs-xs)] mb-1.5" style={{ color: 'var(--ink-3)' }}>{t("analysis.zones.powerKj")}</div>
                    <div className="grid grid-cols-7 gap-1">
                      {([1, 2, 3, 4, 5, 6, 7] as const).map((z) => {
                        const kj = Math.round((sm.zoneKj as Record<string, number>)[`z${z}`] ?? 0);
                        return (
                          <div key={z} className="text-center">
                            <div className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>Z{z}</div>
                            <Text as="div" variant="mono" className="text-[length:var(--fs-xs)]" style={{ color: kj > 0 ? 'var(--ink-1)' : 'var(--ink-4)' }}>{kj}</Text>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            {powerZoneView === "seiler" && seilerZones && polarization && (
              <div>
                <h4 className="text-[length:var(--fs-sm)] font-semibold mb-2" style={{ color: "var(--ink-1)" }}>
                  {t("analysis.seiler.title")}
                </h4>

                <div className="space-y-2 mb-3">
                  {seilerZones.map((z) => (
                    <div key={z.zone}>
                      <div className="flex items-center justify-between text-[length:var(--fs-xs)] mb-0.5" style={{ color: 'var(--ink-2)' }}>
                        <span>Z{z.zone} {z.label}</span>
                        <span className="tabular-nums">{z.pct.toFixed(1)}%</span>
                      </div>
                      <div className="h-5 rounded-[var(--r-sm)] overflow-hidden" style={{ background: 'var(--bg-2)' }}>
                        <div
                          className="h-full rounded-[var(--r-sm)] transition-all"
                          style={{ width: `${z.pct}%`, background: z.color }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-[var(--r-md)] px-3 py-2.5" style={{ background: 'var(--bg-2)' }}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[length:var(--fs-xs)] mb-0.5" style={{ color: 'var(--ink-3)' }}>
                        {t("analysis.seiler.polarizationLabel")}
                      </div>
                      <div className="text-[length:var(--fs-sm)] font-semibold" style={{ color: 'var(--ink-0)' }}>
                        {t(`analysis.seiler.${polarization.verdict}`)}
                      </div>
                      <div className="text-[length:var(--fs-xs)] mt-0.5" style={{ color: 'var(--ink-2)' }}>
                        {POLARIZATION_DESCRIPTION[polarization.verdict][locale.startsWith("ko") ? "ko" : "en"]}
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>
                        {t("analysis.seiler.extremePct")}
                      </div>
                      <div className="text-[length:var(--fs-sm)] tabular-nums font-semibold" style={{ color: 'var(--ink-0)' }}>
                        {polarization.extremePct.toFixed(0)}%
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )),
    bestEfforts: (hasPower && powerCurve.length > 0 && (!integratedPower?.powerFingerprint?.length || !!weightKg) && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.bestEfforts")}</h3>
          <div className="rounded-[var(--r-lg)] overflow-hidden" style={{ background: 'var(--bg-2)' }}>
            <table className="w-full text-[length:var(--fs-sm)]">
              <thead>
                <tr className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>
                  <th className="text-left px-4 py-2">{t("analysis.bestEfforts.duration")}</th>
                  {!integratedPower?.powerFingerprint?.length && <th className="text-right px-4 py-2">{t("analysis.bestEfforts.power")}</th>}
                  {weightKg && <th className="text-right px-4 py-2">{t("analysis.bestEfforts.wkg")}</th>}
                  <th className="text-right px-4 py-2">{t("analysis.bestEfforts.ftpPercent")}</th>
                </tr>
              </thead>
              <tbody>
                {peakRows.filter((r) => r.watts != null).map((r) => (
                  <tr key={r.duration} className="border-t" style={{ borderColor: 'var(--bg-3)' }}>
                    <td className="px-4 py-2" style={{ color: 'var(--ink-1)' }}>
                      {r.duration < 60 ? t("analysis.bestEfforts.seconds", { count: r.duration })
                        : r.duration < 3600 ? t("analysis.bestEfforts.minutes", { count: capDecimals(r.duration / 60) })
                          : t("analysis.bestEfforts.hours", { count: capDecimals(r.duration / 3600) })}
                    </td>
                    {!integratedPower?.powerFingerprint?.length && <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>{r.watts}W</td>}
                    {weightKg && (
                      <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>
                        {r.wkg != null ? `${r.wkg.toFixed(2)}` : "-"}
                      </td>
                    )}
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>
                      {r.watts != null && ftp != null && ftp > 0 ? `${Math.round((r.watts / ftp) * 100)}%` : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )),
    powerCurve: (hasPower && (!integratedPower || supplementalPowerCurve.length > 0) && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.powerCurve")}</h3>
          <PowerCurveChart
            points={supplementalPowerCurve}
            ftp={ftp ?? undefined}
            emptyTitle={t("analysis.empty.powerCurveTitle")}
            emptyDescription={t("analysis.empty.powerCurveDesc")}
          />
        </div>
      )),
    speedCurve: (speedCurve.length > 0 && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.speedCurve")}</h3>
          <SpeedCurveChart points={speedCurve} />
        </div>
      )),
    climbs: (climbRows.length > 0 && (
        <div>
          <h3 id="climb-analysis-heading" className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.climbs", { count: climbRows.length })}</h3>
          <div className="rounded-[var(--r-lg)] overflow-x-auto" style={{ background: 'var(--bg-2)', border: '1px solid var(--line-soft)' }}>
            <table aria-labelledby="climb-analysis-heading" className="w-full text-[length:var(--fs-sm)]">
              <thead>
                <tr className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>
                  <th className="text-left px-3 py-2">{t("analysis.climbs.header.index")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.start")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.length")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.elev")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.avgGrade")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.duration")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.entryTime")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.vam")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.avgPower")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.climbs.header.wPerKg")}</th>
                  <th className="text-left px-3 py-2 pl-4">{t("analysis.climbs.header.category")}</th>
                  {isOwner && activityId && <th className="text-right px-3 py-2">{t("analysis.climbs.header.action")}</th>}
                </tr>
              </thead>
              <tbody>
                {climbRows.map((c, i) => {
                  const grade = c.category?.replace("Cat", "") ?? null;
                  const gradeColor = grade === "HC" ? "var(--rose)" : grade === "1" ? "var(--amber)" : grade === "2" ? "var(--violet)" : grade != null ? "var(--aqua)" : "var(--ink-4)";
                  const entryTime = formatClimbEntryTime(startTime, c.entrySec, locale);
                  return (
                    <tr key={i} className="border-t" style={{ borderColor: 'var(--line-soft)' }}>
                      <td className="px-3 py-2" style={{ color: 'var(--ink-1)' }}>{i + 1}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>{(units === 'imperial' ? (c.startKm * 1000 / M_PER_MI).toFixed(1) : c.startKm.toFixed(1))} {distUnit}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>{distVal(c.lengthKm)} {distUnit}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>{elevValRound(c.elevationGain)} {elevUnit}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--amber)' }}>{c.avgGrade.toFixed(1)} %</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: c.durationSec != null ? 'var(--ink-0)' : 'var(--ink-4)' }}>{c.durationSec != null ? formatDuration(c.durationSec) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: entryTime != null ? 'var(--ink-0)' : 'var(--ink-4)' }}>{entryTime ?? "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: c.vam != null ? 'var(--ink-0)' : 'var(--ink-4)' }}>{c.vam != null ? Math.round(c.vam) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: c.avgPower != null ? 'var(--ink-0)' : 'var(--ink-4)' }}>{c.avgPower != null ? Math.round(c.avgPower) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: c.wPerKg != null ? 'var(--ink-0)' : 'var(--ink-4)' }}>{c.wPerKg != null ? c.wPerKg.toFixed(1) : "—"}</td>
                      <td className="px-3 py-2 pl-4">
                        <Chip style={{ background: gradeColor, color: 'var(--ink-0)', fontSize: "var(--fs-xs)", padding: '2px 8px', borderRadius: "9999px" }}>
                          {grade === "HC" ? "HC" : grade != null ? t("analysis.climbs.category", { grade }) : t("analysis.climbs.uncategorized")}
                        </Chip>
                      </td>
                      {isOwner && activityId && (
                        <td className="px-3 py-2 text-right">
                          <Link
                            to={buildClimbSegmentProposalPath(activityId, {
                              startKm: c.startKm,
                              endKm: c.startKm + c.lengthKm,
                            })}
                            className="inline-flex whitespace-nowrap rounded-[var(--r-md)] px-2.5 py-1 text-[length:var(--fs-xs)] font-semibold"
                            style={{
                              color: "var(--aqua)",
                              border: "1px solid color-mix(in srgb, var(--aqua) 35%, transparent)",
                              background: "color-mix(in srgb, var(--aqua) 10%, transparent)",
                            }}
                          >
                            {t("analysis.climbs.promote")}
                          </Link>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="text-[length:var(--fs-xs)] mt-2" style={{ color: 'var(--ink-3)' }}>
            {t("analysis.climbs.footnote")}
          </div>
        </div>
      )),
    runSplits: (sport === "run" && runSplits.length > 0 && (
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>
            {t("analysis.section.splits")}
            {overallGap != null && (
              <span className="ml-3 text-[length:var(--fs-xs)] font-normal" style={{ color: 'var(--ink-3)' }}>
                {t("analysis.splits.overallGap", { pace: formatPace(overallGap) })}
              </span>
            )}
          </h3>
          <div className="rounded-[var(--r-lg)] overflow-x-auto" style={{ background: 'var(--bg-2)', border: '1px solid var(--line-soft)' }}>
            <table className="w-full text-[length:var(--fs-sm)]">
              <thead>
                <tr className="text-[length:var(--fs-xs)]" style={{ color: 'var(--ink-3)' }}>
                  <th className="text-left px-3 py-2">{t("analysis.splits.header.km")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.splits.header.pace")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.splits.header.gap")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.splits.header.elev")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.splits.header.hr")}</th>
                  <th className="text-right px-3 py-2">{t("analysis.splits.header.cadence")}</th>
                </tr>
              </thead>
              <tbody>
                {runSplits.map((s) => (
                  <tr key={s.km} className="border-t" style={{ borderColor: 'var(--line-soft)' }}>
                    <td className="px-3 py-2" style={{ color: 'var(--ink-1)' }}>{s.km}</td>
                    <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>{formatPace(s.paceSecPerKm)}</td>
                    <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--lime)' }}>
                      {s.gapSecPerKm != null ? formatPace(s.gapSecPerKm) : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>
                      {s.elevationGain != null && s.elevationLoss != null
                        ? `+${Math.round(s.elevationGain)} / -${Math.round(s.elevationLoss)}`
                        : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--rose)' }}>
                      {s.avgHr != null ? Math.round(s.avgHr) : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--violet)' }}>
                      {s.avgCadence != null ? Math.round(s.avgCadence) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[length:var(--fs-xs)] mt-2" style={{ color: 'var(--ink-3)' }}>
            {t("analysis.splits.footnote")}
          </div>
        </div>
      )),
    laps: (laps && laps.length > 0 && (
        <AnalysisLapTable laps={laps} ftp={ftp} sport={sport} onSelectLap={onSelectLap} canSelectLap={canSelectLap} />
      )),
    cadence: renderSections && (cadenceStats.max != null || cadenceStats.avg != null) ? <div className="activity-analysis-metric-grid grid grid-cols-2 gap-3"><MetricCard hideUnavailable color="violet" label={t("analysis.metric.avgRpm")} value={cadenceStats.avg != null ? Math.round(cadenceStats.avg).toString() : null} unit="rpm" /><MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="violet" label={t("analysis.metric.maxRpm")} value={cadenceStats.max != null ? Math.round(cadenceStats.max).toString() : null} unit="rpm" termId="cadence" tooltip={t("analysis.glossary.maxRpm")} /></div> : null,
    energyFacts: hasPower && (workKj != null || kjPerHr != null) ? <div className="activity-analysis-metric-grid grid grid-cols-2 gap-3">
          <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.work")} value={workKj != null ? Math.round(workKj).toString() : null} unit="kJ" description={t("analysis.metric.workDesc")} tooltip={t("analysis.glossary.work")} />
          <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="lime" label={t("analysis.metric.kjPerHour")} value={kjPerHr != null ? Math.round(kjPerHr).toString() : null} unit="kJ/h" description={t("analysis.metric.kjPerHourDesc")} tooltip={t("analysis.glossary.kjPerHour")} />
    </div> : null,
    recovery: renderSections && recovery?.hours == null ? null : ((integratedPower?.recovery?.hours == null || !!integratedPower.recoveryGuidance) && <MetricCard hideUnavailable={!!integratedPresentation || !!renderSections} color="amber" label={t("analysis.metric.recovery")} value={recovery != null ? `~${recovery.hours}` : null} unit="h" description={t("analysis.metric.recoveryDesc")} tooltip={t("analysis.glossary.recovery")} />),
    // The composer owns source-labelled calories; standalone retains its existing metric.
    calories: !renderSections && caloriesKcal != null ? <MetricCard color="amber" label={t("analysis.metric.calories")} value={Math.round(caloriesKcal).toString()} unit="kcal" /> : null,
    context: { seilerZones, criticalBands, ftp, weightKg, caloriesKcal: caloriesKcal ?? null, substrate: sm?.substrate, zoneKj: sm?.zoneKj, workKj, maxHr, hrZones, powerZones, powerCurve },
  };
  if (renderSections) return renderSections(sections);
  return <div className="activity-analysis-content space-y-6">{Object.entries(sections).filter(([key]) => key !== "context").map(([key, value]) => {
    const id = key === "powerCurve" && sport !== "run" || key === "speedCurve" && sport === "run" ? "K22-2"
      : key === "zones" ? "K22-3" : key === "runSplits" && sport === "run" || key === "laps" && sport !== "run" ? "K22-4" : null;
    return embeddedSections && value && (id || key === "powerCurve") ? <section key={key} data-testid={id ?? undefined} data-analysis-section={key === "powerCurve" ? "power" : key === "zones" ? "zones" : undefined}>{value as ReactNode}</section>
      : <Fragment key={key}>{value as ReactNode}</Fragment>;
  })}</div>;
}

export function AnalysisLapTable({ laps, ftp, sport = "ride", onSelectLap, canSelectLap }: { onSelectLap?: (lap: ActivityAnalysisSummary["laps"][number]) => void; canSelectLap?: (lap: ActivityAnalysisSummary["laps"][number]) => boolean; laps: ActivityAnalysisSummary["laps"]; ftp: number | null; sport?: "ride" | "run" | "swim" | "other" }) {
  const { t } = useTranslation("activity");
  const { units } = useLocale();
  if (laps.length === 0) return null;
  const isRun = sport === "run";
  const M_PER_MI = 1609.344;
  const distVal = (km: number) => units === 'imperial' ? (km * 1000 / M_PER_MI).toFixed(2) : km.toFixed(2);
  const distUnit = units === 'imperial' ? 'mi' : 'km';
  const speedVal = (kph: number) => units === 'imperial' ? (kph * 1000 / M_PER_MI).toFixed(1) : kph.toFixed(1);
  const speedUnit = units === 'imperial' ? 'mph' : 'km/h';
  return (
    <div>
      <h3 className="text-[length:var(--fs-md)] font-semibold mb-3" style={{ color: 'var(--ink-1)' }}>{t("analysis.section.lapAnalysis")}</h3>
      <div className="rounded-[var(--r-lg)] overflow-x-auto" style={{ background: 'var(--bg-2)' }}>
        <table className="w-full whitespace-nowrap text-[length:var(--fs-md)]">
          <thead>
            <tr className="text-[length:var(--fs-md)]" style={{ color: 'var(--ink-3)' }}>
              <th className="text-left px-3 py-2">{t("analysis.lap.header.lap")}</th>
              <th className="text-right px-3 py-2">{t(isRun ? "analysis.lap.header.recordedTime" : "analysis.lap.header.time")}</th>
              <th className="text-right px-3 py-2">{t("analysis.lap.header.distance")}</th>
              <th className="text-right px-3 py-2">{t(isRun ? "analysis.lap.header.pace" : "analysis.lap.header.speed")}</th>
              <th className="text-right px-3 py-2">{t("analysis.lap.header.power")}</th>
              {!isRun && <th className="text-right px-3 py-2">{t("analysis.lap.header.ftpPercent")}</th>}
              <th className="text-right px-3 py-2">{t("analysis.lap.header.hr")}</th>
              <th className="text-right px-3 py-2">{isRun ? `${t("analysis.run.recordedCadence")} (${t("analysis.run.cadenceUnit")})` : t("analysis.lap.header.rpm")}</th>
            </tr>
          </thead>
          <tbody>
            {laps.map((l, index) => {
              const sec = l.durationMs != null && Number.isFinite(l.durationMs) && l.durationMs >= 0 ? l.durationMs / 1000 : null;
              const pacePerKm = sec != null && l.distanceKm != null && Number.isFinite(l.distanceKm) && l.distanceKm > 0 ? sec / l.distanceKm : 0;
              // LapData.avgSpeed는 native LapManager/upload가 보존한 km/h다 (스트림 velocity m/s와 다름).
              const recordedPace = l.avgSpeed != null && Number.isFinite(l.avgSpeed) && l.avgSpeed > 0 ? 3600 / l.avgSpeed : pacePerKm;
              return (
                <tr key={l.number ?? index} className="border-t" style={{ borderColor: 'var(--bg-3)' }}>
                  <td className="px-3 py-2" style={{ color: 'var(--ink-1)' }}>{onSelectLap && canSelectLap?.(l) ? <Button size="sm" variant="outline" onClick={() => onSelectLap(l)} aria-label={t("analysis.lap.viewRange", { number: l.number ?? index + 1 })}>{l.number ?? "—"} · {t("analysis.lap.viewRangeShort")}</Button> : l.number ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>{sec == null ? "—" : formatDuration(sec)}</td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>{l.distanceKm == null || !Number.isFinite(l.distanceKm) || l.distanceKm < 0 ? "—" : `${distVal(l.distanceKm)} ${distUnit}`}</td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>
                    {isRun ? recordedPace > 0 && Number.isFinite(recordedPace) ? formatDisplayPace(recordedPace, units) : "—" : l.avgSpeed != null && l.avgSpeed > 0 ? `${speedVal(l.avgSpeed)} ${speedUnit}` : pacePerKm > 0 ? `${formatPace(pacePerKm)}/km` : "-"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-0)' }}>
                    {l.avgPower != null && Number.isFinite(l.avgPower) && l.avgPower > 0 ? `${Math.round(l.avgPower)}W` : "-"}
                  </td>
                  {!isRun && <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>
                    {l.avgPower != null && l.avgPower > 0 && ftp != null && ftp > 0 ? `${Math.round((l.avgPower / ftp) * 100)}%` : "-"}
                  </td>}
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>
                    {l.avgHeartRate != null && Number.isFinite(l.avgHeartRate) && l.avgHeartRate > 0 ? `${Math.round(l.avgHeartRate)}` : "-"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--ink-2)' }}>
                    {l.avgCadence != null && Number.isFinite(l.avgCadence) && l.avgCadence > 0 ? `${Math.round(l.avgCadence)}` : "-"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onSelectLap && <Text as="p" variant="bodyMedium" tone="secondary" className="mt-3">{t("analysis.lap.locationBasis")}</Text>}
      {isRun && <p className="mt-3 text-[length:var(--fs-md)]" style={{ color: "var(--ink-2)" }}>{t("analysis.lap.runBasis")} {t("analysis.run.cadenceDesc")}</p>}
    </div>
  );
}

function finiteSavedMetric(value: number | null | undefined): value is number { return typeof value === "number" && Number.isFinite(value); }
