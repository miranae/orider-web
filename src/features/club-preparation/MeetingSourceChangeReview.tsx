import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Field, Input, Select, Stack, Textarea } from "../../theme";
import {
  manualFields, reviewFields, type ManualField, type ReviewAction, type ReviewField,
  type SourceApplyResult, type SourceComparison, type sourceReviewTarget,
} from "../../services/clubMeetingSourceReview";
import { meetingSourceCandidates } from "./meetingSourceCandidates";
import { manualReviewValue, reviewPlan, type ManualValues, type ReviewChoices } from "./meetingSourceReviewPlan";
import { useMeetingSourceReview } from "./useMeetingSourceReview";

type Target = NonNullable<ReturnType<typeof sourceReviewTarget>>;

export function MeetingSourceChangeReview({ target, uid, revision, canReview, disabled, onBusy, reload, onCancel, departureStatus }: {
  target: Target;
  uid: string;
  revision: number;
  canReview: boolean;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  reload: () => Promise<unknown>;
  onCancel?: () => void;
  departureStatus?: string;
}) {
  const { t } = useTranslation("clubMeeting", { keyPrefix: "sourceReview" });
  const review = useMeetingSourceReview(target.request, uid, onBusy, reload);
  const [copyStatus, setCopyStatus] = useState<"copied" | "copyFailed">();
  if (!canReview && !review.pending && !review.result && !review.phase) return null;
  const stale = !!review.comparison && review.comparison.meetingRevision !== revision;
  const blocked = disabled || !!review.phase;
  const retry = review.pending;
  return <Card title={t("title")}>
    {canReview && !retry && <Button disabled={blocked} loading={review.phase === "compare"}
      onClick={() => {
        setCopyStatus(undefined);
        void review.compare(revision);
      }}>{t(review.comparison || review.result ? "compareAgain" : "compare")}</Button>}
    {canReview && !retry && <a href={target.request.url} target="_blank" rel="noreferrer">{t("openSource")}</a>}
    {review.message && review.message !== "recovery" && <Alert variant="warning">{t(review.message)}</Alert>}
    {retry && <Stack>
      <p>{t("recovery")}</p>
      {review.memoryOnly && <p>{t("memoryOnly")}</p>}
      <Button disabled={!!review.phase} loading={review.phase === "apply"}
        onClick={() => void review.save(retry)}>{t("recover")}</Button>
    </Stack>}
    {!retry && review.comparison && canReview && <ReviewItems
      comparison={review.comparison} departureStatus={departureStatus} disabled={blocked || stale}
      stale={stale} onSave={selections => {
        const { meetingRevision, linkRevision, comparisonToken } = review.comparison!;
        void review.save({
          ...target.request, meetingRevision, linkRevision, comparisonToken,
          requestId: crypto.randomUUID(), selections,
          ...(selections.some(item => item.origin === "manual") ? { manualSource: target.manualSource } : {}),
        });
      }} />}
    {review.result && <ReviewResult result={review.result} copyStatus={copyStatus} onCopy={async text => {
      try {
        await navigator.clipboard.writeText(text);
        setCopyStatus("copied");
      } catch {
        setCopyStatus("copyFailed");
      }
    }} />}
    {!retry && canReview && review.reportedCancellation && onCancel &&
      <Button variant="danger" disabled={blocked || stale} onClick={onCancel}>{t("reviewCancel")}</Button>}
    {review.reloadFailed && <Alert variant="warning">
      {t("reloadFailed")} <Button onClick={() => void review.refresh()}>{t("reload")}</Button>
    </Alert>}
  </Card>;
}

