import SignInRequired from "../components/SignInRequired";
import { isSportUiEnabled } from "../config/sportFeatures";
import { useMemo, useState, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import SportIcon from "../components/common/SportIcon";
import { Activity as ActivityIcon, CalendarDays } from "lucide-react";
import { DropdownSelect } from "../theme/components";
import "./YearRecapPage.css";
import RunRecordsBoard from "../components/fitness/RunRecordsBoard";
import MilestonesGrid from "../components/fitness/MilestonesGrid";
import MilestoneCelebration from "../components/fitness/MilestoneCelebration";
import DisciplineTabs from "../components/redesign/DisciplineTabs";
import { ErrorState, Resolvable } from "../components/redesign";
import { useRunRecords } from "../hooks/useRunRecords";
import { filterByDiscipline, type Discipline as SportDiscipline } from "../utils/disciplineFilter";
import { useTranslation } from "react-i18next";
import { saveAs } from "file-saver";
import { Download, Share2, Mountain, Clock, Route } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useYearActivities } from "../hooks/useYearActivities";
import { useLifetimeRecapActivities } from "../hooks/useLifetimeRecapActivities";
import LifetimeMilestonesGrid from "../components/fitness/LifetimeMilestonesGrid";
import {
  computeYearRecap,
  type Discipline,
} from "../utils/yearRecap";
import {
  getDisciplineColor,
  getDisciplineLabelKey,
} from "../utils/disciplineFilter";
import {
  drawRecapShareCard,
  canvasToPngBlob,
  type RecapShareRatio,
} from "../components/recap/recapShareCanvas";
import { logClientError } from "../services/errorLogger";
import { Card, Stat, Text, Button, Stack } from "../theme/components";
import { useMilestones } from "../hooks/useMilestones";
import { ICON_SIZE } from "../theme/tokens/icon";

/** km, 콤마·정수 */
function km(meters: number): string {
  return Math.round(meters / 1000).toLocaleString("ko-KR");
}
/** 시간(시), 정수 */
function hours(ms: number): string {
  return Math.round(ms / 3600000).toLocaleString("ko-KR");
}
function int(v: number): string {
  return Math.round(v).toLocaleString("ko-KR");
}

