import { showsInternalRegistration } from "../club-preparation/meetingRegistration";
import { canReopenMeeting, reopenMeetingPath } from "../club-preparation/meetingCopy";
import { placeCoordinates } from "../club-preparation/placeCoordinates";
import { useTranslation } from "react-i18next";
import type { ClubMeetingListItem } from "../../services/clubMeetings";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import { Pencil } from "lucide-react";
import { Card, Stack, buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { clubEventDisplayStatus, clubEventWindow, compareClubEvents, type ClubEventWindow } from "./clubEventWindow";
export interface ClubEvent {
  id: string; name: string; status: string; startTime: number;
  /** 종료 시각(있으면) — 시작 후 3시간이 지나도 종료 전 OPEN 은 예정이다(서버 timeWindow 와 같은 규칙). */
  endTime: number | null;
  registered: number | null; myRsvp: boolean | null;
  /** 서버가 시간 경과로 닫은 이벤트(info.autoFinishReason) — 결과가 없으니 '자동 종료'로 보인다. */
  autoFinished: boolean;
  /** 주최자면 목록에서 바로 수정으로 간다. 수정 가능 여부는 서버가 다시 판정한다. */
  isHost: boolean;
}
export function meetingEventStatus(item: ClubMeetingListItem) {
  return item.meeting.status === "cancelled" ? "CANCELLED" : item.rideStatus ?? "OPEN";
}
/** 모임 시작 시각(KST 날짜·시각). 모르면 0 — 구간 판정은 숨기지 않는 쪽으로 본다. */
export function meetingStartMs(item: ClubMeetingListItem): number {
  return Date.parse(`${item.meeting.date}T${item.meeting.time}:00+09:00`) || 0;
}
/** @param timeWindow 다가오는(진행 중 먼저·가까운 순) / 지난(최근 순) 이벤트. 판정은 서버와 같은 `clubEventWindow`. */
export function UnifiedClubEventList({groupId, meetings, events, timeWindow, loading, error, hasMore, onRetry, nowMs = Date.now()}: {
  groupId: string; meetings: ClubMeetingListItem[]; events: ClubEvent[]; timeWindow: ClubEventWindow;
  loading: boolean; error: boolean; hasMore: boolean; onRetry: () => void; nowMs?: number;
}) {
  const {t, i18n} = useTranslation(["group", "event", "clubMeeting"]);
  const rows = [
    ...meetings.map(item => ({kind:"meeting" as const, id:item.eventId, status:meetingEventStatus(item), at:meetingStartMs(item), end:null, item})),
    ...events.map(event => ({kind:"event" as const, id:event.id, status:event.status, at:event.startTime, end:event.endTime, autoFinished:event.autoFinished, event})),
  ].filter(row => clubEventWindow(row.status, row.at, nowMs, row.end) === timeWindow)
    .sort((a,b) => compareClubEvents(timeWindow, a, b))
    // 시작이 지났는데 OPEN 으로 남은 것은 '일정 지남', 서버가 시간 경과로 닫은 것은 '자동 종료'. 정렬·구간은 저장 상태로.
    .map(row => ({...row, shown: row.kind === "event" && row.autoFinished && row.status === "FINISHED" ? "AUTO_FINISHED" : clubEventDisplayStatus(row.status, row.at, nowMs, row.end)}));
  const statusLabel = (status: string) => t(status === "AUTO_FINISHED" ? "event:status.autoFinished" : status === "PAST_DATE" ? "event:status.pastDate" : `event:status.${status.toLowerCase()}`);
  return <section aria-label={t("events.listLabel")} data-testid={timeWindow === "past" ? "C3-2" : "C3-1"} >
    <Stack gap="var(--dim-section-gap)">
      {error && <ErrorState title={t("error.loadFailed")} onRetry={onRetry} />}
      {!rows.length && !error && !loading && <div data-testid="C3-1-3"><EmptyState
        title={hasMore ? t("event:discovery.emptyPage") : t(`events.empty.${timeWindow}`)}
        /></div>}
      {rows.map(row => {
        if (row.kind === "meeting") {
          const item = row.item;
          const editMeetingLabel = i18n.language.startsWith("en") ? "Edit meeting" : "모임 수정";
          return (
            <Card key={`meeting:${item.eventId}`}>
              {/* 주최자 수정은 카드마다 큰 버튼 대신 제목 오른쪽 연필 아이콘 링크로 둔다. */}
              <div className="flex items-center justify-between" style={{ gap: "var(--space-2)" }}>
                <Link to={`/club/${groupId}/meetings/${item.eventId}`}>
                  <strong>{item.meeting.title}</strong>
                </Link>
                {item.isHost && showsInternalRegistration(item) && !["CANCELLED", "FINISHED"].includes(row.shown) && (
                  <Link
                    data-testid="club-meeting-edit"
                    className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true, className: "shrink-0" })}
                    aria-label={editMeetingLabel}
                    title={editMeetingLabel}
                    to={`/club/${groupId}/meetings/${item.eventId}/edit`}
                  >
                    <span className="ds-btn__icon" aria-hidden><Pencil size={ICON_SIZE.sm} /></span>
                  </Link>
                )}
              </div>
              <p>{t("events.kind.meeting")} · {statusLabel(row.shown)}</p>
              {meetingEventStatus(item) === "LIVE" && <strong role="status">{i18n.language.startsWith("en") ? "Riding now" : "지금 주행 중"}</strong>}
              {!["CANCELLED", "FINISHED"].includes(row.shown) && <div className="flex flex-wrap" style={{ gap: "var(--space-2)" }}>
                <Link className={buttonClass({ variant: "secondary", size: "sm", touchHeight: true })} to={`/club/${groupId}/meetings/${item.eventId}/live`}>{/* 실내 모임만 가상주행 관전이다(#1954). */}{item.meeting.venue === "indoor" ? (i18n.language.startsWith("en") ? "Watch virtual ride" : "가상주행 관전") : (i18n.language.startsWith("en") ? "Watch ride" : "관전")}</Link>
              </div>}
              {showsInternalRegistration(item) && canReopenMeeting(row.status) && <Link className={buttonClass({ variant: "secondary", size: "sm", touchHeight: true })}
                to={reopenMeetingPath(groupId, item.eventId)}>{t("clubMeeting:journey.reopen")}</Link>}
              <p>
                {/* 목록 응답에는 코스가 없어 좌표가 출발 지점인지 알 수 없다. */}
                {item.meeting.date} {item.meeting.time} · {placeCoordinates(item.meeting.place) ? t("clubMeeting:지도에 표시된 장소") : item.meeting.place}
              </p>
              {item.registrationMode === "external" && <p>{t("clubMeeting:sourceRegistration.external")}</p>}
              {showsInternalRegistration(item) && item.participantCount != null && item.waitingCount != null && meetingEventStatus(item) !== "CANCELLED" && <p>
                {`${item.participantCount}/${item.meeting.capacity} ${i18n.language.startsWith("en") ? "attending" : "참석"} · ${item.waitingCount} ${i18n.language.startsWith("en") ? "waiting" : "대기"}`}
              </p>}
            </Card>
          );
        }
        const event = row.event;
        return (
            <Card
              data-testid={["FINISHED", "AUTO_FINISHED", "PAST_DATE"].includes(row.shown) ? "C3-2-1" : "C3-1-1"}
              key={`event:${event.id}`}
            >
              <p>{t("events.kind.race")}</p>
              {/* 대회 수정도 모임과 같이 제목 오른쪽 연필 아이콘 링크로 둔다. */}
              <div className="flex items-center justify-between" style={{ gap: "var(--space-2)" }}>
                <Link to={`/event/${event.id}`}>{event.name}</Link>
                {event.isHost && (row.shown === "OPEN" || row.shown === "PAST_DATE") && (
                  <Link
                    data-testid="club-event-edit"
                    className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true, className: "shrink-0" })}
                    aria-label={t("event:action.editEvent")}
                    title={t("event:action.editEvent")}
                    to={`/event/${event.id}/host/edit`}
                  >
                    <span className="ds-btn__icon" aria-hidden><Pencil size={ICON_SIZE.sm} /></span>
                  </Link>
                )}
              </div>
              <p>
                {event.startTime
                  ? new Date(event.startTime).toLocaleString(i18n.language)
                  : "–"}{" "}
                · {statusLabel(row.shown)}
                {event.registered !== null
                  ? ` · ${t("dashboard.eventParticipants", { count: event.registered })}`
                  : ""}
              </p>
              <div className="flex flex-wrap items-center" style={{ gap: "var(--space-2)" }}>
                {row.shown === "OPEN" && (
                  <Link
                    data-testid="C3-1-2"
                    to={
                      event.myRsvp === null || event.myRsvp
                        ? `/event/${event.id}`
                        : `/event/${event.id}/register`
                    }
                  >
                    {t(
                      event.myRsvp === null
                        ? "events.viewDetails"
                        : event.myRsvp
                          ? "dashboard.eventAction.manageRsvp"
                          : "dashboard.eventAction.rsvp",
                    )}
                  </Link>
                )}
              </div>
              {row.shown === "FINISHED" && (
                <Link to={`/event/${event.id}/results`}>
                  {t("events.results")}
                </Link>
              )}
            </Card>
        );
      })}
      {loading && <LoadingSkeleton kind="list" count={rows.length ? 1 : 3} />}
    </Stack>
  </section>;
}
