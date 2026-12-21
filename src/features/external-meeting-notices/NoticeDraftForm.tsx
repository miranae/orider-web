import { useId, useState } from "react";
import { Button, Checkbox, Disclosure, Field, Input, Select, Textarea } from "../../theme/components";
import MeetingDateTimePicker from "../club-preparation/MeetingDateTimePicker";
import { extractNoticeCandidates, type NoticeDraft } from "./draft";
import type { NoticeText } from "./text";
import { NoticeActions } from "./NoticeFields";

export default function NoticeDraftForm({ draft, onChange, invalid, allowPaste, text }: {
  draft: NoticeDraft; onChange: (value: NoticeDraft) => void; invalid: string[];
  allowPaste: boolean; text: NoticeText;
}) {
  const id = useId();
  const [raw, setRaw] = useState("");
  const [candidates, setCandidates] = useState<ReturnType<typeof extractNoticeCandidates>>();
  const change = <K extends keyof NoticeDraft>(key: K, value: NoticeDraft[K]) => onChange({ ...draft, [key]: value });
  const error = (key: string) => invalid.includes(key) ? text.invalid : undefined;
  const check = (key: "includeDecisionTime" | "includeReturn" | "includeSource", label: string) => (
    <div className="flex items-center gap-2">
      <Checkbox id={id + key} aria-label={label} checked={draft[key]} onChange={event => change(key, event.target.checked)} />
      <label htmlFor={id + key}>{label}</label>
    </div>
  );
  const datetime = (field: "startsAt" | "nextDecisionAt" | "returnAt", label: string) => {
    const [date = "", time = ""] = draft[field].split("T");
    return <MeetingDateTimePicker id={id + field} direct label={`${label} · ${text.kst}`} date={date} time={time}
      error={error(field + "Ms")} onChange={value => change(field, value.date ? `${value.date}T${value.time}` : "")} />;
  };
  return <div className="space-y-3">
    {allowPaste && <Disclosure title={text.paste}>
      <div className="space-y-2">
        <Field label={text.raw} hint={text.pasteHint} htmlFor={id + "raw"}>
          <Textarea data-sentry-block id={id + "raw"} maxLength={20000} value={raw} rows={4} onChange={event => setRaw(event.target.value)} />
        </Field>
        <NoticeActions>
          <Button type="button" variant="secondary" disabled={!raw.trim()} onClick={() => {
            setCandidates(extractNoticeCandidates(raw));
            setRaw("");
          }}>{text.extract}</Button>
          <Button type="button" variant="ghost" disabled={!raw && !candidates} onClick={() => {
            setRaw("");
            setCandidates(undefined);
          }}>{text.clear}</Button>
        </NoticeActions>
        {candidates && !candidates.dateTimes.length && !candidates.places.length && <p role="status">{text.noCandidates}</p>}
        {candidates?.dateTimes.length ? <Field label={text.startsAtMs} htmlFor={id + "candidate-date"}>
          <Select id={id + "candidate-date"} value="" onChange={event => change("startsAt", event.target.value)}>
            <option value="" disabled>{text.choose}</option>
            {candidates.dateTimes.map(value => <option key={value} value={value}>{value.replace("T", " ")}</option>)}
          </Select>
        </Field> : null}
        {candidates?.places.length ? <Field label={text.placeText} htmlFor={id + "candidate-place"}>
          <Select id={id + "candidate-place"} value="" onChange={event => change("placeText", event.target.value)}>
            <option value="" disabled>{text.choose}</option>
            {candidates.places.map(value => <option key={value}>{value}</option>)}
          </Select>
        </Field> : null}
      </div>
    </Disclosure>}
    <Field label={text.title} htmlFor={id + "title"} error={error("title")}>
      <Input id={id + "title"} invalid={!!error("title")} maxLength={100} value={draft.title} onChange={event => change("title", event.target.value)} />
    </Field>
    {datetime("startsAt", text.startsAtMs)}
    <Field label={text.placeText} htmlFor={id + "place"} error={error("placeText")}>
      <Input id={id + "place"} invalid={!!error("placeText")} maxLength={200} value={draft.placeText} onChange={event => change("placeText", event.target.value)} />
    </Field>
    <Field label={text.decision} htmlFor={id + "decision"}>
      <Select id={id + "decision"} value={draft.decision} onChange={event => change("decision", event.target.value as NoticeDraft["decision"])}>
        {(["proceed", "pending", "postponed"] as const).map(value => <option key={value} value={value}>{text[value]}</option>)}
      </Select>
    </Field>
    <Field label={text.registration} htmlFor={id + "registration"}>
      <Select id={id + "registration"} value={draft.registration} onChange={event => change("registration", event.target.value as NoticeDraft["registration"])}>
        {(["closed", "open"] as const).map(value => <option key={value} value={value}>{text[value]}</option>)}
      </Select>
    </Field>
    {draft.decision !== "proceed" && <>
      {check("includeDecisionTime", text.includeDecision)}
      {draft.includeDecisionTime && datetime("nextDecisionAt", text.nextDecisionAtMs)}
    </>}
    {check("includeReturn", text.includeReturn)}
    {draft.includeReturn && datetime("returnAt", text.returnAtMs)}
    {check("includeSource", text.includeSource)}
    {draft.includeSource && (
      <Field label={text.sourceUrl} hint={text.sourceHint} htmlFor={id + "source"} error={error("sourceUrl")}>
        <Input id={id + "source"} type="url" invalid={!!error("sourceUrl")} maxLength={1024} value={draft.sourceUrl} onChange={event => change("sourceUrl", event.target.value)} />
      </Field>
    )}
  </div>;
}
