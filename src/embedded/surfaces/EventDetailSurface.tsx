import { lazy } from "react";
import { Navigate, Route, Routes, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { GlossaryProvider } from "../../components/common/GlossaryProvider";
import type { EmbeddedMeetingInvite } from "../../features/group/meetingInviteEntry";
import HubSurfaceFrame, { type HubSurfaceProps } from "./HubSurfaceFrame";

const ClubMeetingLivePage = lazy(() => import("../../pages/group/ClubMeetingLivePage"));
const ClubMeetingPage = lazy(() => import("../../pages/group/ClubMeetingPage"));
const EventDetailPage = lazy(() => import("../../pages/event/EventDetailPage"));
const EventRegisterPage = lazy(() => import("../../pages/event/EventRegisterPage"));
const EventResultsPage = lazy(() => import("../../pages/event/EventResultsPage"));
const EventDashboardPage = lazy(() => import("../../pages/event/EventDashboardPage"));
const EventEditPage = lazy(() => import("../../pages/event/EventEditPage"));
const EventParticipantsPage = lazy(() => import("../../pages/event/EventParticipantsPage"));

function EventDetailRedirect() {
  const { lang, eventId } = useParams();
  return <Navigate replace to={`/${lang ?? "ko"}/embed/event/${encodeURIComponent(eventId ?? "")}`} />;
}

/**
 * 이 모임을 원본으로 새 모임을 여는 작성 화면. 경로 파라미터를 `meetingId` 로 두면 `ClubMeetingPage` 가
 * 실내 후속 개설로 읽으므로 `sourceMeetingId` 를 쓴다. 원본은 `from` 쿼리로만 넘긴다.
 */
function MeetingReopenRoute() {
  const { sourceMeetingId } = useParams();
  const [query] = useSearchParams();
  if (query.get("from") !== sourceMeetingId || [...query].length !== 1) return <EventDetailRedirect />;
  return <ClubMeetingPage mode="new" />;
}

/** 웹과 같은 이벤트 화면. 등록·결과·주최자 화면도 로그인된 같은 웹뷰 안에서 연다. */
export default function EventDetailSurface({ meetingInvite, ...props }: HubSurfaceProps & {
  meetingInvite?: EmbeddedMeetingInvite;
}) {
  const { pathname } = useLocation();
  const { t } = useTranslation("common");
  return (
    <HubSurfaceFrame {...props} title={t("nav.events")} testId="embedded-event-detail">
      <GlossaryProvider>
        <Routes>
          <Route index element={<EventDetailPage />} />
          <Route path="meeting/:groupId/:meetingId/indoor" element={<ClubMeetingPage mode="new" />} />
          <Route path="meeting/:groupId/:sourceMeetingId/reopen" element={<MeetingReopenRoute />} />
          <Route path="meeting/:groupId/:meetingId/edit" element={<ClubMeetingPage mode="edit" />} />
          <Route path="meeting/:groupId/:meetingId/live" element={<ClubMeetingLivePage />} />
          <Route path="meeting/:groupId/:meetingId" element={
            <ClubMeetingPage embeddedInvite={meetingInvite?.pathname === pathname ? meetingInvite : undefined} />
          } />
          <Route path="register" element={<EventRegisterPage />} />
          <Route path="results" element={<EventResultsPage />} />
          <Route path="host" element={<EventDashboardPage />} />
          <Route path="host/edit" element={<EventEditPage />} />
          <Route path="host/participants" element={<EventParticipantsPage />} />
          <Route path="*" element={<EventDetailRedirect />} />
        </Routes>
      </GlossaryProvider>
    </HubSurfaceFrame>
  );
}
