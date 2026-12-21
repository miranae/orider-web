import { useTranslation } from "react-i18next";
import { buttonClass, Card, Stack } from "../../theme/components";
import type { ClubMeetingSnapshot } from "../../services/clubMeetings";
import { meetingSourceLink } from "./meetingRegistration";

export default function MeetingExternalRegistration({ item, allowSignup }: {
  item: ClubMeetingSnapshot;
  allowSignup: boolean;
}) {
  const { t, i18n } = useTranslation("clubMeeting");
  const registration = item.externalRegistration;
  const link = meetingSourceLink(item);
  const checkedAt = registration ? Date.parse(registration.checkedAt) : NaN;
  const signup = allowSignup && registration?.status === "open";
  const status = signup ? "open" : registration?.status === "closed" ? "closed" : "unknown";

  return <Card><Stack>
    <h2>{t("sourceRegistration.external")}</h2>
    {allowSignup && <p>{t(`sourceRegistration.${status}`)}</p>}
    {Number.isFinite(checkedAt) && <p>{t("sourceRegistration.checked", {
      date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(checkedAt),
    })}</p>}
    {link && <a className={buttonClass({ variant: signup ? "primary" : "secondary", wrap: true })} href={link} target="_blank" rel="noopener noreferrer">{t(signup ? "sourceRegistration.apply" : "sourceRegistration.source")}</a>}
  </Stack></Card>;
}
