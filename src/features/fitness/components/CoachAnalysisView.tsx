import { useEmbeddedTablet } from "../../../embedded/useEmbeddedTablet";
import { capDecimals } from "../../../utils/numberDisplay";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import type { PowerCurvePeriod, PowerCurvePeriodsResponse } from "@shared/types/power-curve-periods";
import { Button, Card, DataTable, DistributionStrip, ProgressRows, Text, ToggleButton, ToggleControls, buttonClass } from "../../../theme/components";
import { useAuth } from "../../../contexts/AuthContext";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { LocalizedLink } from "../../../components/LocalizedLink";
import { usePowerCurvePeriods, type PowerCurvePeriodsSelection } from "../../../hooks/usePowerCurvePeriods";
import { useTrainingAnalysisPeriods, type TrainingAnalysisPeriodsSelection } from "../../../hooks/useTrainingAnalysisPeriods";
import { trainingAnalysisPeriodsAvailable } from "../../../services/trainingAnalysisPeriods";
import { trainingWindowPeriods } from "../../../services/trainingComparisonCalendar";
import { WINDOW_RELOAD_DELAY_MS } from "../../../services/periodRequestCache";
import { FOCUS_TARGETS, withFocus } from "../../../services/focusTarget";
import { CoachQuestionLauncher } from "../../coach/CoachQuestionLauncher";
import CriticalPaceCurve from "../../../components/charts/CriticalPaceCurve";
import type { CurvePeriods, RunPacePoint } from "../fitnessCurveDocuments";
import { periodPower, summarizeCoachAnalysis, type CurveRow, type MovingHours, type PowerUnit, type ZoneGroup } from "../coachAnalysisSummary";
import { formatElapsedBoundary } from "../../activity/detail/activityRangeSelection";
import "./coach-analysis.css";

/** 분석 기간(최근 N일 ↔ 이전 N일) 선택지. */
export const ANALYSIS_WINDOW_CHOICES = [30, 90, 180, 365] as const;
type WindowDays = typeof ANALYSIS_WINDOW_CHOICES[number];
const DEFAULT_WINDOW: WindowDays = 90;

export interface CoachAnalysisViewProps {
  discipline: "bike" | "run";
  /** 기간 파워 비교 호출이 열린 환경인지. 닫혀 있으면 [fallbackPowerCurve] 를 그대로 둔다. */
  powerPeriodsEnabled: boolean;
  fallbackPowerCurve?: ReactNode;
  runPaceCurve?: CurvePeriods<RunPacePoint>;
  /** FTP 재평가 제안이 있는지 — 있을 때만 "FTP 재평가" 줄을 둔다. */
  ftpReviewAvailable?: boolean;
  /** 기존 FTP 판단 영역(요청했을 때만 열리는 #ftp-decision). */
  ftpSection?: ReactNode;
  /** 러닝 기록 요약·레이스 예측 — 러닝도 사이클과 같은 깊이로 둔다(P9). */
  runSlot?: ReactNode;
}

/**
 * 코치 분석 — 웹·앱(임베드)이 같은 한 구조를 쓴다.
 * 요약 → 파워 커브(러닝: 페이스 커브·기록) → 훈련 구성 → 다음에 할 일. 설명 문구 없이 숫자·짧은 제목·버튼만 둔다.
 * 두 기간 비교는 서버 호출이라 화면이 열릴 때와 기간을 바꿀 때(연속 선택은 마지막만) 한 번씩만 부른다.
 */
