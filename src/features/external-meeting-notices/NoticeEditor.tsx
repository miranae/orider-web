import { useEffect, useId, useState } from "react";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Alert, Button, buttonClass, Card, Checkbox, Field, Textarea } from "../../theme/components";
import { buildNoticeContent } from "./draft";
import NoticeDraftForm from "./NoticeDraftForm";
import { NoticeActions, NoticePreview, PublicNoticeFields, noticeCorrection } from "./NoticeFields";
import { externalNoticeDepartureEnabled, publicNoticePath } from "./paths";
import { useNoticeText } from "./text";
import { DepartureControls } from "./DepartureControls";
import { useExternalNoticeDeparture } from "./useExternalNoticeDeparture";
import { useNoticeEditor } from "./useNoticeEditor";

type Confirmation = "cancel" | "revoke";
type CopyKind = "link" | "cafe" | "sms";

export default function NoticeEditor({ groupId, id }: { groupId: string; id?: string }) {
  const { text, lang } = useNoticeText();
  const services = useFirebaseServices();
  const user = services.auth.currentUser;
  const confirmationId = useId();
  const manualId = useId();
  const editor = useNoticeEditor(groupId, id);
  const { detail, draft, busy, pending, noticeId, trusted, dirty, blocked, shareBlocked, reload } = editor;
  const departureId = externalNoticeDepartureEnabled() ? noticeId : undefined;
  const departure = useExternalNoticeDeparture(groupId, departureId, false, detail?.version,
    minimumVersion => departureId ? reload(departureId, false, minimumVersion) : Promise.resolve());
  const [preview, setPreview] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [copyResult, setCopyResult] = useState<{ manual?: string; copied?: boolean }>();
  const { content, invalid } = buildNoticeContent(draft);
  const editable = !noticeId || detail?.editable;
  const reviewing = !blocked && editable && !pending && (preview || editor.message === "conflict");
  const version = detail?.version;
  const url = noticeId && new URL(publicNoticePath(lang, noticeId), window.location.origin).href;

  const departureVersion = Math.max(departure.detail?.version ?? 0, departure.receipt?.version ?? 0);
  const departureAvailable = !!departureId && !!detail?.editable && departure.readError !== "precondition";
  const departureRecovering = !!departure.pending;
  const departureBusy = departure.writing || !!departure.pending;
  const updatedDeparture = version !== undefined && departureVersion > version;
  useEffect(() => {
    if (!noticeId || !updatedDeparture || busy || pending || blocked || dirty) return;
    setCopyResult(undefined);
    setConfirmation(undefined);
    setPreview(false);
    void reload(noticeId, false, departureVersion);
  }, [blocked, busy, departureVersion, dirty, noticeId, pending, reload, updatedDeparture]);

  function save() {
    if (!editor.confirmed || !content || departureBusy || updatedDeparture) return;
    setPreview(false);
    setCopyResult(undefined);
    const requestId = crypto.randomUUID();
    if (!noticeId) void editor.save({ kind: "publish", groupId, requestId, content });
    else if (version !== undefined) void editor.save({ kind: "update", noticeId, expectedVersion: version, requestId, content });
  }

  function resolveConfirmation() {
    if (!noticeId || version === undefined || !confirmation || departureBusy || updatedDeparture) return;
    setCopyResult(undefined);
    setPreview(false);
    const keys = { noticeId, expectedVersion: version, requestId: crypto.randomUUID() };
    if (confirmation === "cancel") void editor.save({ kind: "update", ...keys, content: { decision: "cancelled" } });
    else void editor.save({ kind: "revoke", ...keys });
    setConfirmation(undefined);
  }

  function copy(kind: CopyKind) {
    if (!url || departureBusy || updatedDeparture) return;
    setCopyResult(undefined);
    void editor.withLatestPublication(async (publication, isCurrent) => {
      const value = kind === "link" ? url : noticeCorrection(publication, editor.previous, kind, url, text, lang);
      try {
        if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
        await navigator.clipboard.writeText(value);
        if (isCurrent()) setCopyResult({ copied: true });
      } catch (error) {
        if (!isCurrent()) return;
        const reason = !navigator.clipboard?.writeText ? "unavailable"
          : error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "failed";
        logClientError("externalNotice", new Error(`clipboard/${reason}`), { kind, reason }, services);
        setCopyResult({ manual: value });
      }
    });
  }

  return <div className="space-y-4">
    {editor.message && <Alert variant={editor.message === "saved" ? "success" : "info"}>{text[editor.message]}</Alert>}
    {busy && <p role="status">{text.loading}</p>}
    {pending && <Button disabled={busy} onClick={() => void editor.save(pending)}>{text.retryWrite}</Button>}
    {blocked && noticeId && editor.message !== "unavailable" && (
      <Button disabled={busy} onClick={editor.retryRead}>{text.retry}</Button>
    )}
    {(departureAvailable || departureRecovering) && user && <DepartureControls controller={departure} owner={user}
      registration={detail?.lifecycle === "published" ? detail.content.registration : undefined}
      disabled={busy || !!pending || dirty || !!confirmation}
      recoveryOnly={!departureAvailable || updatedDeparture} />}
    {departureAvailable && dirty && <Alert>{text.departureDirty}</Alert>}
    {!blocked && !pending && editable && !updatedDeparture && (
      <Card>
        <fieldset disabled={busy || departureBusy || !!confirmation} className="space-y-3">
          <NoticeDraftForm draft={draft} allowPaste={!noticeId} invalid={reviewing ? invalid : []} text={text}
            onChange={value => {
              setPreview(false);
              setCopyResult(undefined);
              editor.changeDraft(value);
            }} />
          <Button variant="secondary" onClick={() => { setPreview(true); editor.setConfirmed(false); }}>{text.preview}</Button>
          {reviewing && !content && <Alert variant="warning">{invalid.includes("times") ? text.times : text.invalid}</Alert>}
          {reviewing && content && <>
            <NoticePreview before={detail?.lifecycle === "published" ? detail.content : undefined} after={content} text={text} lang={lang} />
            <div className="flex items-center gap-2">
              <Checkbox id={confirmationId} aria-label={text.confirm} checked={editor.confirmed} onChange={event => editor.setConfirmed(event.target.checked)} />
              <label htmlFor={confirmationId}>{text.confirm}</label>
            </div>
            <Button disabled={!editor.confirmed} onClick={save}>{noticeId ? text.save : text.publish}</Button>
          </>}
        </fieldset>
      </Card>
    )}
    {!blocked && detail?.lifecycle === "published" && !detail.editable && <Alert>{text.restricted}</Alert>}
    {!blocked && detail?.lifecycle === "revoked" && <Alert>{text.revoked}</Alert>}
    {!blocked && !pending && detail && detail.lifecycle !== "revoked" && <>
      {confirmation ? <Card className="space-y-3">
        <Alert variant="warning">{confirmation === "cancel" ? text.cancelGuide : text.revokeGuide}</Alert>
        <NoticeActions>
          <Button disabled={busy || departureBusy || updatedDeparture} variant="danger" onClick={resolveConfirmation}>{text[confirmation]}</Button>
          <Button variant="secondary" onClick={() => setConfirmation(undefined)}>{text.keep}</Button>
        </NoticeActions>
      </Card> : <NoticeActions>
        {detail.editable && (!departureAvailable || (departure.detail && !departure.detail.allowedActions.includes("cancel"))) &&
          <Button disabled={busy || departureBusy || updatedDeparture} variant="ghost" onClick={() => setConfirmation("cancel")}>{text.cancel}</Button>}
        <Button disabled={busy || departureBusy || updatedDeparture} variant="ghost" onClick={() => setConfirmation("revoke")}>{text.revoke}</Button>
        {(dirty || shareBlocked || updatedDeparture) && <Button disabled={busy} variant="secondary" wrap onClick={() => {
          setPreview(false);
          setCopyResult(undefined);
          void editor.reload(detail.noticeId, false, departureVersion);
        }}>{text.refreshDraft}</Button>}
      </NoticeActions>}
      {url && !dirty && !shareBlocked && !confirmation && !departureBusy && !updatedDeparture && <Card className="space-y-3">
        {trusted && <PublicNoticeFields notice={trusted} text={text} lang={lang} />}
        {!trusted && !busy && <Button variant="secondary" onClick={() => {
          setCopyResult(undefined);
          void editor.reload(detail.noticeId);
        }}>{text.retry}</Button>}
        {trusted?.decision === "cancelled" && externalNoticeDepartureEnabled()
          ? <Button disabled={busy} variant="secondary" onClick={() => copy("cafe")}>{text.departureCopy}</Button>
          : trusted && <NoticeActions>
          <a className={buttonClass({ variant: "secondary" })} href={url} target="_blank" rel="noreferrer">{text.openNotice}</a>
          <Button disabled={busy} variant="secondary" onClick={() => copy("link")}>{text.copyLink}</Button>
          <Button disabled={busy} variant="secondary" onClick={() => copy("cafe")}>{text.copyCafe}</Button>
          <Button disabled={busy} variant="secondary" onClick={() => copy("sms")}>{text.copySms}</Button>
        </NoticeActions>}
        {trusted && copyResult?.copied && <p role="status">{text.copied}</p>}
        {trusted && copyResult?.manual && <Field label={text.manual} htmlFor={manualId} hint={text.manualHint}>
          <Textarea id={manualId} readOnly rows={6} value={copyResult.manual} onFocus={event => event.target.select()} />
        </Field>}
      </Card>}
    </>}
  </div>;
}
