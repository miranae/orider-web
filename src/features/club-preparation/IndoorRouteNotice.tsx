import { useTranslation } from "react-i18next";
import { Alert, Button, Stack } from "../../theme/components";
import type { Meeting } from "./domain";
import { sameCourseRoute, type IndoorRouteChoice } from "./indoorCourseCatalog";

type Props = {
  meeting: Meeting;
  choice?: IndoorRouteChoice;
  compareFailed?: boolean;
  disabled?: boolean;
  onChoose: (from: Meeting) => void;
};

/** 이전 경로가 공식 경로와 다를 때 묻는다. 답하지 않으면 이전 경로를 그대로 저장한다. */
export default function IndoorRouteNotice({ meeting, choice, compareFailed, disabled, onChoose }: Props) {
  const { t } = useTranslation("clubMeeting");
  if (!choice) {
    return compareFailed && meeting.courseSource?.kind === "builtin"
      ? <Alert variant="info">{t("indoorRoute.compareFailed")}</Alert> : null;
  }
  // 다른 코스를 새로 골랐으면 더 묻지 않는다.
  if (meeting.courseSource?.id !== choice.official.courseSource?.id) return null;
  const usesOfficial = sameCourseRoute(meeting.courseTrack, choice.official.courseTrack);
  if (!usesOfficial && !sameCourseRoute(meeting.courseTrack, choice.previous.courseTrack)) return null;
  return <Alert variant="info">
    <p>{t(usesOfficial ? "indoorRoute.usingOfficial" : "indoorRoute.differs")}</p>
    <Stack direction="row" wrap>
      <Button size="sm" touchHeight disabled={disabled} aria-pressed={!usesOfficial} onClick={() => onChoose(choice.previous)}>
        {t("indoorRoute.keep")}
      </Button>
      <Button size="sm" touchHeight disabled={disabled} aria-pressed={usesOfficial} onClick={() => onChoose(choice.official)}>
        {t("indoorRoute.useOfficial")}
      </Button>
    </Stack>
  </Alert>;
}