function ReviewItems({ comparison, departureStatus, disabled, stale, onSave }: {
  comparison: SourceComparison;
  departureStatus?: string;
  disabled: boolean;
  stale: boolean;
  onSave: (selections: ReturnType<typeof reviewPlan>["selections"]) => void;
}) {
  const { t, i18n } = useTranslation("clubMeeting", { keyPrefix: "sourceReview" });
  const id = useId();
  const [choices, setChoices] = useState<ReviewChoices>({});
  const [manual, setManual] = useState<ManualValues>({});
  const [date, setDate] = useState("");
  const [body, setBody] = useState("");
  const [confirmedSource, setConfirmedSource] = useState(false);
  const extracted = meetingSourceCandidates(body);
  const plan = reviewPlan(comparison, choices, manual, date);
  const format = (value: string | string[] | null, field: ReviewField) => displayValue(value, field, i18n.language, t);

  function setManualValue(field: ManualField, value: string) {
    setManual(previous => ({ ...previous, [field]: value || undefined }));
    setChoices(previous => ({ ...previous, [field]: undefined }));
  }

  return <Stack>
    {comparison.manual.reason !== "FULL" && <Alert variant="info">{t(
      comparison.manual.reason.split(",").includes("LIST_ONLY") ? "listOnly"
        : comparison.manual.reason === "SOURCE_MISSING" ? "missingSource" : "partial",
    )}</Alert>}
    {stale && <Alert variant="warning">{t("recheck")}</Alert>}
    {comparison.manual.allowed && <Stack>
      <Field label={t("paste")} htmlFor={`${id}-manual`}>
        <Textarea id={`${id}-manual`} rows={4} maxLength={30000} disabled={disabled} value={body}
          onChange={event => {
            setBody(event.target.value);
            setConfirmedSource(false);
            setManual({});
            setChoices({});
          }} />
      </Field>
      <label>
        <input type="checkbox" checked={confirmedSource} disabled={disabled || !body.trim()}
          onChange={event => {
            setConfirmedSource(event.target.checked);
            if (!event.target.checked) {
              setManual({});
              setChoices({});
            }
          }} /> {t("sameSource")}
      </label>
    </Stack>}
    {reviewFields.map(field => {
      const item = comparison.items[field];
      const manualField = manualFields.find(value => value === field);
      const manualRaw = manualField ? manual[manualField] : undefined;
      const manualValue = manualField && manualRaw ? manualReviewValue(manualField, manualRaw) : undefined;
      const candidate = manualValue ?? item.candidate.value;
      const dates = Array.isArray(candidate) && field === "date" ? candidate : undefined;
      const selected = dates ? date || null : candidate;
      const baseline = item.baseline?.value;
      const baselineMatches = Array.isArray(baseline) ? baseline.includes(item.current ?? "") : baseline === item.current;
      const currentChanged = !!item.baseline && !baselineMatches && field !== "scheduleStatus";
      const sourceChanged = manualValue ? manualValue !== baseline : item.changed;
      const differs = selected !== null && selected !== item.current;
      const conflict = currentChanged && sourceChanged && differs;
      const actions: ReviewAction[] = manualRaw !== undefined ? (manualValue ? ["apply", "keep"] : []) : item.allowedActions;
      const fieldId = `${id}-${field}`;
      const proposals = field === "time" ? extracted.times : field === "meetingPlace" ? extracted.places : [];
      return <Card key={field} title={t(`fields.${field}`)} variant="inset">
        <Stack>
          <div><strong>{t("baseline")}</strong><p>{item.baseline ? format(item.baseline.value, field) : t("firstCheck")}</p>
            {item.baseline && <small>{t(item.baseline.origin)} · {formatInstant(item.baseline.checkedAt, i18n.language)}</small>}
          </div>
          <div><strong>{t("current")}</strong><p>{field === "scheduleStatus" && departureStatus ? departureStatus : format(item.current, field)}</p></div>
          <div><strong>{t("candidate")}</strong>
            <p>{candidate === null ? t("unread") : format(candidate, field)}</p>
            <small>{t(manualValue ? "manual" : "source")}
              {!manualValue && item.candidate.observedAt && ` · ${formatInstant(item.candidate.observedAt, i18n.language)}`}
              {!manualValue && !item.candidate.confirmed && ` · ${t("unverified")}`}</small>
          </div>
          {conflict ? <Alert variant="warning">{t("conflict")}</Alert>
            : <div>{currentChanged && <p>{t("currentChanged")}</p>}
                {sourceChanged && <p>{t("sourceChanged")}</p>}</div>}
          {selected !== null && !differs && actions.length > 0 && <p>{t("sameValue")}</p>}
          {confirmedSource && item.manualAllowed && manualField && <Stack>
            {proposals.length > 0 && <Field label={t("extracted")} htmlFor={`${fieldId}-extracted`}>
              <Select id={`${fieldId}-extracted`} disabled={disabled} value={proposals.includes(manualRaw ?? "") ? manualRaw : ""}
                onChange={event => setManualValue(manualField, event.target.value)}>
                <option value="">{t("choose")}</option>
                {proposals.map(value => <option key={value}>{value}</option>)}
              </Select>
            </Field>}
            <Field label={t("manualValue")} htmlFor={`${fieldId}-manual`}
              error={manualRaw && !manualValue ? t("invalidValue") : undefined} hint={field === "returnAt" ? t("kst") : undefined}>
              {field === "courseSummary" ? <Textarea id={`${fieldId}-manual`} maxLength={12000}
                disabled={disabled} value={manualRaw ?? ""} onChange={event => setManualValue(manualField, event.target.value)} />
                : <Input id={`${fieldId}-manual`} maxLength={300} disabled={disabled}
                  type={field === "date" || field === "time" ? field : field === "returnAt" ? "datetime-local" : "text"}
                  value={manualRaw ?? ""} onChange={event => setManualValue(manualField, event.target.value)} />}
            </Field>
          </Stack>}
          {dates && actions.length > 0 && <Field label={t("chooseDate")} htmlFor={`${fieldId}-date`}>
            <Select id={`${fieldId}-date`} value={date} disabled={disabled} onChange={event => setDate(event.target.value)}>
              <option value="">{t("choose")}</option>
              {dates.map(value => <option key={value}>{value}</option>)}
            </Select>
          </Field>}
          {actions.length > 0 && <Field label={t("chooseAction", { field: t(`fields.${field}`) })} htmlFor={fieldId}>
            <Select id={fieldId} disabled={disabled} value={choices[field] ?? ""}
              onChange={event => setChoices(previous => ({ ...previous, [field]: actions.find(value => value === event.target.value) }))}>
              <option value="">{t("skip")}</option>
              {actions.map(action => <option key={action} value={action}>{t(action)}</option>)}
            </Select>
          </Field>}
        </Stack>
      </Card>;
    })}
    <p>{t("noNotice")}</p>
    {plan.selections.length > 0 && <Stack>
      <strong>{t("plan")}</strong>
      <ul>{plan.selections.map(({ field, action }) => <li key={field}>{t(`fields.${field}`)} · {t(action)}</li>)}</ul>
      {plan.before !== plan.after && <Alert variant="info">
        {formatInstant(plan.before, i18n.language)} → {formatInstant(plan.after, i18n.language)}. {t("checkDeparture")}
      </Alert>}
      {plan.applied.returnAt && <p>{t("fields.returnAt")} · {format(plan.returnAt, "returnAt")}</p>}
    </Stack>}
    {plan.invalidReturn && <Alert variant="warning">{t("invalidReturn")}</Alert>}
    <Button variant="primary" disabled={disabled || plan.invalid || plan.invalidReturn || !plan.selections.length}
      onClick={() => onSave(plan.selections)}>{t("save")}</Button>
  </Stack>;
}

