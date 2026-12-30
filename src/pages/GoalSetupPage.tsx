import ParentLink from "../components/ParentLink";
import { preserveActionPosition } from "../utils/preserveActionPosition";
import { isSportUiEnabled } from "../config/sportFeatures";
import { useGoalFitnessInputs } from "../hooks/useGoalFitnessInputs";
import { GoalInputNotice } from "../components/training/GoalInputNotice";
import GoalHub from "./GoalHub";
import { normalizePlanSport } from "../hooks/usePlanModel";
import { useGoalCreatedNavigation } from "../hooks/useGoalCreatedNavigation";
import { useEffect, useId, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { httpsCallable } from "firebase/functions";
import { usePlanGoalChangeNotifier } from "../hooks/usePlanGoalChangeNotifier";
import { doc, getDoc } from "firebase/firestore";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import { useCourses } from "../hooks/useCourses";
import { useCourseSearch } from "../features/courses/useCourseSearch";
import CourseSearchStatus from "../features/courses/CourseSearchStatus";
import { GoalDetailsStep, PlanPreviewStep, RunGoalSetupWizard } from "../components/training";
import DisciplineTabs from "../components/redesign/DisciplineTabs";
import PermissionGate from "../components/redesign/states/PermissionGate";
import type { GoalDetailsStepValue } from "../components/training/GoalDetailsStep";
import type { FeasibilityLabel } from "@shared/types/goal";

// ── Feasibility 계산 (클라이언트 미리보기용 — 서버 버전이 권위 있는 값) ──────

import { calcFeasibility as calcFeasibilityCore } from "@shared/training/feasibility";
import { Alert, Button, buttonClass, Card, Chip, Input, Text } from "../theme/components";

interface FeasibilityResult {
  label: FeasibilityLabel;
  requiredWkg: number;
  sustainableWkg: number;
  gapWkg: number;
  fatigueAdjustmentPct?: number;
}

function calcFeasibility(
  courseDist: number, // km
  courseElev: number, // m
  courseClimbs: Array<{ gain: number; dist: number; cat: number }> | undefined,
  goalDetails: GoalDetailsStepValue,
  ftpW: number,
  weightKg: number,
  userTsb?: number | null,
): FeasibilityResult {
  const isCompletion = goalDetails.eventType === 'completion'
    || !goalDetails.targetDurationMin
    || goalDetails.targetDurationMin <= 0;
  // 완주는 가상 20km/h로 평가하여 코스 난이도 가시화 (서버는 항상 on_track)
  const targetMin = isCompletion
    ? (courseDist > 0 ? (courseDist / 20) * 60 : 60)
    : goalDetails.targetDurationMin!;
  const r = calcFeasibilityCore({
    course: { dist: courseDist, elev: courseElev, climbs: courseClimbs },
    target: { eventType: isCompletion ? 'time' : goalDetails.eventType, targetDurationMin: targetMin },
    snap: { ftp: ftpW, weightKg },
    fitness: userTsb != null ? { tsb: userTsb } : null,
  });
  return {
    label: r.label,
    requiredWkg: r.requiredWkg ?? 0,
    sustainableWkg: r.sustainableWkg ?? 0,
    gapWkg: r.gapWkg ?? 0,
    fatigueAdjustmentPct: r.fatigueAdjustmentPct,
  };
}

// ── 난이도 계산 ──────────────────────────────────────────────────────

function getDifficulty(distM: number, elevM: number, labels: { easy: string; mid: string; hard: string; hc: string }): { label: string; color: string } {
  const distKm = distM / 1000;
  if (distKm === 0) return { label: labels.easy, color: "var(--lime)" };
  const mpk = elevM / distKm;
  if (mpk > 20) return { label: labels.hc, color: "var(--rose)" };
  if (mpk > 12) return { label: labels.hard, color: "var(--amber)" };
  if (mpk > 6)  return { label: labels.mid, color: "var(--aqua)" };
  return { label: labels.easy, color: "var(--lime)" };
}

// ── Stepper ───────────────────────────────────────────────────────────

interface StepperProps {
  current: number;
  steps: string[];
}

function Stepper({ current, steps }: StepperProps) {
  const { t } = useTranslation('training');
  return (
    <div data-testid="K3-3-1" className="goal-setup-stepper"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 0,
        padding: "var(--space-4) var(--space-5)",
        background: "var(--bg-1)",
        border: "1px solid var(--line-soft)",
        borderRadius: "var(--r-lg)",
        marginBottom: 'var(--space-4)',
      }}
    >
      <style>{`
        .goal-setup-stepper__step { display: flex; align-items: center; flex: 1 1 0; }
        .goal-setup-stepper__step:last-child { flex: 0 0 auto; }
        .goal-setup-stepper__label { display: flex; align-items: center; gap: var(--space-2); flex-shrink: 0; }
        @media (max-width: 36rem) {
          .goal-setup-stepper { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-2) !important; padding-inline: var(--space-3) !important; }
          .goal-setup-stepper__step { min-width: 0; justify-content: center; align-self: start; }
          .goal-setup-stepper__label { flex-direction: column; text-align: center; min-width: 0; flex-shrink: 1; }
          .goal-setup-stepper__label > div:last-child { min-width: 0; word-break: keep-all; overflow-wrap: anywhere; }
          .goal-setup-stepper__connector { display: none; }
        }
      `}</style>
      {steps.map((label, idx) => {
        const n = idx + 1;
        const done = current > n;
        const active = current === n;
        const isLast = idx === steps.length - 1;

        return (
          <div key={n} className="goal-setup-stepper__step">
            {/* Dot + label */}
            <div className="goal-setup-stepper__label">
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "50%",
                  background: done
                    ? "var(--lime)"
                    : active
                    ? "var(--bg-2)"
                    : "var(--bg-1)",
                  border: `1px solid ${done || active ? "var(--lime)" : "var(--line-soft)"}`,
                  color: done
                    ? "var(--primary-fg)"
                    : active
                    ? "var(--lime)"
                    : "var(--ink-3)",
                  display: "grid",
                  placeItems: "center",
                  fontSize: "var(--fs-xs)",
                  fontFamily: "var(--font-mono)",
                  fontWeight: 600,
                  flexShrink: 0,
                }}
              >
                {done ? (
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                    <path d="M2.5 7l3 3 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  n
                )}
              </div>
              <div>
                <Text as="div" variant="caption">{t('goals.stepLabel')} {n}</Text>
                <div
                  style={{
                    fontSize: "var(--fs-sm)",
                    fontWeight: 500,
                    color: active || done ? "var(--ink-0)" : "var(--ink-3)",
                  }}
                >
                  {label}
                </div>
              </div>
            </div>
            {/* Connector */}
            {!isLast && (
              <div className="goal-setup-stepper__connector"
                style={{
                  flex: 1,
                  height: 1,
                  background: done ? "var(--lime)" : "var(--line-soft)",
                  margin: "0 16px",
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── CourseSelectStep ─────────────────────────────────────────────────

interface CourseSelectStepProps {
  selectedId: string | null;
  selected: { name: string; dist: number; elev: number; climbs?: Array<{ gain: number; dist: number; cat: number }> } | null;
  onSelect: (id: string, course: { name: string; dist: number; elev: number; climbs?: Array<{ gain: number; dist: number; cat: number }> }) => void;
}

function CourseSelectStep({ selectedId, selected, onSelect }: CourseSelectStepProps) {
  const { t } = useTranslation('training');
  const { t: tCommon } = useTranslation('common');
  const difficultyLabels = {
    easy: tCommon('difficulty.easy'),
    mid: tCommon('difficulty.mid'),
    hard: tCommon('difficulty.hard'),
    hc: tCommon('difficulty.hc'),
  };
  const { courses, loading, error, retry, search, hasMore, loadingMore, loadMore } = useCourses();
  const [searchQuery, setSearchQuery] = useState("");
  const searchId = useId();
  const found = useCourseSearch(searchQuery, search);

  if (loading) {
    return (
      <Card padding="none" style={{ padding: "var(--space-4)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "var(--space-2)" }}>
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              style={{
                height: 100,
                background: "var(--bg-2)",
                borderRadius: "var(--r-md)",
                border: "1px solid var(--line-soft)",
                opacity: 0.6,
              }}
            />
          ))}
        </div>
      </Card>
    );
  }

  if (error) {
    return <Alert variant="warning" title={t('goals.courseLoadFailed')}>
      <Button size="sm" type="button" variant="outline" onClick={() => retry()}>{t('goals.courseRetry')}</Button>
    </Alert>;
  }

  if (courses.length === 0) {
    return (
      <Card padding="none" style={{ padding: "var(--space-8)", textAlign: "center" }}>
        <div style={{ fontSize: "var(--fs-5xl)", marginBottom: 'var(--space-3)' }}>🗺️</div>
        <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-1)", marginBottom: "var(--space-1-5)" }}>
          {t('goals.courseEmpty')}
        </div>
        <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-3)" }}>
          {t('goals.courseEmptyDesc')}
        </div>
        <Link to="/course/create" className={buttonClass({ variant: "primary" })} style={{ marginTop: "var(--space-4)" }}>{t("goals.courseCreateAction")}</Link>
      </Card>
    );
  }

  // 서버 검색으로 고른 코스는 불러온 목록에 없다 — 검색어를 지워도 선택이 보이게 맨 앞에 둔다.
  const filtered = !found.active && selectedId && selected && !found.results.some((c) => c.id === selectedId)
    ? [{ id: selectedId, name: selected.name, distance: selected.dist * 1000, elevationGain: selected.elev, climbs: selected.climbs, regions: [] }, ...found.results]
    : found.results;
  const more = found.active
    ? { visible: found.hasMore, loading: found.loadingMore, load: found.loadMore }
    : { visible: hasMore, loading: loadingMore, load: loadMore };

  return (
    <Card padding="none" style={{ padding: "var(--space-4)" }}>
      {/* Section header + 검색 */}
      <div style={{ marginBottom: 'var(--space-4)' }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 'var(--space-3)', marginBottom: 'var(--space-2)' }}>
          <div>
            <div style={{ fontSize: "var(--fs-sm)", fontWeight: 700, color: "var(--ink-0)", marginBottom: 'var(--space-1)' }}>
              {t('goals.courseSelectInstructions')}
            </div>
            <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)" }}>
              {t('goals.courseSelectDetail')}
            </div>
          </div>
          <label htmlFor={searchId} style={{ display: 'grid', gap: 'var(--space-1)', width: 'min(100%, 20rem)', minWidth: 0 }}>
            <Text variant="bodySmall">{t('goals.courseSearchLabel')}</Text>
            <Input id={searchId} type="search" placeholder={t('goals.courseSearchPlaceholder')}
              value={searchQuery} onChange={event => setSearchQuery(event.target.value)}
              style={{ minHeight: 'var(--dim-button-height)' }} />
          </label>
        </div>
      </div>

      {/* Course grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: "var(--space-2)", maxHeight: 400, overflowY: "auto", paddingRight: 'var(--space-1)' }}>
        {filtered.map((c) => {
          const sel = c.id === selectedId;
          const distKm = (c.distance / 1000).toFixed(1);
          const elevM = Math.round(c.elevationGain);
          const diff = getDifficulty(c.distance, c.elevationGain, difficultyLabels);

          return (
            <button
              key={c.id}
              onClick={() => onSelect(c.id, { name: c.name, dist: c.distance / 1000, elev: c.elevationGain, climbs: c.climbs })}
              style={{
                textAlign: "left",
                padding: 'var(--space-4)',
                borderRadius: "var(--r-md)",
                background: sel ? "var(--accent-soft-bg)" : "var(--bg-2)",
                border: `${sel ? 2 : 1}px solid ${sel ? "var(--lime)" : "var(--line-soft)"}`,
                cursor: "pointer",
                transition: "border-color .12s, background .12s",
              }}
            >
              {/* Name + difficulty */}
              <div style={{ display: "flex", alignItems: "center", gap: 'var(--space-2)', marginBottom: "var(--space-1-5)" }}>
                <span
                  style={{
                    fontSize: "var(--fs-sm)",
                    fontWeight: 600,
                    color: "var(--ink-0)",
                    flex: 1,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {c.name}
                </span>
                <Chip
                  style={{ color: diff.color, borderColor: diff.color }}
                >
                  {diff.label}
                </Chip>
              </div>

              {/* Region */}
              {c.regions && c.regions.length > 0 && (
                <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", marginBottom: 'var(--space-2)' }}>
                  {c.regions.join(" · ")}
                </div>
              )}

              {/* Stats */}
              <div
                style={{
                  display: "flex",
                  gap: "var(--space-3)",
                  fontSize: "var(--fs-xs)",
                  fontFamily: "var(--font-mono)",
                }}
              >
                <span>
                  <span style={{ color: "var(--ink-3)" }}>{t('goals.distanceLabel')} </span>
                  <span style={{ color: "var(--ink-0)" }}>{distKm} km</span>
                </span>
                <span>
                  <span style={{ color: "var(--ink-3)" }}>↑ </span>
                  <span style={{ color: "var(--ink-0)" }}>{elevM} m</span>
                </span>
              </div>
            </button>
          );
        })}
        <div style={{ gridColumn: "1 / -1", textAlign: "center" }}>
          <CourseSearchStatus search={found} query={searchQuery} />
          {more.visible && <Button size="sm" variant="secondary" disabled={more.loading} onClick={() => void more.load()}>{t("common:button.more")}</Button>}
        </div>
      </div>

      {/* 새 코스 만들기 */}
      <Link
        to="/course/create"
        style={{
          padding: "var(--space-3)",
          background: "var(--bg-2)",
          border: "1px dashed var(--line)",
          borderRadius: "var(--r-md)",
          marginTop: 'var(--space-4)',
          fontSize: "var(--fs-xs)",
          color: "var(--lime)",
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          cursor: "pointer",
          textDecoration: "none",
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-3)"; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = "var(--bg-2)"; }}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style={{ flexShrink: 0 }}>
          <path d="M7 1v12M1 7h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        {t('goals.courseCreateLink')}
      </Link>
    </Card>
  );
}


// ── WizardFooter ─────────────────────────────────────────────────────

interface WizardFooterProps {
  step: number;
  canNext: boolean;
  /** 비활성 "다음" 의 남은 조건 한 줄. */
  nextHint: string | null;
  submitting: boolean;
  onCancel?: () => void;
  onPrev: () => void;
  onNext: () => void;
  onStart: () => void;
}

function WizardFooter({ step, canNext, nextHint, submitting, onCancel, onPrev, onNext, onStart }: WizardFooterProps) {
  const { t } = useTranslation('training');
  const hintId = useId();
  return (
    <>
    {nextHint && <Text id={hintId} as="p" variant="caption" tone="secondary" style={{ marginTop: 'var(--space-4)', textAlign: 'end' }}>{nextHint}</Text>}
    <div onPointerDown={preserveActionPosition} className="mobile-form-actions"
      style={{
        display: "flex",
        gap: "var(--space-2)",
        marginTop: 'var(--space-6)',
        padding: 'var(--space-3) 0',
        background: "linear-gradient(180deg, color-mix(in oklch, var(--bg-1) 0%, transparent) 0%, var(--bg-1) 30%)",
        borderTop: "1px solid var(--line-soft)",
        zIndex: 5,
      }}
    >
      {onCancel && <Button variant="ghost" disabled={submitting} onClick={onCancel}>{t('common:button.cancel')}</Button>}
      <Button variant="ghost"
        onClick={onPrev}
        disabled={step === 1}
        aria-hidden={step === 1 || undefined}
        style={{ opacity: step === 1 ? 0 : 1, pointerEvents: step === 1 ? "none" : "auto" }}
      >
        {t('footerButtons.prev')}
      </Button>
      <div style={{ flex: 1 }} />
      {step < 3 ? (
        <Button variant="primary"
          onClick={onNext}
          disabled={!canNext}
          aria-describedby={nextHint ? hintId : undefined}
        >
          {t('footerButtons.next')}
        </Button>
      ) : (
        <Button variant="primary" onClick={onStart} disabled={submitting}>
          {t('footerButtons.start')}
        </Button>
      )}
    </div>
    </>
  );
}

// ── Main Page ────────────────────────────────────────────────────────

export default function GoalSetupPage() {
  const location = useLocation();
  return (/\/coach\/goals$/.test(location.pathname) || new URLSearchParams(location.search).get("page") === "goals") ? <GoalHub wizard={<GoalWizard embedded />} /> : <GoalWizard />;
}

function GoalWizard({ embedded = false }: { embedded?: boolean }) {
  const { firestore, functions } = useFirebaseServices();
  const { t } = useTranslation('training');
  const { t: tCommon } = useTranslation('common');
  const { user, loading: authLoading, signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const discipline = normalizePlanSport(isSportUiEnabled(searchParams.get("sport") ?? "bike") ? searchParams.get("sport") : "bike");
  const [step, setStep] = useState(1);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [selectedCourse, setSelectedCourse] = useState<{ name: string; dist: number; elev: number; climbs?: Array<{ gain: number; dist: number; cat: number }> } | null>(null);
  const [goalDetails, setGoalDetails] = useState<GoalDetailsStepValue>({
    eventType: "completion",
    eventDate: "",
    targetDurationMin: undefined,
    weeklySessions: 4,
  });
  const [submitting, setSubmitting] = useState(false);
  const [runSubmitting, setRunSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const notifyGoalChanged = usePlanGoalChangeNotifier();
  const openCreatedGoal = useGoalCreatedNavigation();

  const inputs = useGoalFitnessInputs();
  const userFtp = inputs.ftp;
  const userWeightKg = inputs.weightKg;

  // 현재 TSB 로드 (fitness/projection 첫 series의 tsb, 없으면 null) — feasibility에 피로도 반영
  const [userTsb, setUserTsb] = useState<number | null>(null);
  useEffect(() => {
    if (!user || user.isAnonymous) { setUserTsb(null); return; }
    let cancelled = false;
    (async () => {
      try {
        // 종목별 → 호환용 단일 문서 폴백
        const refs = [
          doc(firestore, "users", user.uid, "fitness", `projection_${discipline}`),
          doc(firestore, "users", user.uid, "fitness", "projection"),
        ];
        const STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7일 이상 오래된 projection은 신선도 부족으로 무시
        for (const ref of refs) {
          const snap = await getDoc(ref);
          if (!snap.exists()) continue;
          const data = snap.data() as {
            series?: Array<{ tsb?: number }>;
            currentTsb?: number;
            computedAt?: number;
          };
          if (data.computedAt && Date.now() - data.computedAt > STALE_MS) continue;
          // 서버가 currentTsb를 저장하면 그걸 우선 (실측 현재값), 없으면 series 첫 항목으로 폴백
          const tsb = typeof data.currentTsb === "number" ? data.currentTsb : data.series?.[0]?.tsb;
          if (typeof tsb === "number" && Number.isFinite(tsb)) {
            if (!cancelled) setUserTsb(tsb);
            return;
          }
        }
        if (!cancelled) setUserTsb(null);
      } catch {
        if (!cancelled) setUserTsb(null);
      }
    })();
    return () => { cancelled = true; };
  }, [user, discipline]);

  // Step 3: 실시간 feasibility 계산 (goalDetails 변경 시 재계산)
  const feasibility: FeasibilityResult | null = selectedCourse
    ? calcFeasibility(selectedCourse.dist, selectedCourse.elev, selectedCourse.climbs, goalDetails, userFtp, userWeightKg, userTsb)
    : null;

  const nextHint =
    step === 1 && selectedCourseId === null ? t('setupHint.selectCourse') :
    step === 2 && goalDetails.eventDate === "" ? t('setupHint.selectDate') :
    null;
  const canNext = nextHint === null;
  // 복귀 경로는 현재 종목을 유지한다 — 빠지면 GoalHub 가 기본 종목(사이클)을 보여 준다.
  const goalsPath = `/coach/goals?sport=${discipline}`;
  const cancel = embedded ? undefined : () => navigate(goalsPath, { replace: true });
  // 생성 요청 중에는 취소 버튼처럼 상위 링크도 막는다 — 떠난 뒤 늦은 응답이 화면을 바꾸지 않게.
  const blockParentLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (submitting || runSubmitting) event.preventDefault();
  };

  if (authLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 border-4 border-[var(--lime)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user || user.isAnonymous) {
    return (
      <div style={{ maxWidth: 720, margin: "0 auto", padding: "48px 24px" }}>
        <PermissionGate
          title={t("goals.loginRequiredTitle")}
          description={t("goals.loginRequiredDescription")}
          actionLabel={tCommon("button.loginGoogle")}
          onAction={() => { void signIn(); }}
        />
      </div>
    );
  }

  const handleNext = () => setStep((s) => Math.min(3, s + 1));
  const handlePrev = () => setStep((s) => Math.max(1, s - 1));
  const handleStart = async () => {
    if (!selectedCourseId || submitting) return;
    setSubmitting(true);
    setCreateError(null);
    try {
      const createGoal = httpsCallable(functions, "createGoal");
      const result = await createGoal({
        courseId: selectedCourseId,
        eventType: goalDetails.eventType,
        eventDate: goalDetails.eventDate,
        targetDurationMin: goalDetails.targetDurationMin,
        weeklySessions: goalDetails.weeklySessions,
        discipline: discipline,
      });
      const data = result.data as { goalId: string };
      notifyGoalChanged(discipline);
      openCreatedGoal("bike", data.goalId);
    } catch (err) {
      logClientError('GoalSetupPage.handleStart', err, {
        courseId: selectedCourseId,
        eventType: goalDetails.eventType,
        eventDate: goalDetails.eventDate,
        weeklySessions: goalDetails.weeklySessions,
        discipline,
      });
      setCreateError(t('errors.creationError'));
    } finally {
      setSubmitting(false);
    }
  };

  const pageTitle = t(`goals.wizardTitle.${discipline}`);
  const pageSubtitle = t(`goals.wizardSubtitle.${discipline}`);
  const eyebrowLabel = t(`goals.eyebrowLabel.${discipline}`);

  return (
    <div style={{ maxWidth: 1080, margin: "0 auto", padding: embedded ? "var(--space-4) 0 var(--space-6)" : "0 0 var(--space-12)" }}>
      {/* 공통 헤더 */}
      <div style={{ marginBottom: 'var(--space-4)', paddingTop: 28 }}>
        {!embedded && <ParentLink to={goalsPath} label={tCommon('nav.goals')} onClick={blockParentLink} />}
        <div style={{ display: "flex", alignItems: "center", gap: 'var(--space-3)', marginBottom: "var(--space-1-5)", flexWrap: "wrap" }}>
          <Text as="div" variant="eyebrow">{eyebrowLabel}</Text>
          {!embedded && <DisciplineTabs disabledKeys={["swim"]} />}
        </div>
        <Text as={embedded ? "h2" : "h1"} variant={embedded ? "title" : "pageTitle"} style={{ margin: 0 }}>
          {pageTitle}
        </Text>
        <p style={{ fontSize: "var(--fs-sm)", color: "var(--ink-3)", marginTop: "var(--space-1-5)" }}>
          {pageSubtitle}
        </p>
      </div>

      {/* Wizard (discipline에 따라 교체) */}
      {discipline === 'run' && <RunGoalSetupWizard key="run" Stepper={Stepper} onCancel={cancel} onSubmittingChange={setRunSubmitting} />}
      {discipline === 'swim' && <Text as="p" role="status" variant="body">{t('add.swimUnavailable')}</Text>}
      {discipline === 'bike' && (
        <>
          {/* Stepper */}
          <Stepper current={step} steps={[t('goals.stepLabels.courseSelect'), t('goals.stepLabels.goalDetails'), t('goals.stepLabels.planPreview')]} />

          {/* Step content */}
          {step === 1 && (
            <div data-testid="K3-3-2"><CourseSelectStep
              selectedId={selectedCourseId}
              selected={selectedCourse}
              onSelect={(id, course) => { setSelectedCourseId(id); setSelectedCourse(course); }}
            /></div>
          )}
          {step === 2 && selectedCourse && (
            <GoalDetailsStep
              courseDist={selectedCourse.dist}
              courseElev={selectedCourse.elev}
              courseClimbs={selectedCourse.climbs}
              value={goalDetails}
              onChange={setGoalDetails}
              userFtp={userFtp}
              userWeightKg={userWeightKg}
              userTsb={userTsb}
            />
          )}
          {step === 3 && selectedCourse && (
            <div data-testid="K3-3-6"><GoalInputNotice assumed={inputs.ftpSource === "assumed" || inputs.weightSource === "assumed"} estimated={inputs.ftpSource === "pdc_estimate"} /><PlanPreviewStep
              goal={{
                courseName: selectedCourse.name,
                courseDist: selectedCourse.dist,
                courseElev: selectedCourse.elev,
                eventType: goalDetails.eventType,
                eventDate: goalDetails.eventDate,
                targetDurationMin: goalDetails.targetDurationMin,
                weeklySessions: goalDetails.weeklySessions,
              }}
              feasibility={feasibility ?? { label: "on_track" }}
              loading={submitting}
            /></div>
          )}

          {step === 2 && <GoalInputNotice assumed={inputs.ftpSource === "assumed" || inputs.weightSource === "assumed"} estimated={inputs.ftpSource === "pdc_estimate"} />}
          {/* 오류 메시지 */}
          {createError && (
            <div data-testid="K3-3-8"
              style={{
                marginTop: 'var(--space-4)',
                padding: "var(--space-3) var(--space-4)",
                background: "color-mix(in oklch, var(--rose) 10%, var(--bg-1))",
                border: "1px solid var(--rose)",
                borderRadius: "var(--r-md)",
                fontSize: "var(--fs-sm)",
                color: "var(--rose)",
              }}
            >
              {createError}
            </div>
          )}

          {/* Footer nav */}
          <WizardFooter
            step={step}
            canNext={canNext}
            nextHint={nextHint}
            onCancel={cancel}
            submitting={submitting}
            onPrev={handlePrev}
            onNext={handleNext}
            onStart={handleStart}
          />
        </>
      )}
    </div>
  );
}
