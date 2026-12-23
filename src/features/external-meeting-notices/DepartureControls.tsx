import { useId, useState } from "react";
import { useGroupMembers } from "../../hooks/useGroup";
import { Alert, Button, Card, Checkbox, Field, Input, Select, Textarea } from "../../theme/components";
import { departureReasonSchema, type DepartureDetail } from "./contract";
import { koreaDateTime, parseKoreaDateTime } from "./draft";
import { NoticeActions } from "./NoticeFields";
import { noticeDate, useNoticeText } from "./text";
import type { DepartureController } from "./useExternalNoticeDeparture";

export function DepartureSummary({ detail }: { detail: DepartureDetail }) {
  const { text, lang } = useNoticeText();
  return <>
    <p>{text.decision} · {text[detail.decision]}</p>
    {detail.lifecycle === "published" && <>
      {detail.startsAtMs !== null && <p>{text.startsAtMs} · {noticeDate(detail.startsAtMs, lang)}</p>}
      {detail.nextDecisionAtMs !== null && <p>{text.nextDecisionAtMs} · {noticeDate(detail.nextDecisionAtMs, lang)}</p>}
      {detail.decision === "pending" && detail.nextDecisionAtMs !== null && detail.nextDecisionAtMs <= Date.now() &&
        <Alert variant="warning">{text.departureOverdue}</Alert>}
    </>}
  </>;
}

export function DepartureControls({ controller, disabled, owner, registration, recoveryOnly }: {
  controller: DepartureController; disabled?: boolean; recoveryOnly?: boolean; owner?: { uid: string }; registration?: "open" | "closed";
}) {
  const { text } = useNoticeText();
  const { detail, message, readError, reading, pending, writing } = controller;
  return <Card title={text.departureHeading} className="space-y-3">
    {message && <Alert variant={message === "saved" && !readError ? "success" : "info"}>
      {text[message === "saved" && readError && controller.receipt?.decision !== "cancelled" ? "savedUnverified" : message]}
    </Alert>}
    {readError && !(controller.receipt?.decision === "cancelled" && readError === "unavailable") && <Alert>{text[readError]}</Alert>}
    {(reading || writing) && <p role="status">{text.loading}</p>}
    {pending && <Button disabled={writing || disabled} onClick={controller.retry}>{text.retryWrite}</Button>}
    {!pending && !detail && !reading && !writing && <Button variant="secondary" onClick={() => void controller.refresh()}>{text.retry}</Button>}
    {detail && <>
      {detail.title && <p>{detail.title}</p>}
      {registration && detail.lifecycle === "published" && <p>{text.registration} · {text[registration]}</p>}
      <DepartureSummary detail={detail} />
      {!disabled && !recoveryOnly && !pending && <>
        <DecisionForm detail={detail} submit={controller.submit} />
        {owner && <DelegationForm detail={detail} uid={owner.uid} submit={controller.submit} />}
      </>}
    </>}
  </Card>;
}

function DecisionForm({ detail, submit }: { detail: DepartureDetail; submit: DepartureController["submit"] }) {
  const { text } = useNoticeText();
  const id = useId();
  const [mode, setMode] = useState<"pending" | "cancel">();
  const [next, setNext] = useState(() => detail.nextDecisionAtMs !== null ? koreaDateTime(detail.nextDecisionAtMs) : "");
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const allowed = detail.allowedActions;
  function confirm() {
    if (mode === "pending") {
      const nextDecisionAtMs = parseKoreaDateTime(next);
      if (!(nextDecisionAtMs > Date.now() && detail.startsAtMs !== null && nextDecisionAtMs < detail.startsAtMs)) {
        setInvalid(true);
        return;
      }
      submit({ decision: "pending", nextDecisionAtMs });
    } else {
      const result = departureReasonSchema.safeParse(reason.trim());
      if (!result.success) {
        setInvalid(true);
        return;
      }
      submit({ decision: "cancelled", reason: result.data });
    }
  }
  if (!mode) return <NoticeActions>
    {allowed.includes("proceed") && <Button onClick={() => submit({ decision: "proceed" })}>{text.proceed}</Button>}
    {allowed.includes("pending") && <Button variant="secondary" onClick={() => setMode("pending")}>{text.pending}</Button>}
    {allowed.includes("cancel") && <Button variant="ghost" onClick={() => setMode("cancel")}>{text.cancel}</Button>}
  </NoticeActions>;
  return <div className="space-y-3">
    {mode === "pending" ? <Field label={text.nextDecisionAtMs} hint={text.departureTimeGuide} htmlFor={id}>
      <Input id={id} type="datetime-local" value={next} onChange={event => { setInvalid(false); setNext(event.target.value); }} />
    </Field> : <>
      <Alert variant="warning">{text.departureCancelGuide}</Alert>
      <Field label={text.departureReason} htmlFor={id}>
        <Textarea id={id} maxLength={300} rows={3} value={reason} onChange={event => { setInvalid(false); setReason(event.target.value); }} />
      </Field>
    </>}
    {invalid && <Alert variant="warning">{mode === "pending" ? text.departureTimeGuide : text.invalid}</Alert>}
    <NoticeActions>
      <Button variant={mode === "cancel" ? "danger" : "primary"} onClick={confirm}>
        {mode === "cancel" ? text.cancel : text.save}
      </Button>
      <Button variant="secondary" onClick={() => { setInvalid(false); setMode(undefined); }}>{text.keep}</Button>
    </NoticeActions>
  </div>;
}