type Translate = ReturnType<typeof useTranslation<"clubMeeting", "sourceReview">>["t"];

function formatInstant(value: string, locale: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
  }).format(date) + " KST" : value;
}

function displayValue(value: string | string[] | null, field: ReviewField, locale: string, t: Translate) {
  if (value === null || value === "") return t("empty");
  if (Array.isArray(value)) return value.join(", ");
  if (field === "returnAt") return formatInstant(value, locale);
  if (field === "reservationStatus" && (value === "open" || value === "closed" || value === "unknown")) return t(value);
  if (field === "scheduleStatus" && value === "cancellation_reported") return t("reported");
  return value;
}

function ReviewResult({ result, copyStatus, onCopy }: {
  result: SourceApplyResult;
  copyStatus?: "copied" | "copyFailed";
  onCopy: (text: string) => void;
}) {
  const { t, i18n } = useTranslation("clubMeeting", { keyPrefix: "sourceReview" });
  const changes = result.changes.filter(item => item.field !== "date" && item.field !== "time")
    .map(({ field, before, after }) => `${t(`fields.${field}`)} · ${displayValue(before, field, i18n.language, t)} → ${displayValue(after, field, i18n.language, t)}`);
  if (result.schedule.startsAt) {
    const { before, after } = result.schedule.startsAt;
    changes.unshift(`${t("departure")} · ${formatInstant(before, i18n.language)} → ${formatInstant(after, i18n.language)}`);
  }
  const correction = [t("correction"), ...changes].join("\n");
  return <Stack>
    <Alert variant="success">{t(changes.length ? "saved" : "baselineSaved")}</Alert>
    {result.baselineOnly.length > 0 && <p>{t("baselineOnly")} · {result.baselineOnly.map(field => t(`fields.${field}`)).join(", ")}</p>}
    {result.departure.decisionReset && <p>{t("decisionReset")}</p>}
    {result.departure.delegateCleared && <p>{t("delegateCleared")}</p>}
    <p>{t("noNotice")}</p>
    {changes.length > 0 && <Stack>
      <Textarea aria-label={t("correction")} readOnly rows={Math.min(8, changes.length + 1)} value={correction} />
      <Button onClick={() => void onCopy(correction)}>{t("copy")}</Button>
      {copyStatus && <p role="status">{t(copyStatus)}</p>}
    </Stack>}
  </Stack>;
}
