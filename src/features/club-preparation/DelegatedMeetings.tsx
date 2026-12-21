import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedLink } from "../../components/LocalizedLink";
import type { DelegatedMeeting, DelegatedMeetingCursor } from "../../services/clubMeetingDecision";
import { Button, buttonClass } from "../../theme/components";
import { delegatedMeetingsPath, departureTimeLabel } from "./departureDecision";
import { useClubMeetingsApi } from "./useClubMeetingsApi";

export function DelegatedMeetingsEntry() {
  const { t } = useTranslation("clubMeeting");
  const list = useDelegatedMeetings(true);
  return list.meetings.length ? <LocalizedLink className={buttonClass({ wrap: true })} to={delegatedMeetingsPath}>
    {t("departure.myMeetings")}
  </LocalizedLink> : null;
}

export function DelegatedMeetingList() {
  const { t, i18n } = useTranslation("clubMeeting");
  const list = useDelegatedMeetings(false);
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
    {!list.failed && list.next && <Button loading={list.loading} onClick={list.loadMore}>{t("departure.more")}</Button>}
    {!list.loading && !list.failed && !list.next && list.meetings.length === 0 && <p>{t("departure.noMeetings")}</p>}
  </>;
}

function useDelegatedMeetings(probe: boolean) {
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
    void (async () => {
      let cursor = request.cursor;
      while (active) {
        const page = await listMyDelegatedClubMeetings(cursor);
        if (!active) return;
        const rows = page.meetings.filter(row => row.expiresAtMs > Date.now());
        if (rows.length || !page.nextCursor) {
          setMeetings(previous => [...new Map([...previous, ...rows].map(row => [row.eventId, row])).values()]);
          setNext(page.nextCursor);
          return;
        }
        cursor = page.nextCursor;
      }
    })().catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [listMyDelegatedClubMeetings, request]);

  useEffect(() => {
    const reset = () => {
      if (document.hidden) return;
      setMeetings([]);
      setNext(null);
      setRequest({});
    };
    const nextExpiry = Math.min(...meetings.map(row => row.expiresAtMs));
    const timer = Number.isFinite(nextExpiry)
      ? window.setTimeout(reset, Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now())))
      : undefined;
    window.addEventListener("focus", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, [meetings]);

  return {
    meetings, next: probe ? null : next, failed, loading,
    retry: () => setRequest({ ...request }),
    loadMore: () => { if (next && !loading) setRequest({ cursor: next }); },
  };
}