export default function YearRecapPage() {
  const { user, profile } = useAuth();
  const services = useFirebaseServices();
  const { t } = useTranslation("recap");
  const [params, setParams] = useSearchParams();
  const queryYear = Number(params.get("year"));
  const selectedYear = params.has("year") && Number.isInteger(queryYear) && queryYear >= 2000 && queryYear <= new Date().getFullYear() ? queryYear : undefined;
  const { activities: allActivities, year, years, loading, error, retry } = useYearActivities(user?.uid, selectedYear);
  const lifetime = useLifetimeRecapActivities(user?.uid);
  const sport = params.get("sport");
  const discipline: SportDiscipline = sport && isSportUiEnabled(sport) && (sport === "run" || sport === "swim" || sport === "bike") ? sport : "tri";
  const activities = useMemo(() => discipline === "tri" ? allActivities : filterByDiscipline(allActivities, discipline), [allActivities, discipline]);
  const { run } = useRunRecords(discipline === "run");
  const [dismissedMilestones, setDismissedMilestones] = useState<Set<string>>(new Set());
  const [shareBusy, setShareBusy] = useState(false);
  const lastRatio = useRef<RecapShareRatio>("square");

  const recap = useMemo(() => computeYearRecap(activities, year), [activities, year]);
  // 마일스톤 달성 판정 주체는 `canonical` 플래그가 가른다 — 서버 누적 원장이 러닝 전용이라
  // 기본은 꺼짐(클라 판정 유지). 그리드가 직접 분기한다 (#2237).
  const { achieved: milestones, loading: milestonesLoading, markCelebrated } = useMilestones();
  const pendingMilestone = discipline === "run" ? Array.from(milestones.values()).find((milestone) => !milestone.celebrated && !dismissedMilestones.has(milestone.id)) : null;

  const nickname = profile?.nickname || user?.displayName || t("rider");

  if (!user) {
    return (
      <div data-testid="P2.guest"><SignInRequired description={t("loginRequired")} /></div>
    );
  }

  const buildShareLabels = () => ({
    title: t("shareTitle", { year }),
    nickname,
    distance: t("stat.distance"),
    time: t("stat.time"),
    elevation: t("stat.elevation"),
    activities: t("stat.activities"),
    hourUnit: t("unit.hour"),
    footer: t("shareFooter"),
  });

  const handleShare = async (ratio: RecapShareRatio) => {
    const canExport = () => services.scope !== "embedded"
      || (services.auth.currentUser === user && services.isSessionApproved?.(user) === true);
    if (shareBusy || !canExport()) return;
    lastRatio.current = ratio;
    setShareBusy(true);
    try {
      const canvas = drawRecapShareCard(recap, buildShareLabels(), ratio);
      const blob = await canvasToPngBlob(canvas);
      if (!blob || !canExport()) return;
      const fileName = `orider-recap-${year}-${ratio}.png`;

      // Web Share API (파일 공유 지원 시) — 모바일 SNS 직접 공유
      const file = new File([blob], fileName, { type: "image/png" });
      const nav = navigator as Navigator & {
        canShare?: (data: { files: File[] }) => boolean;
      };
      if (nav.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: t("shareTitle", { year }) });
        return;
      }
      // 폴백: 다운로드
      saveAs(blob, fileName);
    } catch (err) {
      // 사용자가 공유 시트를 닫으면 AbortError — 정상 동작이라 무시.
      if (err instanceof DOMException && err.name === "AbortError") return;
      logClientError("YearRecapPage.share", err, { year, ratio: lastRatio.current }, services);
    } finally {
      setShareBusy(false);
    }
  };

  const isEmpty = !loading && recap.totalCount === 0;

  return (
    <div data-testid="P2-4-1" className="recap-page">
      {/* 헤더 + 연도 선택 */}
      <div data-testid="P2-0" className="recap-header">
        <div>
          <Text as="h1" variant="pageTitle">
            {t("title")}
          </Text>
          <Text tone="tertiary" variant="bodySmall">
            {t("subtitle", { year })}
          </Text>
        </div>
        {new Set([year, ...years]).size > 1 && (
          <DropdownSelect value={String(year)} onChange={(value) => { const next = new URLSearchParams(params); next.set("year", value); setParams(next); }} label={t("selectYear")} options={Array.from(new Set([year, ...years])).sort((a, b) => b - a).map((y) => ({value: String(y), label: String(y)}))} />
        )}
      </div>

      <div data-testid="P2-0-1"><DisciplineTabs includeTri value={discipline} onChange={(value) => { const next = new URLSearchParams(params); next.set("sport", value); setParams(next); }} /></div>
      {discipline === "run" && <details className="recap-disclosure"><summary>{t("section.runningRecords")}</summary><div data-testid="P2-1"><div data-testid="P2-1-1"><RunRecordsBoard run={run} /></div></div><div data-testid="P2-2"><div data-testid="P2-2-1"><MilestonesGrid achieved={milestones} /></div></div></details>}
      {pendingMilestone && <MilestoneCelebration milestoneId={pendingMilestone.id} onClose={() => { void markCelebrated(pendingMilestone.id); setDismissedMilestones((previous) => new Set(previous).add(pendingMilestone.id)); }} />}
      {loading ? (
        <Card data-testid="P2.loading">
          <Text tone="tertiary">{t("loading")}</Text>
        </Card>
      ) : error ? (
        <ErrorState title={t("loadError")} onRetry={retry} />
      ) : isEmpty ? (
        <Card data-testid="P2.emptyYear">
          <Stack gap="var(--space-3)" align="center">
            <Text variant="dataMedium" tone="tertiary">
              <CalendarDays size={ICON_SIZE.lg} aria-hidden="true" />
            </Text>
            <Text weight={600}>{t("empty.title", { year })}</Text>
            <Text tone="tertiary" variant="bodySmall">
              {/* 「…활동을 기록하면 연간 기록이 채워집니다」를 누르면 활동 가져오기 창으로. */}
              <Resolvable resolve={{ to: "/athlete/me/activities?import=1" }}>{t("empty.desc")}</Resolvable>
            </Text>
          </Stack>
        </Card>
      ) : (
        <Stack gap="var(--space-4)">
          {/* 총합 KPI */}
          <Card data-testid="P2-4" title={t("section.totals")}>
            <div className="grid grid-cols-2" style={{ gap: "var(--space-4)" }}>
              <Stat label={t("stat.distance")} value={km(recap.totalDistanceMeters)} unit="km" />
              <Stat label={t("stat.time")} value={hours(recap.totalDurationMillis)} unit={t("unit.hour")} />
              <Stat label={t("stat.elevation")} value={int(recap.totalElevationMeters)} unit="m" />
              <Stat label={t("stat.activities")} value={int(recap.totalCount)} unit={t("unit.count")} />
            </div>
            <div style={{ marginTop: "var(--space-3)" }}>
              <Text tone="tertiary" variant="bodySmall">
                {t("activeDays", { count: recap.activeDays })}
                {recap.totalCalories > 0 && ` · ${t("totalCalories", { kcal: int(recap.totalCalories) })}`}
              </Text>
            </div>
          </Card>

          {/* 90일 일관성 루프 */}
          <Card title={t("section.consistency")}>
            <div className="grid grid-cols-2" style={{ gap: "var(--space-4)" }}>
              <Stat label={t("consistency.score")} value={int(recap.consistency90d.score)} unit="/100" />
              <Stat label={t("consistency.activeDays")} value={int(recap.consistency90d.activeDays)} unit={t("unit.day")} />
              <Stat label={t("consistency.activeWeeks")} value={int(recap.consistency90d.activeWeeks)} unit={t("unit.week")} />
              <Stat label={t("consistency.streak")} value={int(recap.consistency90d.longestStreakDays)} unit={t("unit.day")} />
            </div>
            <Text tone="tertiary" variant="bodySmall" style={{ display: "block", marginTop: "var(--space-3)" }}>
              {t("consistency.note", {
                window: recap.consistency90d.windowDays,
                current: recap.consistency90d.currentStreakDays,
              })}
            </Text>
          </Card>

          {/* 종목별 분해 */}
          <Card title={t("section.byDiscipline")}>
            <Stack gap="var(--space-3)">
              {recap.byDiscipline.map((b) => (
                <DisciplineRow key={b.discipline} discipline={b.discipline} count={b.count} distanceMeters={b.distanceMeters} />
              ))}
            </Stack>
          </Card>

          {/* 최고 노력 */}
          <Card title={t("section.highlights")}>
            <Stack gap="var(--space-3)">
              {recap.longestDistance && (
                <HighlightRow
                  icon={<Route size={ICON_SIZE.md} />}
                  label={t("highlight.longestDistance")}
                  value={`${(recap.longestDistance.value / 1000).toFixed(1)} km`}
                />
              )}
              {recap.longestDuration && (
                <HighlightRow
                  icon={<Clock size={ICON_SIZE.md} />}
                  label={t("highlight.longestDuration")}
                  value={`${(recap.longestDuration.value / 3600000).toFixed(1)} ${t("unit.hour")}`}
                />
              )}
              {recap.biggestClimb && (
                <HighlightRow
                  icon={<Mountain size={ICON_SIZE.md} />}
                  label={t("highlight.biggestClimb")}
                  value={`${Math.round(recap.biggestClimb.value)} m`}
                />
              )}
            </Stack>
          </Card>

          <details className="recap-disclosure" onToggle={(event) => { if (event.currentTarget.open && lifetime.status === "idle") lifetime.load(); }}>
            <summary>{t("section.lifetimeRecords")}</summary>
            {lifetime.status === "error" ? <ErrorState title={t("loadError")} onRetry={lifetime.load} />
              : lifetime.status === "complete" ? <LifetimeMilestonesGrid activities={discipline === "tri" ? lifetime.activities : filterByDiscipline(lifetime.activities, discipline)} achieved={milestones} loading={milestonesLoading} scopeLabel={t(discipline === "tri" ? "scope.all" : `scope.${discipline}`)} />
                : <Text tone="tertiary">{t("loading")}</Text>}
          </details>

          {/* 월별 추이 */}
          <Card data-testid="P2.monthly" title={t("section.monthly")}>
            <MonthlyBars recap={recap} t={t} />
          </Card>

          {/* 공유 */}
          <Card data-testid="P2-4-2" title={t("section.share")}>
            <Text tone="tertiary" variant="bodySmall">
              {t("share.desc")}
            </Text>
            <div className="flex" style={{ gap: "var(--space-2)", marginTop: "var(--space-3)", flexWrap: "wrap" }}>
              <Button
                variant="primary"
                leadingIcon={<Share2 size={ICON_SIZE.md} />}
                loading={shareBusy}
                onClick={() => handleShare("square")}
              >
                {t("share.square")}
              </Button>
              <Button
                variant="secondary"
                leadingIcon={<Download size={ICON_SIZE.md} />}
                loading={shareBusy}
                onClick={() => handleShare("story")}
              >
                {t("share.story")}
              </Button>
            </div>
          </Card>
        </Stack>
      )}
    </div>
  );
}

