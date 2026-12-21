import { useCallback, useEffect, useId, useRef, useState } from "react";
import { LocalizedLink } from "../../components/LocalizedLink";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { callExternalNotice } from "../../services/externalMeetingNotices";
import { Alert, Button, buttonClass, Card, Field, Textarea } from "../../theme/components";
import type { DepartureCursor, DepartureDetail, DepartureReceipt } from "./contract";
import { DepartureControls, DepartureSummary } from "./DepartureControls";
import { NoticeActions, noticeCorrection } from "./NoticeFields";
import { observeNoticeLifecycle } from "./noticeLifecycle";
import { myNoticesPath, publicNoticePath } from "./paths";
import { noticeDate, useNoticeText } from "./text";
import { isMyDelegation, useExternalNoticeDeparture } from "./useExternalNoticeDeparture";

export function DelegatedExternalNotices({ groupId }: { groupId: string }) {
  const services = useFirebaseServices();
  const { text, lang } = useNoticeText();
  const [items, setItems] = useState<DepartureDetail[]>([]);
  const [cursor, setCursor] = useState<DepartureCursor | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const epoch = useRef(0);
  const invalidate = useCallback(() => {
    epoch.current += 1;
    setItems([]);
    setCursor(null);
    setBusy(false);
  }, []);

  const read = useCallback(async (cursor?: DepartureCursor) => {
    if (!cursor) invalidate();
    if (!navigator.onLine || document.hidden) return;
    const generation = ++epoch.current;
    setBusy(true);
    setError(false);
    try {
      const result = await callExternalNotice(services, "listMyDelegatedExternalNotices", { groupId, ...(cursor && { cursor }) });
      if (epoch.current !== generation) return;
      const eligible = result.notices.filter(item => item.groupId === groupId && isMyDelegation(item) &&
        item.lifecycle === "published" && (item.delegation?.expiresAtMs ?? 0) > Date.now());
      setItems(previous => {
        const merged = new Map((cursor ? previous : []).map(item => [item.noticeId, item]));
        eligible.forEach(item => merged.set(item.noticeId, item));
        return Array.from(merged.values());
      });
      setCursor(result.nextCursor);
    } catch {
      if (epoch.current !== generation) return;
      invalidate();
      setError(true);
    } finally {
      if (epoch.current === generation) setBusy(false);
    }
  }, [groupId, invalidate, services]);

  useEffect(() => {
    void read();
    const stop = observeNoticeLifecycle(invalidate, () => { void read(); });
    return () => { epoch.current += 1; stop(); };
  }, [invalidate, read]);

  useEffect(() => {
    const next = Math.min(...items.map(item => item.delegation?.expiresAtMs ?? Infinity));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => void read(), Math.min(Math.max(0, next - Date.now()), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [items, read]);

  return <Card title={text.departureList} className="space-y-3">
    {error ? <NoticeActions><Alert>{text.unavailable}</Alert><Button onClick={() => void read()}>{text.retry}</Button></NoticeActions>
      : !busy && !items.length && !cursor && <p>{text.departureEmpty}</p>}
    {items.map(item => <Card key={item.noticeId}>
      <LocalizedLink className={buttonClass({ variant: "ghost", wrap: true })}
        to={`${myNoticesPath(groupId)}/${item.noticeId}/departure`}>{item.title}</LocalizedLink>
      <DepartureSummary detail={item} />
      {item.delegation && <p>{text.departureExpires} · {noticeDate(item.delegation.expiresAtMs, lang)}</p>}
    </Card>)}
    {busy && <p role="status">{text.loading}</p>}
    {cursor && <Button disabled={busy} onClick={() => void read(cursor)}>{text.more}</Button>}
  </Card>;
}

export function DelegatedExternalNotice({ groupId, noticeId }: { groupId: string; noticeId: string }) {
  const { text, lang } = useNoticeText();
  const controller = useExternalNoticeDeparture(groupId, noticeId, true);
  const { detail, receipt, pending, writing } = controller;
  const publication = detail ?? (receipt?.decision === "cancelled" ? receipt : undefined);
  return <>
    <DepartureControls controller={controller} />
    {detail?.delegation && <p>{text.departureExpires} · {noticeDate(detail.delegation.expiresAtMs, lang)}</p>}
    {publication && !pending && !writing && <PublicCorrection
      key={`${publication.version}:${publication.decisionVersion}`} publication={publication} />}
  </>;
}

function PublicCorrection({ publication }: { publication: DepartureReceipt }) {
  const services = useFirebaseServices();
  const { text, lang } = useNoticeText();
  const id = useId();
  const [result, setResult] = useState<{ manual?: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const epoch = useRef(0);
  useEffect(() => {
    const reset = () => { epoch.current += 1; setResult(undefined); setBusy(false); };
    const stop = observeNoticeLifecycle(reset, reset);
    return () => { epoch.current += 1; stop(); };
  }, []);

  async function copy() {
    const generation = ++epoch.current;
    const viewer = services.auth.currentUser;
    const isCurrent = () => generation === epoch.current && viewer === services.auth.currentUser &&
      !document.hidden && navigator.onLine;
    if (!isCurrent()) return;
    setResult(undefined);
    setBusy(true);
    try {
      if (publication.decision !== "cancelled") {
        const latest = await callExternalNotice(services, "getExternalNoticeDeparture", { noticeId: publication.noticeId });
        if (!isMyDelegation(latest) || latest.noticeId !== publication.noticeId || latest.version !== publication.version ||
            latest.decisionVersion !== publication.decisionVersion) throw new Error("notice_changed");
      }
      const notice = await callExternalNotice(services, "getPublicExternalNotice", { noticeId: publication.noticeId });
      if (!isCurrent()) return;
      if (notice.decision !== publication.decision ||
          (notice.decision !== "cancelled" && (notice.nextDecisionAtMs ?? null) !== publication.nextDecisionAtMs)) {
        throw new Error("notice_changed");
      }
      const url = new URL(publicNoticePath(lang, publication.noticeId), window.location.origin).href;
      const value = noticeCorrection(notice, undefined, "cafe", url, text, lang);
      try {
        if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
        await navigator.clipboard.writeText(value);
        if (isCurrent()) setResult({});
      } catch {
        if (isCurrent()) setResult({ manual: value });
      }
    } catch {
      if (isCurrent()) setResult({ error: true });
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }

  return <Card className="space-y-3">
    <Button variant="secondary" disabled={busy} onClick={() => void copy()}>{text.departureCopy}</Button>
    {result?.error && <Alert>{text.unavailable}</Alert>}
    {result?.manual && <Field label={text.manual} htmlFor={id} hint={text.manualHint}>
      <Textarea id={id} readOnly rows={6} value={result.manual} onFocus={event => event.target.select()} />
    </Field>}
    {result && !result.error && !result.manual && <p role="status">{text.copied}</p>}
  </Card>;
}
