import { useTranslation } from "react-i18next";
import ko from "../../i18n/resources/ko/externalMeetingNotice.json";
import en from "../../i18n/resources/en/externalMeetingNotice.json";

export type NoticeText = typeof en;

export function useNoticeText() {
  const { i18n } = useTranslation();
  const lang = i18n.language?.startsWith("en") ? "en" : "ko";
  return { lang, text: lang === "en" ? en : ko };
}

export function noticeDate(ms: number, lang: string) {
  return new Intl.DateTimeFormat(lang, {
    timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
  }).format(ms) + " KST";
}
