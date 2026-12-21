import { useTranslation } from "react-i18next";
import { Button, Card, Field, Select, Stack, Text } from "../../theme/components";
import {
  isMeetingRevision, isRecruitmentMode,
  type ClubMeetingSnapshot, type RecruitmentTransition,
} from "../../services/clubMeetings";
import { meetingSeatCounts } from "./meetingPreparation";
import { meetingStartMs } from "./meetingSchedule";
import type { Recruitment } from "./domain";

export type RecruitmentChoice = Recruitment | RecruitmentTransition["action"];

export const recruitmentModeLabels = {
  open: "clubMeetingPageCopy.attendance_and_waitlist",
  waitlist: "clubMeetingPageCopy.waitlist_only",
  closed: "clubMeetingPageCopy.close_new_registrations",
} as const;

export function recruitmentBeforeDeparture(data: ClubMeetingSnapshot, now: number) {
  const { meeting } = data;
  return data.isHost === true && data.rideStatus === "OPEN" && meeting.status === "open" &&
    meetingStartMs(meeting.date, meeting.time) > now;
}

export function supportsReplacementControls(data: ClubMeetingSnapshot) {
  const { meeting, revision } = data;
  // This detail route reads club_meeting/details. External registration
  // announcements are separate source records and do not have a detail snapshot.
  return typeof meeting.replacementPaused === "boolean" && isMeetingRevision(revision) &&
    isRecruitmentMode(meeting.recruitment) && (!meeting.replacementPaused || meeting.recruitment === "closed");
}

export function recruitmentReviewKey(data: ClubMeetingSnapshot, now: number) {
  const { meeting } = data;
  return JSON.stringify([data.revision, meeting.capacity, meeting.recruitment, meeting.replacementPaused,
    meetingSeatCounts(meeting, now)]);
}

export default function MeetingRecruitmentControls({ data, now, busy, choice, message, onChoose, onConfirm, onReload }: {
  data: ClubMeetingSnapshot;
  now: number;
  busy: boolean;
  choice?: RecruitmentChoice;
  message: string;
  onChoose: (choice?: RecruitmentChoice) => void;
  onConfirm: (choice: RecruitmentChoice) => void;
  onReload: () => void;
}) {
  const { t } = useTranslation("clubMeeting");
  const { meeting } = data;
  const supported = supportsReplacementControls(data);
  const paused = meeting.replacementPaused === true;
  const counts = meetingSeatCounts(meeting, now);
  const legacy = meeting.replacementPaused === undefined &&
    (meeting.recruitment === undefined || isRecruitmentMode(meeting.recruitment));
  const label = (value: Recruitment) => t(recruitmentModeLabels[value]);
  const resultingMode = choice === "pause-replacements" || choice === "resume-replacements" ? "closed"
    : choice === "reopen-recruitment" ? "open" : choice;
  return <Card>
    <Stack>
      {(supported || legacy) && !paused && <Field
        label={t("clubMeetingPageCopy.registration")} htmlFor="meeting-recruitment">
        <Select id="meeting-recruitment" disabled={busy} value={meeting.recruitment ?? "open"}
          onChange={event => {
            const mode = event.target.value as Recruitment;
            if (supported) onChoose(mode);
            else onConfirm(mode);
          }}>
          {(["open", "waitlist", "closed"] as const).map(mode =>
            <option key={mode} value={mode}>{label(mode)}</option>)}
        </Select>
      </Field>}
      {supported && <>
        {paused && <Text as="p">{t("replacement.registration", { mode: label("closed") })}</Text>}
        <Text as="p">{t(paused ? "replacement.paused" : "replacement.active")}</Text>
        {paused ? <>
          <Button wrap disabled={busy} onClick={() => onChoose("resume-replacements")}>{t("replacement.resume")}</Button>
          <Button wrap disabled={busy} onClick={() => onChoose("reopen-recruitment")}>{t("replacement.reopen")}</Button>
        </> : <Button wrap disabled={busy} onClick={() => onChoose("pause-replacements")}>{t("replacement.pause")}</Button>}
      </>}
      {!supported && <>
        <Text as="p">{t("replacement.unsupported")}</Text>
        <Button disabled={busy} onClick={onReload}>{t("clubMeetingPageCopy.reload_latest_information")}</Button>
      </>}
      {supported && choice && resultingMode && <section aria-label={t("replacement.review")}>
        <Text as="p">{t("replacement.change", { from: label(meeting.recruitment!), to: label(resultingMode) })}</Text>
        <Text as="p">{t("replacement.counts", counts)}</Text>
        <Text as="p">{t(choice === "pause-replacements" ? "replacement.pauseEffect"
          : choice === "resume-replacements" ? "replacement.resumeEffect"
          : choice === "reopen-recruitment" ? "replacement.reopenEffect"
          : choice === "closed" ? "replacement.closedEffect" : "replacement.currentPolicy")}</Text>
        {choice === "closed" && <Button wrap disabled={busy} onClick={() => onChoose("pause-replacements")}>{t("replacement.pause")}</Button>}
        <Text as="p">{t("replacement.offersKeep")}</Text>
        <div className="cp-actions">
          <Button disabled={busy} onClick={() => onChoose()}>{t("replacement.back")}</Button>
          <Button disabled={busy} onClick={() => onConfirm(choice)}>{t("replacement.save")}</Button>
        </div>
      </section>}
      {message && <Text as="p" role="status">{message}</Text>}
    </Stack>
  </Card>;
}
