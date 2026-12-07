import { goalCountdown } from "../../utils/goalCountdown";
import "./HomeTodayStrip.css";
import GlossaryText from "../common/GlossaryText";
import { useEffect, useState, type ReactNode } from "react";
import { collection, doc, limit, onSnapshot, query, where } from "firebase/firestore";
import { useTranslation } from "react-i18next";
import type { Goal } from "@shared/types/goal";
import { firestore } from "../../services/firebase";
import { useAuth } from "../../contexts/AuthContext";
import { useTodayTrainingDecision } from "../../hooks/useTodayTrainingDecision";
import { primaryEffectiveSession } from "../../features/trainingDecision/decisionPresentation";
import { getRuntimeConfig } from "../../services/runtimeConfig";
import { LocalizedLink } from "../LocalizedLink";
import { Resolvable } from "../redesign/states/Resolvable";
import { Card, Chip, Text, buttonClass } from "../../theme/components";
import { logClientError } from "../../services/errorLogger";
import InfoTip from "../InfoTip";
import HomeUpcomingEvents from "./HomeUpcomingEvents";
import { getDisciplineLabelKey } from "../../utils/disciplineFilter";

function HomeTodaySummary({ discipline }: { discipline: "bike" | "run" | "swim" }) {
  const { user } = useAuth();
  const { t } = useTranslation("dashboard");
  const { t: tTraining } = useTranslation("training");
  const state = useTodayTrainingDecision(user?.uid, discipline);
  if (!getRuntimeConfig().trainingDecisionEnabled) return null;
  const session = state.decision && state.decision.scheduledProjectionValidUntil > Date.now() ? primaryEffectiveSession(state.decision) : null;
  const planPath = `/coach/plan?sport=${discipline}`;
  // 정한 운동이 없으면 안내 문구 자체가 「정하기」다 — 머리 링크와 같은 말을 두 번 하지 않는다.
  const undecided = !state.loading && !state.unavailable && !session;
  return <Card data-testid="H2-2-1" data-home-slot="today" data-surface="home" header={<div className="home-today-header">
    <Text as="h2" variant="subtitle">{t("todayStrip.today")}</Text>
    {!undecided && <LocalizedLink className={buttonClass({ variant: "ghost", size: "sm", flush: "end" })} to={planPath}>{t("todayStrip.choose")}</LocalizedLink>}
  </div>}>
    <Text as="p" variant="bodySmall" tone="secondary">{undecided
      ? <Resolvable resolve={{ to: planPath }}>{t("todayStrip.noToday")}</Resolvable>
      : <GlossaryText>{state.loading ? t("todayStrip.loading") : state.unavailable ? t("todayStrip.unavailable") : `${tTraining(`decision.workout.${session!.current.workout}`, { defaultValue: session!.current.workout })} · ${tTraining("decision.duration", { value: session!.current.durationMin })}`}</GlossaryText>}</Text>
  </Card>;
}
/** 목표가 있을 때만 미래 예측을 읽는다. 현재 CTL 계산의 폴백으로 사용하지 않는다. */
function HomeGoalForecast({ uid, discipline, goalId }: { uid: string; discipline: "bike" | "run" | "swim"; goalId: string }) {
  const { t } = useTranslation("dashboard");
  const owner = `${uid}:${discipline}:${goalId}`;
  const [state, setState] = useState<{ owner: string; ctl: number } | null>(null);
  useEffect(() => {
    let active = true;
    const unsubscribe = onSnapshot(doc(firestore, "users", uid, "fitness", `projection_${discipline}`), snapshot => {
      if (!active) return;
      const data = snapshot.data();
      const ctl = data?.goalDay?.ctl;
      setState(data?.goalId === goalId && typeof ctl === "number" && Number.isFinite(ctl) ? { owner, ctl } : null);
    }, error => { if (active) setState(null); logClientError("HomeTodayStrip.projection", error); });
    return () => { active = false; unsubscribe(); };
  }, [uid, discipline, goalId, owner]);
  return state?.owner === owner ? <Text variant="caption"><GlossaryText>{t("todayStrip.goalCtl", { value: state.ctl.toFixed(1) })}</GlossaryText></Text> : null;
}
function HomeGoalSummary({ discipline, monthlyKm, monthlyFlowPercent, weeklyAverageKm }: { discipline: "bike" | "run" | "swim"; monthlyKm: number; monthlyFlowPercent?: number | null; weeklyAverageKm: number }) {
  const { user } = useAuth();
  const { t } = useTranslation("dashboard");
  const [state, setState] = useState<{ owner: string; goal: Goal | null; loading: boolean; failed?: boolean } | null>(null);
  const owner = `${user?.uid}:${discipline}`;
  useEffect(() => {
    if (!user) return;
    setState({ owner, goal: null, loading: true });
    return onSnapshot(query(collection(firestore, "goals"), where("userId", "==", user.uid), where("status", "==", "active"), where("discipline", "==", discipline), limit(1)), (snapshot) => {
      setState({ owner, goal: snapshot.docs.length ? { id: snapshot.docs[0]!.id, ...snapshot.docs[0]!.data() } as Goal : null, loading: false });
    }, (error) => { logClientError("HomeTodayStrip.goals", error); setState({ owner, goal: null, loading: false, failed: true }); });
  }, [user, discipline, owner]);
  const current = state?.owner === owner ? state : null;
  const goal = current?.goal;
  const countdown = goal ? goalCountdown(goal.targetDate ?? goal.eventDate) : "—";
  return <Card data-home-slot="goal" header={<div className="home-today-header">
    <Text as="h2" variant="subtitle">{current && !current.loading && !current.failed && !goal && weeklyAverageKm > 0 ? discipline === "run" ? <>{t("todayStrip.monthFlow")} · {t(getDisciplineLabelKey(discipline))}</> : t("todayStrip.monthFlowAllTitle") : <>{t("todayStrip.goal")} · {t(getDisciplineLabelKey(discipline))}</>}</Text>
    {(goal || current?.failed) && <LocalizedLink className={buttonClass({ variant: "ghost", size: "sm", flush: "end" })} to={`/coach/goals?sport=${discipline}`}>{t("todayStrip.goalLink")}</LocalizedLink>}
  </div>}>
    <div data-testid="H2-3-3" className="flex flex-col gap-2">
      {!current || current.loading || current.failed ? <Text as="p" variant="bodySmall" tone="tertiary">{t(current?.failed ? "todayStrip.unavailable" : "todayStrip.loading")}</Text>
        : goal ? <>
          <Text as="p" variant="bodyMedium" weight={700} style={{ overflowWrap: "anywhere" }}>{goal.title || goal.courseName || t("todayStrip.goal")}</Text>
          <div className="flex flex-wrap items-center gap-2">
            {countdown !== "—" && <Chip><Text variant="caption" mono><InfoTip title={t("todayStrip.goalCountdownTitle")} content={t("todayStrip.goalCountdownHelp")} label={t("todayStrip.goalCountdownLabel")} termId="countdown">{countdown}</InfoTip></Text></Chip>}
            {user && <HomeGoalForecast uid={user.uid} discipline={discipline} goalId={goal.id} />}
          </div>
        </> : weeklyAverageKm <= 0 ? <LocalizedLink className={buttonClass({ variant: "ghost", size: "sm", flush: "start" })} to={`/coach/goals?sport=${discipline}`}>{t("todayStrip.createGoal")}</LocalizedLink>
          : <>
            <Text variant="dataSmall" mono><GlossaryText>{t(discipline === "run" ? "todayStrip.monthFlowValue" : "todayStrip.monthFlowAllValue", { distance: Math.round(monthlyKm), percent: monthlyFlowPercent ?? "—" })}</GlossaryText></Text>
            <div className="flex flex-wrap items-center gap-2">
              <LocalizedLink className={buttonClass({ variant: "ghost", size: "sm", flush: "start" })} to={`/coach/analysis?sport=${discipline === "run" ? "run" : "tri"}`}>{t("todayStrip.analysisLink")}</LocalizedLink>
              <LocalizedLink className={buttonClass({ variant: "ghost", size: "sm" })} to={`/coach/goals?sport=${discipline}`}>{t("todayStrip.createGoal")}</LocalizedLink>
            </div>
          </>}
    </div>
  </Card>;
}
export default function HomeTodayStrip({ discipline, conditionDiscipline = discipline, fitness, conditionSummary, threshold, thresholdSummary, weeklyDetails, monthlyKm, monthlyFlowPercent, runningRecap, weeklyAverageKm, mobile, guidance, secondaryDetails, part = "rail", afterToday }: {
  discipline: "bike" | "run" | "swim"; conditionDiscipline?: "bike" | "run" | "swim" | "tri"; fitness: { ctl: number; atl: number; tsb: number } | null;
  conditionSummary?: ReactNode; threshold?: { label: string; value: ReactNode }; thresholdSummary?: ReactNode; weeklyDetails: ReactNode; runningRecap?: ReactNode; monthlyFlowPercent?: number | null; monthlyKm: number; weeklyAverageKm: number; mobile?: boolean; guidance?: ReactNode; secondaryDetails?: ReactNode;
  /** rail: 오른쪽 칸(컨디션·오늘 운동·afterToday·일정), insights: 왼쪽 칸(연간 회고 등 안내·이번 달 활동·주간 이동거리·러닝 회고, 최근 7일 활동 위). */
  part?: "rail" | "insights"; afterToday?: ReactNode;
}) {
  const { user } = useAuth();
  const { t } = useTranslation("dashboard");
  if (!user || user.isAnonymous || mobile) return null;
  const conditionSlot = (
    <Card data-testid="H2-1-1" data-home-slot="condition" header={<div className="home-today-header">
      <Text as="h2" variant="subtitle">{t(getDisciplineLabelKey(conditionDiscipline))} · {t("todayStrip.condition")}</Text>
      <LocalizedLink className={buttonClass({ variant: "ghost", size: "sm", flush: "end" })} to={`/coach/condition?sport=${conditionDiscipline}`}>{t("todayStrip.conditionLink")}</LocalizedLink>
    </div>}>
      <div className="home-today-condition-body">
        {conditionSummary}
        {fitness && fitness.ctl > 0 ? (
          <dl className={`home-today-fitness-metrics${threshold ? " home-today-fitness-metrics--with-threshold" : ""}`}>
            <div>
              <dt><Text variant="caption" tone="tertiary"><GlossaryText>CTL</GlossaryText></Text></dt>
              <dd><Text variant="dataSmall" mono weight={600}>{fitness.ctl.toFixed(1)}</Text></dd>
            </div>
            <div>
              <dt><Text variant="caption" tone="tertiary"><GlossaryText>ATL</GlossaryText></Text></dt>
              <dd><Text variant="dataSmall" mono weight={600}>{fitness.atl.toFixed(1)}</Text></dd>
            </div>
            <div>
              <dt><Text variant="caption" tone="tertiary"><GlossaryText>TSB</GlossaryText></Text></dt>
              <dd><Text variant="dataSmall" mono weight={600}>{fitness.tsb.toFixed(1)}</Text></dd>
            </div>
            {threshold && <div>
              <dt><Text variant="caption" tone="tertiary"><GlossaryText>{threshold.label}</GlossaryText></Text></dt>
              <dd><Text variant="dataSmall" mono weight={600}>{threshold.value}</Text></dd>
            </div>}
          </dl>
        ) : (fitness || !conditionSummary) ? (
          <Text as="p" variant="bodySmall" mono>
            {/* 「데이터 부족」을 누르면 운동 기록을 들여오는 연결 화면으로 간다. */}
            <Resolvable resolve={{ to: "/settings/connections" }}>{t("sidebar.fitness.insufficient")}</Resolvable>
          </Text>
        ) : null}
        {!mobile && !(threshold && fitness && fitness.ctl > 0) && thresholdSummary}
      </div>
    </Card>
  );
  const goalSlot = <HomeGoalSummary discipline={discipline} monthlyFlowPercent={monthlyFlowPercent} monthlyKm={monthlyKm} weeklyAverageKm={weeklyAverageKm} />;
  const recapSlot = runningRecap && <div data-testid="H2-3-4">{runningRecap}</div>;
  const weeklyDetailSlot = weeklyDetails && <div className="home-today-weekly" data-testid="H2-3-2">{weeklyDetails}</div>;
  if (part === "insights") {
    // 긴 기간에서 짧은 기간 순: 연간 회고(안내) → 이번 달 → 주간(최근 12주) → 지난주 러닝 회고. 그 아래 최근 7일 활동은 DashboardPage 가 둔다.
    const guidanceSlot = guidance && <Card padding="compact" data-testid="H2-5-1" data-home-slot="guidance">{guidance}</Card>;
    const insightSlots = <>{guidanceSlot}{goalSlot}{weeklyDetailSlot}{recapSlot}</>;
    return <div className="home-today-strip home-today-strip--insights" data-testid="home-today-insights">{insightSlots}</div>;
  }
  const secondarySlots = <div className="home-today-secondary">
    {secondaryDetails}
    <HomeUpcomingEvents />
  </div>;
  return <div className="home-today-strip" data-testid="home-today-strip">{conditionSlot}<HomeTodaySummary discipline={discipline} />{afterToday}{secondarySlots}</div>;
}
