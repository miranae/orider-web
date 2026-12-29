import { useTranslation } from "react-i18next";
import { buttonClass, Stack } from "../../theme/components";
import type { Meeting, Member } from "./domain";
import { meetingPlaceText } from "./meetingPlaceMap";
import { getMyMeetingPreparation } from "./meetingPreparation";

export default function MyMeetingPreparation({ meeting, uid, members, isHost }: {
  meeting: Meeting;
  uid: string;
  members: Member[];
  isHost: boolean;
}) {
  const { t } = useTranslation("clubMeeting");
  const preparation = getMyMeetingPreparation(meeting, uid);
  if (!preparation) return null;
  const { join, team, leader } = preparation;
  const common = join === meeting.joins[0] && join?.place === meeting.place && join?.time === meeting.time;
  const linkStyle = buttonClass({ variant: "ghost", wrap: true });
  return <div className="cp-my-preparation">
    <p>{t("departureSummary.my_join")} · {join
      ? common ? t("departureSummary.common_point") : `${join.time} · ${meetingPlaceText(meeting, join.place)}`
      : t("clubMeetingPageCopy.not_decided")}</p>
    <p>{t("departureSummary.my_team")} · {team
      ? `${team.name} · ${leader === uid ? t("departureSummary.i_am_leader") : t("departureSummary.team_leader", {
        name: leader
          ? members.find(member => member.id === leader)?.name ?? t("clubMeetingPageCopy.club_member")
          : t("departureSummary.no_leader"),
      })}`
      : t(meeting.teams?.length ? "hostPreparationChecklistCopy.unassigned" : "departureSummary.teams_pending")}</p>
    <Stack direction="row" wrap>
      <a className={linkStyle} href="#meeting-join">{t("departureSummary.change_join")}</a>
      {(isHost || Boolean(meeting.teams?.length)) &&
        <a className={linkStyle} href="#meeting-teams">{t("departureSummary.view_team")}</a>}
    </Stack>
  </div>;
}
