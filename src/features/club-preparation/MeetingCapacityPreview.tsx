import { useTranslation } from "react-i18next";
import { Text } from "../../theme/components";
import { isRecruitmentMode } from "../../services/clubMeetings";
import { recruitmentModeLabels } from "./MeetingRecruitmentControls";
import type { Meeting } from "./domain";
import { usePlaceOfferClock, meetingSeatCounts } from "./meetingPreparation";

export function meetingCapacityImpact(meeting: Meeting, capacity: number | null, now: number) {
  if (capacity === null || meeting.capacity === null) return;
  const counts = meetingSeatCounts(meeting, now);
  const occupied = counts.joined + counts.reserved;
  return {
    previousCapacity: meeting.capacity, capacity,
    recruitment: meeting.recruitment, replacementPaused: meeting.replacementPaused,
    counts, before: Math.max(0, meeting.capacity - occupied), after: Math.max(0, capacity - occupied),
    shortfall: Math.max(0, occupied - capacity) };
}

export type MeetingCapacityImpact = NonNullable<ReturnType<typeof meetingCapacityImpact>>;

export function capacityReviewKey(impact: MeetingCapacityImpact) {
  const { counts } = impact;
  return JSON.stringify([impact.previousCapacity, impact.capacity, impact.recruitment,
    impact.replacementPaused, counts.joined, counts.reserved, counts.waiting,
    impact.before, impact.after, impact.shortfall]);
}

export function useMeetingCapacityImpact(meeting: Meeting, capacity: number | null, enabled: boolean) {
  const now = usePlaceOfferClock(enabled ? meeting : undefined);
  return enabled ? meetingCapacityImpact(meeting, capacity, now) : undefined;
}

export default function MeetingCapacityPreview({ impact, meeting }: {
  impact: MeetingCapacityImpact;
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