function DisciplineRow({
  discipline,
  count,
  distanceMeters,
}: {
  discipline: Discipline;
  count: number;
  distanceMeters: number;
}) {
  const { t } = useTranslation();
  const color = getDisciplineColor(discipline);
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center" style={{ gap: "var(--space-2)" }}>
        <span style={{ fontSize: "var(--fs-lg)" }}>{discipline === "bike" || discipline === "run" || discipline === "swim" ? <SportIcon sport={discipline} size={ICON_SIZE.lg} /> : <ActivityIcon size={ICON_SIZE.lg} aria-hidden="true" />}</span>
        <Text weight={600} style={{ color }}>
          {t(getDisciplineLabelKey(discipline))}
        </Text>
      </div>
      <Text tone="secondary" variant="bodySmall">
        {t("recap:activityCount", {count})} · {(distanceMeters / 1000).toFixed(0)} km
      </Text>
    </div>
  );
}

function HighlightRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center" style={{ gap: "var(--space-2)", color: "var(--ink-2)" }}>
        {icon}
        <Text variant="bodySmall">{label}</Text>
      </div>
      <Text weight={700} mono>
        {value}
      </Text>
    </div>
  );
}

function MonthlyBars({
  recap,
  t,
}: {
  recap: ReturnType<typeof computeYearRecap>;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  const maxDist = Math.max(1, ...recap.monthly.map((m) => m.distanceMeters));
  return (
    <div className="flex items-stretch justify-between" style={{ gap: "min(var(--space-1), 0.75%)", height: 120 }}>
      {recap.monthly.map((m) => {
        const ratio = m.distanceMeters / maxDist;
        const heightPct = m.distanceMeters > 0 ? Math.max(4, ratio * 100) : 2;
        return (
          <div key={m.month} className="flex flex-col items-center" style={{ flex: 1, gap: "var(--space-1)" }}>
            <div style={{ flex: 1, display: "flex", alignItems: "flex-end", width: "100%" }}>
              <div
                title={`${(m.distanceMeters / 1000).toFixed(0)} km`}
                style={{
                  width: "100%",
                  height: `${heightPct}%`,
                  background: m.distanceMeters > 0 ? "var(--lime)" : "var(--line-soft)",
                  borderRadius: "var(--r-sm)",
                }}
              />
            </div>
            <span className="whitespace-nowrap" style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)" }}>{t("recap:monthShort", { month: m.month + 1 })}</span>
          </div>
        );
      })}
    </div>
  );
}
