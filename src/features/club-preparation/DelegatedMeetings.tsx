import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { LocalizedLink } from "../../components/LocalizedLink";
import type { DelegatedMeeting, DelegatedMeetingCursor } from "../../services/clubMeetingDecision";
import { Button, buttonClass } from "../../theme/components";
import { decisionErrorCode, delegatedMeetingsPath, departureTimeLabel } from "./departureDecision";
import { useClubMeetingsApi } from "./useClubMeetingsApi";

export function DelegatedMeetingsEntry() {
  const { t } = useTranslation("clubMeeting");
  const list = useDelegatedMeetings();
  return list.meetings.length || list.next ? <LocalizedLink className={buttonClass({ wrap: true })} to={delegatedMeetingsPath}>
    {t("departure.myMeetings")}
  </LocalizedLink> : null;
}

export function DelegatedMeetingList() {
  const { t, i18n } = useTranslation("clubMeeting");
  const list = useDelegatedMeetings();
  return <>
    <h1>{t("departure.myMeetings")}</h1>
    {list.meetings.length > 0 && <ul>{list.meetings.map(meeting => <li key={meeting.eventId}>
      <LocalizedLink to={`${delegatedMeetingsPath}/${encodeURIComponent(meeting.eventId)}`} className={buttonClass({ wrap: true })}>
        {meeting.title}
      </LocalizedLink>
      <p>{t("departure.expires", { time: departureTimeLabel(meeting.expiresAtMs, i18n.language) })}</p>
    </li>)}</ul>}
    {list.loading && <p role="status">{t("departure.loading")}</p>}
    {list.failed && <p role="alert">{t("departure.error.readFailed")}</p>}
    {list.failed && <Button onClick={list.retry}>{t("departure.reload")}</Button>}
    {!list.failed && <Button disabled={list.loading} onClick={list.reload}>{t("departure.reload")}</Button>}
    {!list.failed && list.next && <Button loading={list.loading} onClick={list.loadMore}>{t("departure.more")}</Button>}
    {!list.loading && !list.failed && !list.next && list.meetings.length === 0 && <p>{t("departure.noMeetings")}</p>}
  </>;
}

function useDelegatedMeetings() {
  const services = useFirebaseServices();
  const { listMyDelegatedClubMeetings } = useClubMeetingsApi();
  const [request, setRequest] = useState<{ cursor?: DelegatedMeetingCursor }>({});
  const [meetings, setMeetings] = useState<DelegatedMeeting[]>([]);
  const [next, setNext] = useState<DelegatedMeetingCursor | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    void listMyDelegatedClubMeetings(request.cursor).then(page => {
      if (!active) return;
      setMeetings(previous => [...new Map([
        ...(request.cursor ? previous : []), ...page.meetings,
      ].map(row => [row.eventId, row])).values()]);
      setNext(page.nextCursor);
    }).catch(error => {
      if (!active) return;
      logClientError("DelegatedMeetings.list", new Error("Delegated meeting list failed"),
        { code: decisionErrorCode(error) }, services);
      setFailed(true);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [listMyDelegatedClubMeetings, request, services]);

  const [now, setNow] = useState(Date.now);
  const visible = meetings.filter(row => row.expiresAtMs > now);
  const nextExpiry = Math.min(...visible.map(row => row.expiresAtMs));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const expire = () => setNow(Date.now());
    const timer = window.setTimeout(expire, Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now())));
    window.addEventListener("focus", expire);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", expire);
    };
  }, [nextExpiry, now]);

  return {
    meetings: visible, next, failed, loading,
    reload: () => setRequest({}),
    retry: () => setRequest({ ...request }),
    loadMore: () => { if (next && !loading) setRequest({ cursor: next }); },
  };
}