export default function CoachAnalysisView({ discipline, powerPeriodsEnabled, fallbackPowerCurve = null, runPaceCurve, ftpReviewAvailable = false, ftpSection = null, runSlot = null }: CoachAnalysisViewProps) {
  const { t } = useTranslation("fitness");
  const { user, signIn } = useAuth();
  const webScope = useFirebaseServices().scope !== "embedded";
  const ownerUid = user && !user.isAnonymous ? user.uid : null;
  const isBike = discipline === "bike";
  const tablet = useEmbeddedTablet();
  const [request, setRequest] = useState<{ days: WindowDays; periods: PowerCurvePeriod[] | null; id: number }>(() => ({ days: DEFAULT_WINDOW, periods: trainingWindowPeriods(DEFAULT_WINDOW, Date.now()), id: 1 }));
  const [chosenUnit, setUnit] = useState<PowerUnit>("W");
  // 탭을 바꾸는 즉시 이전 기간의 대기·재시도를 끊고 마지막 선택만 조회한다.
  const selectWindow = (days: WindowDays) => setRequest(current => current.days === days ? current : { days, periods: null, id: current.id + 1 });
  useEffect(() => {
    if (request.periods) return;
    const timer = setTimeout(() => {
      const periods = trainingWindowPeriods(request.days, Date.now());
      setRequest(current => current === request ? { ...current, periods } : current);
    }, WINDOW_RELOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [request]);
  const powerSelection = useMemo<PowerCurvePeriodsSelection | null>(() => isBike && powerPeriodsEnabled && request.periods
    ? { request: { unit: "W", periods: request.periods, includeWeightNormalized: true }, requestId: request.id } : null, [isBike, powerPeriodsEnabled, request]);
  const trainingAvailable = trainingAnalysisPeriodsAvailable(discipline);
  const trainingSelection = useMemo<TrainingAnalysisPeriodsSelection | null>(() => trainingAvailable && request.periods
    ? { request: { discipline, periods: request.periods }, requestId: request.id } : null, [trainingAvailable, discipline, request]);
  const power = usePowerCurvePeriods(ownerUid, powerSelection, powerPeriodsEnabled);
  const training = useTrainingAnalysisPeriods(ownerUid, trainingSelection, trainingAvailable);
  // 체중 기준 점이 없으면 W/kg 를 고를 수 없게 하고 W 로 보인다(카드·토글이 사라지지 않게).
  const wattSummary = summarizeCoachAnalysis({ power: power.response, training: training.response, unit: "W" });
  const unit: PowerUnit = chosenUnit === "W/kg" && wattSummary.weightNormalizedAvailable ? "W/kg" : "W";
  const summary = unit === "W" ? wattSummary : summarizeCoachAnalysis({ power: power.response, training: training.response, unit });
  const days = request.days;
  const loading = !request.periods || power.state === "loading" || training.state === "loading";
  const failed = power.state === "error" || training.state === "error";
  const retry = () => { if (training.state === "error") training.retry(); if (power.state === "error") setRequest(current => ({ ...current, id: current.id + 1 })); };
  // 일부 기록만 집계된 기간이 섞이면 값 앞에 "~" 를 붙인다(설명 문구 없이).
  const approx = summary.powerPartial ? "~" : "";
  const format = (value: number | null) => value == null ? "—" : `${approx}${unit === "W/kg" ? value.toFixed(2) : Math.round(value)}`;
  // 두 기간 서버 값을 나란히 둔다 — 변화율은 서버 정본이 없어 계산하지 않는다(P6).
  const tiles = isBike && power.response && !summary.insufficient ? [
    { key: "fiveMin", label: t("analysis.concise.fiveMin"), row: summary.fiveMin },
    { key: "sixtyMin", label: t("analysis.concise.sixtyMin"), row: summary.sixtyMin },
  ].filter(tile => tile.row && (tile.row.recent != null || tile.row.previous != null)) : [];
  const planQuestion = t("analysis.concise.planQuestion", { days });
  // 러닝 페이스: 서버 기간 통계가 낸 선택 기간 커브를 쓴다. 없으면 최근 28일 커브를 그 창 이름 그대로 표시한다.
  const periodPace = discipline === "run" ? summary.pace : null;
  const fixedPace = !periodPace && !!runPaceCurve && (runPaceCurve.recent28.length > 0 || runPaceCurve.prev28.length > 0) ? runPaceCurve : null;

  // 계획을 물어볼 근거는 이 화면이 실제로 그리는 값으로 판정한다. 조회 중·실패는 "기록 없음"이 아니다.
  const hasRecords = summary.rows.length > 0 || (summary.insufficient?.powerActivityCount ?? 0) > 0
    || summary.recentZones.length > 0 || summary.previousZones.length > 0
    || (summary.recentHours?.hours ?? 0) > 0 || (summary.previousHours?.hours ?? 0) > 0
    || !!summary.pace || !!fixedPace;
  const sources = [...(isBike && powerPeriodsEnabled ? [power] : []), ...(trainingAvailable ? [training] : [])];
  const planAction = loading ? null : hasRecords ? "ask" : failed ? null
    : sources.length > 0 && sources.every(source => source.state === "ready") ? "record" : "ask";
  const ftpReview = isBike && ftpReviewAvailable;

  return <div className="coach-analysis" data-testid="coach-analysis">
    <ToggleControls variant="axis" flushTouch className="coach-analysis__period" aria-label={t("analysis.concise.period")} data-testid="K5-0-3">
      {ANALYSIS_WINDOW_CHOICES.map(choice => <ToggleButton key={choice} selected={days === choice} onClick={() => selectWindow(choice)}>{t(`range.${choice}`)}</ToggleButton>)}
    </ToggleControls>
    {tablet && !loading && !failed && summary.recentZones.length > 0 &&
      <div className="coach-analysis__basis" data-testid="tablet-analysis-basis">
        <Text variant="bodySmall" tone="secondary">{t("analysis.concise.recentShort")}</Text>
        {summary.recentZones.map((group, index) =>
          <Text variant="dataMedium" key={index}>{zoneBasis(group, t("analysis.concise.maxHr"))}</Text>)}
      </div>}
    {loading && <Text as="p" variant="bodySmall" tone="secondary" role="status">{t("analysis.concise.loading")}</Text>}
    {failed && <div><Button size="sm" variant="secondary" onClick={retry}>{t("canonical.retry")}</Button></div>}

    {summary.insufficient ? <div className="coach-analysis__notice" data-testid="coach-analysis-insufficient">
      <Text variant="bodyMedium">{t("analysis.concise.insufficient", { count: summary.insufficient.powerActivityCount })}</Text>
      {webScope && <LocalizedLink className="coach-analysis__link" to={withFocus("/settings/device", FOCUS_TARGETS.virtualPower)}>{t("analysis.concise.enablePower")} ›</LocalizedLink>}
    </div> : tiles.length > 0 && <div className="coach-analysis__tiles" data-testid="coach-analysis-summary">
      {tiles.map(tile => <Card key={tile.key} variant="flat" padding="compact" className="coach-analysis__tile">
        <Text as="div" variant="caption" tone="secondary">{tile.label}</Text>
        <Text as="div" variant="dataMedium">{format(tile.row!.recent)}<Text variant="unit"> {unit}</Text></Text>
        <Text as="div" variant="caption" tone="secondary">{t("analysis.concise.previousValue", { value: format(tile.row!.previous) })}</Text>
      </Card>)}
    </div>}

    {isBike && (powerPeriodsEnabled
      ? power.response && summary.rows.length > 0 && <PowerCurveCard response={power.response} rows={summary.rows} unit={unit} onUnitChange={setUnit} weightNormalizedAvailable={summary.weightNormalizedAvailable} days={days} format={format} />
      : fallbackPowerCurve)}

    {periodPace && <Card title={t("analysis.concise.paceCurveTitle")} data-testid="coach-analysis-pace">
      <CriticalPaceCurve stableSelection recentPoints={periodPace.recent} prevPoints={periodPace.previous}
        periodLabels={{ recent: t("analysis.concise.recent", { days }), previous: t("analysis.concise.previous", { days }) }} />
    </Card>}
    {discipline === "run" && fixedPace && <Card title={t("analysis.concise.paceCurveTitle")} sub={t("analysis.concise.fixedWindow")} data-testid="coach-analysis-pace">
      <CriticalPaceCurve stableSelection recentPoints={fixedPace.recent28} prevPoints={fixedPace.prev28}
        periodLabels={{ recent: t("analysis.concise.recent", { days: 28 }), previous: t("analysis.concise.previous", { days: 28 }) }} />
    </Card>}

    {discipline === "run" && runSlot}

    {(summary.recentZones.length > 0 || summary.previousZones.length > 0 || summary.recentHours || summary.previousHours)
      && <CompositionCard recent={summary.recentZones} previous={summary.previousZones} mixed={summary.zoneBasis === "mixed"} recentHours={summary.recentHours} previousHours={summary.previousHours} />}

    {ownerUid && (planAction || ftpReview) && <Card title={t("analysis.concise.nextTitle")} data-testid="coach-analysis-next">
      <div className="coach-analysis__next">
        {planAction === "ask" && <CoachQuestionLauncher user={user} discipline={discipline} onSignIn={() => void signIn()} triggerBlock triggerVariant="primary" triggerTestId="coach-analysis-apply"
          triggerLabel={t("analysis.concise.askPlan")} presetQuestion={planQuestion} />}
        {planAction === "record" && <>
          <Text as="p" variant="bodySmall" tone="secondary">{t("analysis.concise.noRecords")}</Text>
          {webScope && <LocalizedLink className="coach-analysis__link" to="/settings/connections">{t("empty.connectStrava")} ›</LocalizedLink>}
        </>}
        {ftpReview && <FtpReviewLink label={t("analysis.concise.ftpReview")} />}
      </div>
    </Card>}
    {ftpSection}
  </div>;
}

const CURVE_DURATIONS: readonly number[] = [1, 5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600];

/** 같은 화면의 #ftp-decision 영역을 연다(기존 FTP 판단 진입). */
function FtpReviewLink({ label }: { label: string }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("detail", "ftp-decision");
  return <Link data-testid="coach-analysis-ftp" className={buttonClass({ variant: "ghost", block: true, align: "start" })} to={{ search: `?${params}` }}>{label} ›</Link>;
}

function PowerCurveCard({ response, rows, unit, onUnitChange, weightNormalizedAvailable, days, format: formatValue }: { response: PowerCurvePeriodsResponse; rows: CurveRow[]; unit: PowerUnit; onUnitChange: (unit: PowerUnit) => void; weightNormalizedAvailable: boolean; days: number; format: (value: number | null) => string }) {
  const { t } = useTranslation("fitness");
  const durationLabel = (seconds: number) => seconds < 60 ? t("duration.sec", { n: seconds }) : t("duration.min", { n: capDecimals(seconds / 60) });
  const format = (value: number | null) => value == null ? "—" : unit === "W/kg" ? value.toFixed(2) : String(Math.round(value));
  const [recent, previous] = response.periods;
  const curves = [recent, previous].map(period => CURVE_DURATIONS
    .map(seconds => ({ seconds, value: periodPower(period, seconds, unit) }))
    .filter((point): point is { seconds: number; value: number } => point.value != null));
  const all = curves.flat();
  const high = Math.max(unit === "W/kg" ? 0.01 : 100, ...all.map(point => point.value)) * 1.1;
  const x = (seconds: number) => 40 + Math.log(seconds) / Math.log(3600) * 300;
  const y = (value: number) => 130 - value / high * 110;
  return <Card title={t("analysis.concise.curveTitle")} data-testid="coach-analysis-curve"
    actions={<ToggleControls variant="axis" density="compact" aria-label={t("periodCurve.unit")}>
      {(["W/kg", "W"] as const).map(value => <ToggleButton key={value} selected={unit === value} disabled={value === "W/kg" && !weightNormalizedAvailable} onClick={() => onUnitChange(value)}>{value}</ToggleButton>)}
    </ToggleControls>}>
    <div className="coach-analysis__legend">
      <Text variant="caption"><span className="coach-analysis__line" />{t("analysis.concise.recent", { days })}</Text>
      <Text variant="caption" tone="secondary"><span className="coach-analysis__line coach-analysis__line--previous" />{t("analysis.concise.previous", { days })}</Text>
    </div>
    {all.length > 0 && <svg viewBox="0 0 360 156" className="coach-analysis__chart" role="img" aria-label={`${t("analysis.concise.curveTitle")} · ${unit}`}>
      {[0, 0.5, 1].map(fraction => <line key={fraction} x1={40} x2={340} y1={20 + fraction * 110} y2={20 + fraction * 110} stroke="var(--grid-soft)" />)}
      {[0, 0.5, 1].map(fraction => <text key={`l${fraction}`} x={34} y={24 + fraction * 110} textAnchor="end" fill="var(--chart-grid-label)">{format(high * (1 - fraction))}</text>)}
      {curves.map((points, index) => points.length > 0 && <polyline key={index} points={points.map(point => `${x(point.seconds)},${y(point.value)}`).join(" ")}
        stroke={index ? "var(--ink-2)" : "var(--accent)"} strokeWidth={2} strokeDasharray={index ? "6 4" : undefined} fill="none" />)}
      {[5, 60, 300, 1200, 3600].map(seconds => <text key={seconds} x={x(seconds)} y={150} textAnchor="middle" fill="var(--chart-grid-label)">{durationLabel(seconds)}</text>)}
    </svg>}
    <DataTable caption={t("analysis.concise.curveTitle")} captionVisibility="screen-reader" emptyLabel="—" rowKey={row => String(row.durationSeconds)} rows={rows} columns={[
      { id: "duration", header: t("analysis.concise.duration"), cell: row => durationLabel(row.durationSeconds) },
      { id: "recent", header: t("analysis.concise.recentShort"), align: "end", cell: row => formatValue(row.recent) },
      { id: "previous", header: t("analysis.concise.previousShort"), align: "end", cell: row => formatValue(row.previous) },
    ]} />
  </Card>;
}

function zoneBasis(group: ZoneGroup, maxHr: string) {
  return "boundaries" in group
    ? `${group.boundaries.reference === "lthr" ? "LTHR" : maxHr} ${group.boundaries.referenceBpm} bpm`
    : `FTP ${group.ftp} W`;
}

function CompositionCard({ recent, previous, mixed, recentHours, previousHours }: { recent: ZoneGroup[]; previous: ZoneGroup[]; mixed: boolean; recentHours: MovingHours | null; previousHours: MovingHours | null }) {
  const { t } = useTranslation("fitness");
  // 서버 존 시간을 그대로 막대로 둔다(합치거나 비율을 새로 계산하지 않는다, P6). 범례는 첫 막대에만.
  const strips = [...recent.map(group => ({ group, period: t("analysis.concise.recentShort") })), ...previous.map(group => ({ group, period: t("analysis.concise.previousShort") }))];
  const tablet = useEmbeddedTablet();
  const basis = (group: ZoneGroup) => zoneBasis(group, t("analysis.concise.maxHr"));
  const hours = (value: MovingHours | null) => value == null ? "—" : `${value.partial ? "~" : ""}${value.hours.toFixed(1)}`;
  return <Card title={t("analysis.concise.compositionTitle")} data-testid="coach-analysis-composition"
    sub={recentHours || previousHours ? t("analysis.concise.totalHours", { recent: hours(recentHours), previous: hours(previousHours) }) : undefined}>
    {strips.length > 0 && <div className="coach-analysis__composition">
      {tablet && recent.map((group, index) => (
        <div key={index} data-testid="tablet-recent-zones">
          <Text variant="bodySmall">{t("analysis.concise.recentShort")} · {basis(group)}</Text>
          <ProgressRows items={group.seconds.map((seconds, zone) => ({
            id: `z${zone + 1}`, label: `Z${zone + 1}`, ratio: group.observedSeconds > 0 ? seconds / group.observedSeconds : 0,
            detail: formatElapsedBoundary(seconds), 'aria-label': `${basis(group)} · Z${zone + 1}`,
          }))} />
        </div>
      ))}
      {/* 기준(FTP·LTHR)이 기간마다 하나면 기간 이름만 둔다 — 좁은 화면에서 존 범례가 잘리지 않게.
          두 기간 존 종류가 다르면(파워/심박) 기간마다 종류를 붙여 같은 비교로 보이지 않게 한다. */}
      {strips.map(({ group, period }, index) => <DistributionStrip key={index} label={[period, mixed ? t("boundaries" in group ? "analysis.concise.heartRateBasis" : "analysis.concise.powerBasis") : null, recent.length > 1 || previous.length > 1 ? basis(group) : null].filter(Boolean).join(" · ")}
        items={group.seconds.map((seconds, zone) => ({ id: `z${zone + 1}`, label: `Z${zone + 1}`, weight: seconds, detail: formatElapsedBoundary(seconds),
          color: `var(--zone-${Math.min(zone + 1, 5)})`, unlabelled: index > 0 }))} />)}
    </div>}
  </Card>;
}
