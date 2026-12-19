import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEmbeddedMode } from "../../embedded/EmbeddedNavigationContext";
import { Button, Stack, buttonClass } from "../../theme/components";
import { buildEventIcs, downloadIcsFile, icsFileName } from "../event/detail/generateIcs";
import type { Meeting } from "./domain";
import { meetingStartMs } from "./meetingSchedule";

export default function MeetingCalendar({ groupId, eventId, meeting }: {
  groupId: string; eventId: string; meeting: Meeting;
}) {
  const { t, i18n } = useTranslation("clubMeeting");
  const embedded = useEmbeddedMode();
  const [failed, setFailed] = useState(false);
  const startTime = meetingStartMs(meeting.date, meeting.time);
  if (!Number.isFinite(startTime) || startTime <= Date.now()) return null;
  const url = new URL(`/${i18n.resolvedLanguage ?? "ko"}/club/${encodeURIComponent(groupId)}/meetings/${encodeURIComponent(eventId)}`, window.location.origin).href;
  const save = () => {
    setFailed(false);
    try {
      downloadIcsFile(icsFileName(meeting.title), buildEventIcs({
        id: eventId, name: meeting.title, location: meeting.place, startTime, url,
      }));
    } catch {
      setFailed(true);
    }
  };
  return <Stack>
    <Button variant="secondary" onClick={save}>{t("journey.addCalendar")}</Button>
    <p>{t("journey.calendarHelp")}</p>
    {failed && <p role="alert">{t("journey.calendarError")}</p>}
    {embedded && <a className={buttonClass({ variant: "ghost" })} href={url} data-embedded-public-browser target="_blank" rel="noreferrer">
      {t("journey.openBrowser")}
    </a>}
  </Stack>;
}
