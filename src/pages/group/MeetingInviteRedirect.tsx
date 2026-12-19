import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { focusClub } from "../../features/group/focusedClub";
import { enterMeetingLink, CLUB_LINK_ID } from "../../features/group/meetingInviteEntry";

export default function MeetingInviteRedirect() {
  const { lang, groupId, meetingId } = useParams();
  const navigate = useNavigate();
  const { key, search, hash } = useLocation();
  const entered = useRef<string>(undefined);
  useEffect(() => {
    const locale = lang ?? "ko";
    if (!groupId || !meetingId || !CLUB_LINK_ID.test(groupId) || !CLUB_LINK_ID.test(meetingId)) {
      void navigate(`/${locale}/clubs`, { replace: true });
      return;
    }
    if (entered.current === key) return;
    entered.current = key;
    enterMeetingLink(groupId, meetingId);
    focusClub(groupId, meetingId);
    void navigate(`/${locale}/club/${encodeURIComponent(groupId)}/meetings/${encodeURIComponent(meetingId)}${search}${hash}`, { replace: true });
  }, [lang, groupId, meetingId, navigate, key, search, hash]);
  return null;
}
