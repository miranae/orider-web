import { CalendarDays } from "lucide-react";
import { DateField } from "../components/redesign";
import GlossaryText from "../components/common/GlossaryText";
import ParentLink from "../components/ParentLink";
import { LocalizedLink } from "../components/LocalizedLink";
import { useSearchParams } from "react-router-dom";
import { goalCreatedPath } from "../utils/internalReturnPath";
import { useId, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { usePlanGoalChangeNotifier } from '../hooks/usePlanGoalChangeNotifier';
import { useLocalizedNavigate as useNavigate } from '../hooks/useLocalizedNavigate';
import PermissionGate from '../components/redesign/states/PermissionGate';
import { Button, Card, Field, Input, Text } from '../theme/components';
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { buildClimbGoalRequest, climbGoalDateBounds, climbGoalInputIssue } from '../features/training/climbGoal';
import { ICON_SIZE } from '../theme/tokens/icon';

export default function ClimbGoalSetupPage({ embedded = false }: { embedded?: boolean }) {
  const { functions } = useFirebaseServices();
  const { t } = useTranslation('training');
  const { user, loading: authLoading, signIn } = useAuth();
  const notifyGoalChanged = usePlanGoalChangeNotifier();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [name, setName] = useState('');
  const [duration, setDuration] = useState('20');
  const [wkg, setWkg] = useState('');
  const [date, setDate] = useState('');
  const [sessions, setSessions] = useState('4');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(false);
  const [hintReady, setHintReady] = useState(false);
  const dateBounds = climbGoalDateBounds();
  const fieldId = useId();

  if (authLoading && !user) return <Text as="div" variant="body" style={{ padding: embedded ? 'var(--space-4) 0' : 'var(--space-6)', color: 'var(--ink-3)' }}>{t('climbGoal.loading')}</Text>;
  if (!user || user.isAnonymous) return <PermissionGate title={t('climbGoal.loginTitle')} description={t('climbGoal.loginDescription')} actionLabel={t('climbGoal.loginAction')} onAction={() => { void signIn(); }} />;

  const input = {
    climbName: name, climbDurationMin: Number(duration), targetWkg: wkg ? Number(wkg) : undefined,
    targetDate: date, weeklySessions: Number(sessions) as 1 | 2 | 3 | 4 | 5 | 6,
  };
  const issue = climbGoalInputIssue(input);
  // 첫 화면에서는 안내를 숨긴다. 입력칸을 지나갔거나 버튼에 다가가면 보인다.
  const hintId = hintReady && issue && !submitting ? `${fieldId}-hint` : undefined;
  const showHint = () => setHintReady(true);

  const submit = async () => {
    try {
      setSubmitting(true); setError(false);
      const payload = buildClimbGoalRequest(input);
      const result = await httpsCallable(functions, 'createGoal')(payload);
      notifyGoalChanged('bike');
      navigate(goalCreatedPath(searchParams, "bike", (result.data as { goalId: string }).goalId));
    } catch { setError(true); setSubmitting(false); }
  };

  return <div style={{ maxWidth: 640, margin: '0 auto', padding: embedded ? 'var(--space-4) 0' : 'var(--space-6)' }}>
    {/* 생성 요청 중에는 취소 버튼처럼 상위 링크도 막는다 — 떠난 뒤 늦은 응답이 화면을 바꾸지 않게. */}
    {!embedded && <ParentLink to="/coach/goals" label={t("common:nav.goals")} onClick={(event) => { if (submitting) event.preventDefault(); }} />}
    <Text as={embedded ? "h2" : "h1"} variant={embedded ? "title" : "pageTitle"}>{t('climbGoal.title')}</Text>
    <Text as="p" variant="body" style={{ color: 'var(--ink-3)', marginTop: 'var(--space-2)' }}>{t('climbGoal.description')}</Text>
    <Card data-testid="K3-4-1" onChange={showHint} onBlur={showHint} style={{ marginTop: 'var(--space-5)', display: 'grid', gap: 'var(--space-4)' }}>
      <Field label={t('climbGoal.name')} htmlFor={`${fieldId}-name`}><Input id={`${fieldId}-name`} style={{ height: 'var(--dim-button-height)' }} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
      <Field label={t('climbGoal.duration')} htmlFor={`${fieldId}-duration`}><Input id={`${fieldId}-duration`} style={{ height: 'var(--dim-button-height)' }} type="number" min={3} max={240} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
      <Field label={t('climbGoal.wkg')} hint={<GlossaryText>W/kg</GlossaryText>} htmlFor={`${fieldId}-wkg`}><Input id={`${fieldId}-wkg`} style={{ height: 'var(--dim-button-height)' }} type="number" min={1} max={8} step={0.1} value={wkg} onChange={(e) => setWkg(e.target.value)} /></Field>
      <Field label={t('climbGoal.date')} htmlFor={`${fieldId}-date`}><DateField id={`${fieldId}-date`} portal icon={<CalendarDays size={ICON_SIZE.md} />} presets={false} min={dateBounds.min} max={dateBounds.max} value={date} onChange={setDate} /></Field>
      <Field label={t('climbGoal.sessions')} htmlFor={`${fieldId}-sessions`}><Input id={`${fieldId}-sessions`} style={{ height: 'var(--dim-button-height)' }} type="number" min={1} max={6} value={sessions} onChange={(e) => setSessions(e.target.value)} /></Field>
      <LocalizedLink data-testid="K3-4-3" to="/explore/segments">{t("goalHub.pickSegment")}</LocalizedLink>
      {error && <Text role="alert" variant="caption" style={{ color: 'var(--rose)' }}>{t('climbGoal.error')}</Text>}
      {/* 안내는 버튼 아래에 둔다 — 다가갈 때 나타나도 버튼이 밀리지 않는다. */}
      <div onPointerEnter={showHint} style={{ display: 'grid', gap: 'var(--space-2)' }}>
        <Button data-testid="K3-4-2" variant="primary" aria-describedby={hintId}
          onClick={() => { void submit(); }} disabled={submitting || issue !== null}>{t('climbGoal.submit')}</Button>
        {hintId && <Text id={hintId} variant="caption" tone="secondary">{t(`setupHint.${issue}`)}</Text>}
      </div>
      {!embedded && <Button variant="ghost" disabled={submitting} onClick={() => navigate('/coach/goals', { replace: true })}>{t('common:button.cancel')}</Button>}
    </Card>
  </div>;
}
