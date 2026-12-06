import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { focusClub } from "../../features/group/focusedClub";
import { CLUB_LINK_ID } from "../../features/group/meetingInviteEntry";

export default function MeetingInviteRedirect() {
  const { lang, groupId, meetingId } = useParams();
  const navigate = useNavigate();
  useEffect(() => {
    const locale = lang === "en" ? "en" : "ko";
    if (!groupId || !meetingId || !CLUB_LINK_ID.test(groupId) || !CLUB_LINK_ID.test(meetingId)) {
      void navigate(`/${locale}/clubs`, { replace: true });
      return;
    }
    focusClub(groupId, meetingId);
    void navigate(`/${locale}/club/${encodeURIComponent(groupId)}/meetings/${encodeURIComponent(meetingId)}`, { replace: true });
  }, [lang, groupId, meetingId, navigate]);
  return null;
}