function DelegationForm({ detail, uid, submit }: { detail: DepartureDetail; uid: string; submit: DepartureController["submit"] }) {
  const { text, lang } = useNoticeText();
  const id = useId();
  const [candidate, setCandidate] = useState("");
  const [allowCancel, setAllowCancel] = useState(false);
  const [review, setReview] = useState(false);
  const delegation = detail.delegation && "delegateUid" in detail.delegation ? detail.delegation : undefined;
  const canSet = detail.allowedActions.includes("setDelegate") && detail.startsAtMs !== null && detail.startsAtMs > Date.now();
  const { members, loading, error, retry } = useGroupMembers(canSet || delegation ? detail.groupId : undefined, undefined, uid);
  const candidates = members.filter(member => member.id !== uid && ["active", "approved"].includes(member.status ?? ""));
  const selected = candidates.find(member => member.id === candidate);
  if (!canSet && !delegation) return null;
  return <div className="space-y-3">
    {delegation && <>
      <p>{text.departureAssigned} · {members.find(member => member.id === delegation.delegateUid)?.profile?.nickname ?? delegation.delegateUid}</p>
      <p>{text.departureExpires} · {noticeDate(delegation.expiresAtMs, lang)}</p>
      {delegation.expiresAtMs <= Date.now() && <p>{text.departureExpired}</p>}
      <p>{delegation.allowCancel ? text.departureCanCancel : text.departureCannotCancel}</p>
      {!review && detail.allowedActions.includes("clearDelegate") &&
        <Button variant="secondary" onClick={() => submit({ clear: true })}>{text.departureClear}</Button>}
    </>}
    {canSet && detail.startsAtMs !== null && <>
      <p>{text.departureExpires} · {noticeDate(detail.startsAtMs, lang)}</p>
      <p>{text.departureScope}</p>
      {error ? <Button onClick={retry}>{text.retry}</Button> : <>
        <Field label={text.departureSelect} htmlFor={id}>
          <Select id={id} value={candidate} disabled={loading || review} onChange={event => {
            setCandidate(event.target.value);
            setAllowCancel(false);
          }}>
            <option value="">{text.departureSelect}</option>
            {candidates.map(member => <option key={member.id} value={member.id}>{member.profile?.nickname ?? member.id}</option>)}
          </Select>
        </Field>
        <div className="flex items-center gap-2">
          <Checkbox id={`${id}-cancel`} aria-label={text.departureCanCancel} checked={allowCancel} disabled={!selected || review}
            onChange={event => setAllowCancel(event.target.checked)} />
          <label htmlFor={`${id}-cancel`}>{text.departureCanCancel}</label>
        </div>
        <NoticeActions>
          {review && <Button variant="secondary" onClick={() => setReview(false)}>{text.keep}</Button>}
          <Button disabled={!selected || loading} onClick={() => {
            if (review && selected) submit({ delegateUid: selected.id, allowCancel });
            else setReview(true);
          }}>{review ? text.save : delegation ? text.departureReplace : text.departureAssign}</Button>
        </NoticeActions>
      </>}
    </>}
  </div>;
}
