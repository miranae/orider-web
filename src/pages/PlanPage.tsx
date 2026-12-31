import { useEmbeddedMode } from "../embedded/EmbeddedNavigationContext";
import { EmbeddedBackButton } from "../embedded/EmbeddedBackButton";
import { embeddedNavigationDepth } from "../embedded/navigationDepth";
import { isSportUiEnabled } from "../config/sportFeatures";
import PlanComparisonReturn from "../features/training/plan/PlanComparisonReturn";
import PlanRecordNavigation, { isPlanRecordTabState } from "../features/training/plan/PlanRecordNavigation";
import PlanLoadComparison from "../features/training/plan/PlanLoadComparisonPanel";
import { Button, Text } from "../theme/components";
import { planDayKey } from "@shared/training/planDate";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams, useLocation } from "react-router-dom";
import { doc, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import type { PlanDay } from "@shared/types/goal";
import RunPlanPreview from "../components/activity/RunPlanPreview";
import { useRunPlanTarget } from "../hooks/useRunPlanTarget";
import MobilePlanPage from "../components/mobile/MobilePlanPage";
import WorkoutEditModal from "../components/training/WorkoutEditModal";
import AdaptationBanner from "../components/training/AdaptationBanner";
import GuestValuePreview from "../components/guest/GuestValuePreview";
import { useAuth } from "../contexts/AuthContext";
import { usePlanGoalChangeNotifier } from "../hooks/usePlanGoalChangeNotifier";
import { useDialog } from "../contexts/DialogContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useToast } from "../contexts/ToastContext";
import PlanPresentation from "../features/training/plan/PlanPresentation";
import Run30EnrollCard from "../features/training/run30/Run30EnrollCard";
import Run30ProgramView from "../features/training/run30/Run30ProgramView";
import type { Run30StartMode } from "../features/training/run30/run30Start";
import { useRun30Program, type Run30ProgramState } from "../features/training/run30/useRun30Program";
import DisciplineTabs from "../components/redesign/DisciplineTabs";
import { ErrorState } from "../components/redesign";
import TodayTrainingDecisionCard from "../features/trainingDecision/TodayTrainingDecisionCard";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import { useMobile } from "../hooks/useMobile";
import { usePlanModel } from "../hooks/usePlanModel";
import { sportSwitchProps, useHeldDuringSportSwitch } from "../hooks/useHeldDuringSportSwitch";
import { useConfirmedPlan } from "../features/training/plan/useConfirmedPlan";
import { logClientError } from "../services/errorLogger";
import { downloadICS, generateICS } from "../utils/icsExport";

/*
 * Layout invariants now live in PlanPresentation:
 * PLAN_WEEK_GRID_COLUMNS = '80px repeat(7, minmax(72px, 1fr)) 100px'
 * overflowX: 'auto'
 * mobilePlanViewModel is shared by full-page and embedded rendering there.
 */

const WEB_START_MODE: Run30StartMode = { kind: "web" };

export default function PlanPage() {
  const [params] = useSearchParams();
  const requested = params.get("sport");
  const model = usePlanModel(requested === "run" || requested === "swim" && isSportUiEnabled(requested) ? requested : "bike");
  const { user } = useAuth();
  const run30 = useRun30Program(model.discipline === "run" && user != null);
  const showsCache = model.cacheHit && model.goal !== null;
  const programReady = model.discipline === "run" && run30.status === "ready" && run30.program !== null;
  const waiting = !programReady && model.loading && !showsCache || model.discipline === "run" && run30.status === "loading" && !showsCache;
  const held = useHeldDuringSportSwitch({ model, run30 }, {
    uid: user?.uid,
    sport: model.discipline,
    status: waiting ? "waiting" : programReady ? "ready" : model.loadError || run30.status === "error" ? "failed" : "ready",
  });
  const shown = held ?? { model, run30 };
  return <div className="sport-switch-surface" {...sportSwitchProps(held !== null)}><PlanView model={shown.model} run30={shown.run30} /></div>;
}

export function PlanView({ model, run30, startMode = WEB_START_MODE }: {
  model: ReturnType<typeof usePlanModel>;
  run30: Run30ProgramState;
  startMode?: Run30StartMode;
}) {
  const { t, i18n } = useTranslation("training");
  const { t: tActivity } = useTranslation("activity");
  const { t: tCommon } = useTranslation("common");
  const { user, profile } = useAuth();
  const notifyGoalChanged = usePlanGoalChangeNotifier();
  const { auth, firestore, functions } = useFirebaseServices();
  const { showToast } = useToast();
  const dialog = useDialog();
  const navigate = useNavigate();
  const isMobile = useMobile();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const embedded = useEmbeddedMode();
  const fromRecords = embedded && location.state?.embeddedCoachBack === "records";
  const requestedSport = searchParams.get("sport");
  const planSport = requestedSport === "run" || requestedSport === "swim" && isSportUiEnabled(requestedSport) ? requestedSport : "bike";
  useEffect(() => {
    if (requestedSport == null || requestedSport === planSport) return;
    const next = new URLSearchParams(searchParams);
    next.set("sport", planSport);
    navigate(`${location.pathname}?${next}${location.hash}`, { replace: true, state: location.state });
  }, [requestedSport, planSport, searchParams, navigate, location.pathname, location.hash]);
  const { discipline, goal, weeks, loading, loadError } = model;
  // 서버 관리 프로그램 목표는 계획 직접 쓰기(편집·추가·재생성·재설정·적응 적용)를 규칙이 거부한다.
  const serverManagedPlan = goal?.runProgram != null;
  const [mobileWeekOffset, setMobileWeekOffset] = useState(0);
  const runTarget = useRunPlanTarget(searchParams, user?.uid, user?.isAnonymous === true, goal, weeks, loading || (!model.freshLoaded && !loadError), loadError, model.isTodayCell, setMobileWeekOffset);
  const planConfirmed = useConfirmedPlan(user?.uid, discipline, goal?.id, model.freshLoaded !== false);
  const targetDate = searchParams.get("date");
  useEffect(() => {
    if (loading || searchParams.has("weekId") || searchParams.has("dayIndex") || !targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return;
    const target = weeks.findIndex(week => week.days.some(day => planDayKey(day.date) === targetDate));
    if (target < 0) return;
    const today = weeks.findIndex(week => week.days.some(model.isTodayCell));
    const future = weeks.findIndex(week => week.days.some(day => day.date >= Date.now()));
    const current = today >= 0 ? today : future >= 0 ? future : Math.max(0, weeks.length - 1);
    setMobileWeekOffset(target - current);
  }, [targetDate, weeks, loading, model.isTodayCell, searchParams]);
  // 날짜 딥링크는 그날 카드를 한 번만 화면 가운데로 옮긴다. 계획/기록 하위 탭 이동은 날짜 맥락만 들고 오고,
  // 종목 전환은 같은 날짜로 다시 그릴 뿐이라 스크롤하지 않는다 — 탭·종목을 바꿀 때마다 화면이 아래로 내려갔다.
  const scrolledPlanDate = useRef<string | null>(null);
  const arrivedByPlanRecordTab = isPlanRecordTabState(location.state);
  useEffect(() => {
    if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || loading || scrolledPlanDate.current === targetDate) return;
    if (arrivedByPlanRecordTab) { scrolledPlanDate.current = targetDate; return; }
    const frame = requestAnimationFrame(() => {
      const day = document.querySelector(`[data-plan-date="${targetDate}"]`);
      if (!day) return;
      day.scrollIntoView?.({ block: "center", behavior: "smooth" });
      scrolledPlanDate.current = targetDate;
    });
    return () => cancelAnimationFrame(frame);
  }, [targetDate, loading, mobileWeekOffset, weeks, arrivedByPlanRecordTab]);
  const [selectedDay, setSelectedDay] = useState<{
    owner: string;
    goalId: string;
    day: PlanDay;
    weekId: string;
    dayIndex: number;
  } | null>(null);

  const selectionOwner = `${user?.uid ?? ""}:${discipline}:${goal?.id ?? ""}`;
  useEffect(() => { setSelectedDay(null); }, [selectionOwner]);
  useEffect(() => { if (!location.state?.coachWorkout) setSelectedDay(null); }, [location.key, location.state]);

  const exportPlanIcs = () => {
    if (!goal) return;
    const ics = generateICS(weeks, goal.courseName, tActivity);
    downloadICS(ics, `orider-plan-${goal.courseName}.ics`);
  };

  const rerollPlan = async () => {
    if (!goal) return;
    if (!(await dialog.confirm(t("confirmations.rerollConfirm"), { destructive: true }))) return;
    try {
      const reroll = httpsCallable(functions, "rerollPlan");
      await reroll({ goalId: goal.id });
      notifyGoalChanged(discipline);
      model.retryLoad();
      setMobileWeekOffset(0);
      showToast(t("plan.rerollSuccess"));
    } catch (error) {
      logClientError("PlanPage.rerollPlan", error, { goalId: goal.id });
      showToast(t("errors.rerollError"), "error");
    }
  };

  const abandonGoal = async () => {
    if (!goal) return;
    if (!(await dialog.confirm(t("confirmations.abandonConfirm"), { destructive: true }))) return;
    try {
      await updateDoc(doc(firestore, "goals", goal.id), {
        status: "abandoned",
        updatedAt: Date.now(),
      });
      notifyGoalChanged(discipline);
      navigate("/");
    } catch (error) {
      logClientError("PlanPage.abandonGoal", error, { goalId: goal.id });
      showToast(t("errors.abandonError"), "error");
    }
  };

  const todayWeek = weeks.findIndex(week => week.days.some(model.isTodayCell));
  const futureWeek = weeks.findIndex(week => week.days.some(day => day.date >= Date.now()));
  const currentWeek = todayWeek >= 0 ? todayWeek : futureWeek >= 0 ? futureWeek : Math.max(0, weeks.length - 1);
  const visibleWeekIndex = Math.max(0, Math.min(weeks.length - 1, currentWeek + mobileWeekOffset));
  const renderPresentation = (decisionSlot?: ReactNode) => (
    <PlanPresentation
      model={model}
      selectedDate={targetDate ?? undefined}
      decisionSlot={decisionSlot}
      adaptationSlot={goal?.adaptationFlag && !serverManagedPlan ? (
        <AdaptationBanner
          goalId={goal.id}
          flag={goal.adaptationFlag}
          onChange={model.retryLoad}
        />
      ) : undefined}
      mobileWeekOffset={mobileWeekOffset}
      onMobileWeekOffsetChange={(offset) => {
        setMobileWeekOffset(offset);
        const day = weeks[Math.max(0, Math.min(weeks.length - 1, currentWeek + offset))]?.days[0];
        if (!day) return;
        const next = new URLSearchParams(searchParams);
        ["weekId", "dayIndex", "detail"].forEach(key => next.delete(key));
        next.set("date", planDayKey(day.date));
        navigate(`${location.pathname}?${next}${location.hash}`, { replace: embedded || undefined, state: location.state });
      }}
      onEditWorkout={serverManagedPlan ? undefined : (day, weekId, dayIndex) => {
        if (!goal) return;
        setSelectedDay({ owner: selectionOwner, goalId: goal.id, day, weekId, dayIndex });
        // 검토를 별도 이력으로 열어 닫기·뒤로가기에서 원래 비교 맥락을 복원한다.
        navigate(`${location.pathname}${location.search}${location.hash}`, {
          state: { ...location.state, coachWorkout: true }, preventScrollReset: true,
        });
      }}
      onIcsExport={exportPlanIcs}
      onReroll={serverManagedPlan ? undefined : rerollPlan}
      onGoalReset={serverManagedPlan ? undefined : () => navigate(`/coach/goals?sport=${discipline}&new=1&returnTo=${encodeURIComponent(`/coach/plan?sport=${discipline}`)}`, embedded ? { state: { embeddedCoachBack: "plan" } } : undefined)}
      onAbandon={abandonGoal}
      renderMobile={(props) => (
        <MobilePlanPage key={selectionOwner}
          dayLoads={props.dayLoads}
          loadState={props.loadState}
          nextAction={props.nextAction}
          decisionSlot={props.decisionSlot}
          comparisonSlot={isMobile ? loadComparisonPanel : undefined}
          selectedDate={props.selectedDate}
          currentWeek={props.currentWeek}
          weekLabel={props.weekLabel}
          goalId={serverManagedPlan ? undefined : goal?.id}
          goalTitle={props.goalTitle}
          goalDiscipline={props.goalDiscipline}
          goalDate={props.goalDate}
          daysLeft={props.daysLeft}
          adaptationFlag={goal?.adaptationFlag}
          onWeekPrev={props.onWeekPrev}
          onWeekNext={props.onWeekNext}
          onEditWorkout={props.onEditWorkout}
          onPlanUpdate={() => {
            model.retryLoad();
            setMobileWeekOffset(0);
          }}
          onIcsExport={exportPlanIcs}
          onReroll={serverManagedPlan ? undefined : rerollPlan}
        />
      )}
    />
  );

  if (!user) {
    return <GuestValuePreview kind="plan" lang={i18n.language} />;
  }

  const visibleDays = weeks[visibleWeekIndex]?.days ?? [];
  const selectedDate = selectedDay?.owner === selectionOwner ? planDayKey(selectedDay.day.date) : targetDate;
  const recordDate = selectedDate && (!model.goalMatchesDiscipline || visibleDays.some(day => planDayKey(day.date) === selectedDate))
    ? selectedDate : planDayKey(visibleDays[0]?.date ?? Date.now());
  const loadComparisonPanel = model.goalMatchesDiscipline && goal && weeks.length > 0 && !loading && !loadError && planConfirmed && !user.isAnonymous ? <PlanLoadComparison key={selectionOwner} uid={user.uid} discipline={discipline} weeks={weeks} selectedDate={targetDate ?? undefined} ftp={profile?.ftp} collapsible={isMobile} /> : null;
  const loadComparison = loadComparisonPanel && <div className="site-shell">{loadComparisonPanel}</div>;
  // 휴대폰은 제목 "계획" + 종목 탭, 짧은 하위 탭(계획 | 기록) 뒤에 바로 계획을 둔다. 계획 대비 기록은 이번 주 아래에 접어 둔다.
  const headerLoadComparison = isMobile ? null : loadComparison;
  const goalLink = <>{fromRecords && <EmbeddedBackButton onClick={() => {
    if (embeddedNavigationDepth(window.history) > 0) navigate(-1);
    else navigate(`/athlete/me/activities${location.state.embeddedRecordsSearch ?? "?view=calendar"}`, { replace: true });
  }} />}<PlanComparisonReturn /><header data-testid="K4-0" className="site-shell coach-page-header"><Text data-testid="K4-0-1" as="h1" variant="pageTitle">{t("planRecords.title")}</Text><div data-testid="K4-0-2"><DisciplineTabs value={planSport} disabledKeys={["swim"]} /></div></header>{discipline === "run" && headerLoadComparison}<PlanRecordNavigation date={recordDate} compact={isMobile} />{discipline !== "run" && headerLoadComparison}{model.goalMatchesDiscipline && weeks.length > 0 && (mobileWeekOffset !== 0 || targetDate) && <Button size="sm" variant="ghost" onClick={() => {
    setMobileWeekOffset(0);
    const next = new URLSearchParams(searchParams);
    ["date", "weekId", "dayIndex", "detail"].forEach(key => next.delete(key));
    navigate(`/coach/plan?${next}`, { replace: true, state: location.state });
  }}>{t("planRecords.currentPlan")} →</Button>}</>;
  const targetNotice = runTarget.unavailable ? <p role="status" className="text-[length:var(--fs-sm)]" style={{ color: "var(--ink-3)" }}>{tActivity("analysis.run.nextPlan.unavailable")}</p> : null;

  const refreshAfterProgramChange = async () => {
    await run30.refresh();
    model.retryLoad();
  };

  if (discipline === "run") {
    const run30Program = run30.status === "ready" ? run30.program : null;
    // 미리보기는 일반 계획 경로와 같은 위치에 둬서 Run30 조회가 끝나도 다시 마운트되지 않게 한다.
    const shell = (content: ReactNode) => (
      <>
        {goalLink}{targetNotice}
        {runTarget.session && <RunPlanPreview session={runTarget.session} onClose={runTarget.close} />}
        <div className="site-shell" style={{ paddingBottom: "var(--space-8)" }}>
          <div style={{ padding: "var(--space-4) 0 var(--space-3)", borderBottom: "1px solid var(--line-soft)", marginBottom: "var(--space-4)" }}>

          </div>
          {content}
        </div>
        {isMobile && loadComparison}
      </>
    );
    if (run30Program) {
      return shell(
        <Run30ProgramView api={run30.api} program={run30Program} onRefresh={refreshAfterProgramChange} startMode={startMode} />,
      );
    }
    if (run30.status === "loading" && !(model.cacheHit && goal)) {
      return shell(<p role="status" style={{ color: "var(--ink-3)" }}>{tCommon("button.loading")}</p>);
    }
    if (run30.status === "error" && !goal && !loading) {
      return shell(<ErrorState title={t("run30.errors.load")} onRetry={run30.retry} />);
    }
    if (!loading && !loadError && (!goal || goal.discipline !== "run")) {
      return shell(<Run30EnrollCard api={run30.api} variant="intro" onEnrolled={refreshAfterProgramChange} showCustomGoalLink />);
    }
  }

  const run30Offer = discipline === "run" && run30.status === "ready" && goal?.discipline === "run" && !serverManagedPlan
    ? <Run30EnrollCard api={run30.api} variant="offer" onEnrolled={refreshAfterProgramChange} />
    : null;

  if (!loading && loadError) {
    return <>{goalLink}{targetNotice}{renderPresentation(
      <TodayTrainingDecisionCard user={user} discipline={discipline} surface="plan" compact={isMobile} />,
    )}</>;
  }

  if (!loading && !goal) {
    return <>{goalLink}{targetNotice}{renderPresentation()}</>;
  }

  return (
    <>
      {goalLink}{targetNotice}
      {runTarget.session && <RunPlanPreview session={runTarget.session} onClose={runTarget.close} />}
      {renderPresentation(
        <>
          {run30Offer}
          <TodayTrainingDecisionCard user={user} discipline={discipline} surface="plan" compact={isMobile} />
        </>,
      )}
      {selectedDay?.owner === selectionOwner && goal && !serverManagedPlan && (
        <WorkoutEditModal
          day={selectedDay.day}
          weekId={selectedDay.weekId}
          weekAdjustmentReason={weeks.find((week) => week.id === selectedDay.weekId)?.adjustmentReason}
          dayIndex={selectedDay.dayIndex}
          goalId={selectedDay.goalId}
          goalDiscipline={goal.discipline as "bike" | "run" | "swim" | undefined}
          onClose={() => { setSelectedDay(null); if (location.state?.coachWorkout) navigate(-1); }}
          onUpdate={() => {
            setSelectedDay(null);
            if (isMobile) {
              model.retryLoad();
            } else {
              void model.refreshPlanWeeks().catch((error: unknown) => {
                logClientError("PlanPage.refreshAfterEdit", error, { goalId: selectedDay.goalId });
                // 알림 문구를 누르면 계획을 다시 불러온다 — 그사이 계정이 바뀌었으면 아무것도 하지 않는다.
                const requestUid = user?.uid;
                showToast(t("errors.planRefreshAfterSave"), "error", { resolve: { onClick: () => {
                  if (requestUid && auth.currentUser?.uid === requestUid) model.retryLoad();
                } } });
                model.retryLoad();
              });
            }
          }}
        />
      )}
    </>
  );
}
