import { useTranslation } from "react-i18next";
import { Text } from "../../theme/components";
import { isRecruitmentMode } from "../../services/clubMeetings";
import { recruitmentModeLabels } from "./MeetingRecruitmentControls";
import type { Meeting } from "./domain";
import { usePlaceOfferClock, meetingSeatCounts } from "./meetingPreparation";

export function useMeetingCapacityImpact(meeting: Meeting, capacity: number | null, enabled: boolean) {
  const now = usePlaceOfferClock(enabled ? meeting : undefined);
  if (!enabled || capacity === null || meeting.capacity === null) return;
  const counts = meetingSeatCounts(meeting, now);
  const occupied = counts.joined + counts.reserved;
  return { counts, before: Math.max(0, meeting.capacity - occupied), after: Math.max(0, capacity - occupied),
    shortfall: Math.max(0, occupied - capacity) };
}

export default function MeetingCapacityPreview({ impact, meeting }: {
  impact: NonNullable<ReturnType<typeof useMeetingCapacityImpact>>;
  meeting: Meeting;
}) {
  const { t } = useTranslation("clubMeeting");
  return <section aria-label={t("replacement.capacityTitle")}>
    <h3>{t("replacement.capacityTitle")}</h3>
    {isRecruitmentMode(meeting.recruitment) &&
      <Text as="p">{t("replacement.registration", { mode: t(recruitmentModeLabels[meeting.recruitment]) })}</Text>}
    <Text as="p">{t("replacement.counts", impact.counts)}</Text>
    <Text as="p">{t("replacement.seats", { before: impact.before, after: impact.after })}</Text>
    {impact.shortfall > 0 && <Text as="p" role="alert">{t("replacement.shortfall", { count: impact.shortfall })}</Text>}
    <Text as="p">{t(typeof meeting.replacementPaused !== "boolean" ? "replacement.capacityUnknown"
      : meeting.replacementPaused ? "replacement.capacityPaused"
      : meeting.recruitment === "closed" ? "replacement.capacityClosed" : "replacement.capacityOpen")}</Text>
    <Text as="p">{t("replacement.capacityTeams")}</Text>
  </section>;
}
