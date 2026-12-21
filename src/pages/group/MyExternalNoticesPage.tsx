import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { LocalizedLink } from "../../components/LocalizedLink";
import { useAuth } from "../../contexts/AuthContext";
import FirebaseSessionBoundary from "../../contexts/FirebaseSessionBoundary";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { Alert, Button, buttonClass, Card, Chip, Text } from "../../theme/components";
import { callExternalNotice, noticeErrorCode } from "../../services/externalMeetingNotices";
import { groupIdSchema, noticeIdSchema, type NoticeList } from "../../features/external-meeting-notices/contract";
import { DelegatedExternalNotice, DelegatedExternalNotices } from "../../features/external-meeting-notices/DelegatedExternalNotices";
import NoticeEditor from "../../features/external-meeting-notices/NoticeEditor";
import { NoticeActions } from "../../features/external-meeting-notices/NoticeFields";
import { externalNoticeDepartureEnabled, externalNoticesEnabled, myNoticesPath } from "../../features/external-meeting-notices/paths";
import { noticeDate, useNoticeText } from "../../features/external-meeting-notices/text";

type Mode = "list" | "new" | "edit" | "departure";

export default function MyExternalNoticesPage({ mode }: { mode: Mode }) {
  const { groupId, noticeId } = useParams();
  const { text } = useNoticeText();
  if (!externalNoticesEnabled() || !groupId || !groupIdSchema.safeParse(groupId).success ||
      ((mode === "edit" || mode === "departure") && !noticeIdSchema.safeParse(noticeId).success) ||
      (mode === "departure" && !externalNoticeDepartureEnabled())) return <Alert>{text.unavailable}</Alert>;
  return <FirebaseSessionBoundary>
    <MyNoticeContent key={`${mode}:${groupId}:${noticeId ?? ""}`} groupId={groupId} noticeId={noticeId} mode={mode} />
  </FirebaseSessionBoundary>;
}

function MyNoticeContent({ groupId, noticeId, mode }: { groupId: string; noticeId?: string; mode: Mode }) {
  const { user, loading, signIn } = useAuth();
  const { text } = useNoticeText();
  const services = useFirebaseServices();
  const [loginError, setLoginError] = useState(false);
  const base = myNoticesPath(groupId);
  return <section className="mx-auto max-w-2xl space-y-4">
    <NoticeActions>
      <LocalizedLink to={`/club/${groupId}/events`} className={buttonClass({ variant: "ghost" })}>{text.back}</LocalizedLink>
      {mode !== "list" && <LocalizedLink to={base} className={buttonClass({ variant: "ghost" })}>{text.manage}</LocalizedLink>}
    </NoticeActions>
    <Text as="h1" variant="pageTitle" tone="primary">{mode === "list" ? text.manage : mode === "new" ? text.create : text.heading}</Text>
    {loading ? <p role="status">{text.loading}</p> : !user || user.isAnonymous ? <>
      <Alert>{text.signin}</Alert>
      {loginError && <Alert variant="danger">{text.error}</Alert>}
      <Button onClick={() => void signIn().catch(() => setLoginError(true))}>{text.login}</Button>
    </> : services.scope === "embedded" ? <Alert>{text.unavailable}</Alert> : mode === "list"
      ? <div className="space-y-4" key={user.uid}>
        <NoticesList groupId={groupId} />
        {externalNoticeDepartureEnabled() && <DelegatedExternalNotices groupId={groupId} />}
      </div>
      : mode === "departure" && noticeId ? <DelegatedExternalNotice key={user.uid} groupId={groupId} noticeId={noticeId} />
        : <NoticeEditor key={user.uid} groupId={groupId} id={noticeId} />}
  </section>;
}

function NoticesList({ groupId }: { groupId: string }) {
  const { text, lang } = useNoticeText();
  const services = useFirebaseServices();
  const [list, setList] = useState<NoticeList>();
  const [error, setError] = useState<"error" | "unavailable">();
  const [busy, setBusy] = useState(true);
  const [retry, setRetry] = useState(0);
  const active = useRef(0);
  useEffect(() => {
    const generation = ++active.current;
    void callExternalNotice(services, "listMyExternalNotices", { groupId }).then(result => {
      if (active.current === generation) setList(result);
    }, failure => {
      if (active.current === generation) {
        const code = noticeErrorCode(failure);
        setError(code === "functions/permission-denied" || code === "functions/unauthenticated" ? "unavailable" : "error");
      }
    }).finally(() => {
      if (active.current === generation) setBusy(false);
    });
    return () => { active.current += 1; };
  }, [groupId, retry, services]);

  const base = myNoticesPath(groupId);
  async function loadMore() {
    if (!list?.nextCursor || busy) return;
    const generation = ++active.current;
    setBusy(true);
    try {
      const page = await callExternalNotice(services, "listMyExternalNotices", { groupId, cursor: list.nextCursor });
      if (active.current !== generation) return;
      const known = new Set(list.notices.map(notice => notice.noticeId));
      setList({ notices: [...list.notices, ...page.notices.filter(notice => !known.has(notice.noticeId))], nextCursor: page.nextCursor });
    } catch (failure) {
      if (active.current !== generation) return;
      const code = noticeErrorCode(failure);
      setList(undefined);
      setError(code === "functions/permission-denied" || code === "functions/unauthenticated" ? "unavailable" : "error");
    } finally {
      if (active.current === generation) setBusy(false);
    }
  }
  if (error) return <>
    <Alert>{text[error]}</Alert>
    {error === "error" && <Button onClick={() => { setError(undefined); setBusy(true); setRetry(value => value + 1); }}>{text.retry}</Button>}
  </>;
  return <>
    {list && <>
      <LocalizedLink to={`${base}/new`} className={buttonClass({ variant: "primary" })}>{text.create}</LocalizedLink>
      {!list.notices.length && <p>{text.empty}</p>}
      {list.notices.map(item => <Card key={item.noticeId}>
        <NoticeActions>
          <LocalizedLink className={buttonClass({ variant: "ghost", wrap: true })} to={`${base}/${item.noticeId}/edit`}>
            {item.lifecycle === "published" ? item.title : text[item.lifecycle]}
          </LocalizedLink>
          <Chip>{text[item.lifecycle]}</Chip>
          <span>{noticeDate(item.updatedAtMs, lang)}</span>
        </NoticeActions>
      </Card>)}
      {list.nextCursor && <Button disabled={busy} onClick={() => void loadMore()}>{text.more}</Button>}
    </>}
    {busy && <p role="status">{text.loading}</p>}
  </>;
}
