import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useGroupMembers } from "../../hooks/useGroup";
import type { DepartureAction, DepartureDecision } from "../../services/clubMeetingDecision";
import { Alert, Button, Card, Checkbox, Field, Input, Select, Stack, Textarea } from "../../theme/components";
import { departureTimeLabel, validDecisionTime } from "./departureDecision";
import type { DepartureController } from "./useDepartureDecision";

export function DepartureDecisionSummary({ decision }: { decision: DepartureDecision }) {
  const { t, i18n } = useTranslation("clubMeeting");
  return <Card title={t("departure.title")}>
    <p>{t(`departure.status.${decision.decision}`)}</p>
    {decision.nextDecisionAtMs !== null && <p>{t("departure.nextAt", {
      time: departureTimeLabel(decision.nextDecisionAtMs, i18n.language),
    })}</p>}
    {decision.needsRecheck && <Alert variant="warning">{t("departure.recheck")}</Alert>}
  </Card>;
}

export function DepartureDecisionFeedback({ control }: { control: DepartureController }) {
  const { t } = useTranslation("clubMeeting");
  if (!control.problem) return null;
  return <Alert variant="warning">
    <Stack>
      <span>{t(`departure.error.${control.problem}`)}</span>
      <Stack direction="row" wrap>
        <Button disabled={control.saving || control.reading} onClick={control.reload}>{t("departure.reload")}</Button>
        {control.retry && <Button disabled={control.saving} onClick={control.retry}>{t("departure.retryRequest")}</Button>}
      </Stack>
    </Stack>
  </Alert>;
}

type Choice = Extract<DepartureAction, "proceed" | "pending" | "rescheduleDecision" | "cancel">;
const ownerChoices: Choice[] = ["proceed", "pending", "rescheduleDecision"];
const delegateChoices: Choice[] = [...ownerChoices, "cancel"];

export function DepartureDecisionActions({ decision, control, start, title, host, disabled }: {
  decision: DepartureDecision; control: DepartureController; start: number; title: string; host?: boolean; disabled?: boolean;
}) {
  const { t, i18n } = useTranslation("clubMeeting");
  const field = useId();
  const [choice, setChoice] = useState<Choice>();
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const choices = (host ? ownerChoices : delegateChoices).filter(action => decision.allowedActions.includes(action));
  const pendingChoice = choice === "pending" || choice === "rescheduleDecision";
  const next = validDecisionTime(time, start);
  const busy = disabled || control.saving || control.awaitingResolution || !Number.isFinite(start) || Date.now() >= start;
  if (!choices.length) return null;
  return <Stack>
    <Stack direction="row" wrap>
      {choices.map(action => <Button key={action} variant={action === "cancel" ? "danger" : "secondary"}
        disabled={busy} aria-expanded={choice === action} onClick={() => { setChoice(action); setReason(""); setTime(""); }}>
        {t(`departure.action.${action}`)}
      </Button>)}
    </Stack>
    {choice && choices.includes(choice) && <Card title={t(`departure.action.${choice}`)}>
      <Stack>
        {choice === "proceed" && <p>{t("departure.proceedReview")}</p>}
        {pendingChoice && <Field label={t("departure.nextInput")} htmlFor={field}>
          <Input id={field} type="datetime-local" value={time} onChange={event => setTime(event.target.value)} />
          {time && next === undefined && <p role="alert">{t("departure.timeRange")}</p>}
        </Field>}
        {choice === "cancel" && <>
          <p>{t("departure.cancelImpact", { title, time: departureTimeLabel(start, i18n.language) })}</p>
          <Field label={t("clubMeetingPageCopy.cancellation_reason")} htmlFor={field}>
            <Textarea id={field} maxLength={3000} value={reason} onChange={event => setReason(event.target.value)} />
          </Field>
        </>}
        <Stack direction="row" wrap>
          <Button variant={choice === "cancel" ? "danger" : "primary"}
            disabled={busy || (pendingChoice && next === undefined) || (choice === "cancel" && !reason.trim())}
            onClick={() => {
              if (choice === "cancel") control.submit({ action: choice, reason: reason.trim() });
              else if (choice === "proceed") control.submit({ action: choice });
              else {
                const nextDecisionAtMs = validDecisionTime(time, start);
                if (nextDecisionAtMs === undefined) return;
                control.submit({ action: choice, nextDecisionAtMs });
              }
              setChoice(undefined);
            }}>{t("departure.confirm")}</Button>
          <Button disabled={control.saving} onClick={() => setChoice(undefined)}>{t("clubMeetingPageCopy.go_back")}</Button>
        </Stack>
      </Stack>
    </Card>}
  </Stack>;
}

export function MeetingDelegateControls({ decision, control, start, groupId, uid, disabled }: {
  decision: DepartureDecision; control: DepartureController; start: number; groupId: string; uid: string; disabled?: boolean;
}) {
  const { t, i18n } = useTranslation("clubMeeting");
  const field = useId();
  const [candidate, setCandidate] = useState("");
  const [allowCancel, setAllowCancel] = useState(false);
  const canSet = decision.allowedActions.includes("set");
  const canClear = decision.allowedActions.includes("clear");
  const { members, loading, error, retry } = useGroupMembers(canSet || decision.delegate ? groupId : undefined, undefined, uid);
  const candidates = members.filter(member => member.id !== uid && ["active", "approved"].includes(member.status ?? ""));
  const current = decision.delegate;
  const selected = candidates.find(member => member.id === candidate);
  const busy = disabled || control.saving || control.awaitingResolution || !Number.isFinite(start) || Date.now() >= start;
  if (!canSet && !canClear && !current) return null;
  return <Card title={t("departure.delegateTitle")}>
    <Stack>
      {current && <>
        <p>{t("departure.assigned", {
          name: candidates.find(member => member.id === current.uid)?.profile?.nickname ?? current.uid,
          time: departureTimeLabel(current.expiresAtMs, i18n.language),
        })}</p>
        <p>{t(current.allowCancel ? "departure.cancelAllowed" : "departure.cancelDisallowed")}</p>
        {canClear && <Button disabled={busy} onClick={() => control.submit({ action: "clear" })}>{t("departure.clear")}</Button>}
      </>}
      {canSet && Number.isFinite(start) && <>
        <p>{t("departure.expires", { time: departureTimeLabel(start, i18n.language) })}</p>
        <p>{t("departure.scope")}</p>
        {error ? <Button onClick={retry}>{t("departure.reloadMembers")}</Button> : <>
          <Field label={t("departure.selectMember")} htmlFor={field}>
            <Select id={field} value={candidate} disabled={busy || loading} onChange={event => {
              setCandidate(event.target.value);
              setAllowCancel(false);
            }}>
              <option value="">{t("departure.selectMember")}</option>
              {candidates.map(member => <option key={member.id} value={member.id}>{member.profile?.nickname ?? member.id}</option>)}
            </Select>
          </Field>
          <Stack direction="row" align="center">
            <Checkbox id={`${field}-cancel`} aria-label={t("departure.allowCancel")} checked={allowCancel}
              disabled={busy || loading || !selected} onChange={event => setAllowCancel(event.target.checked)} />
            <label htmlFor={`${field}-cancel`}>{t("departure.allowCancel")}</label>
          </Stack>
          <Button disabled={busy || loading || !selected} onClick={() => {
            if (selected) control.submit({ action: "set", delegateUid: selected.id, allowCancel });
          }}>{t(current ? "departure.replace" : "departure.assign")}</Button>
        </>}
      </>}
    </Stack>
  </Card>;
}
