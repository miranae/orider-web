import { useTranslation } from "react-i18next";
import { normalizeLang, type Lang } from "../../i18n/detector";
import ko from "../../i18n/resources/ko/externalMeetingNotice.json";
import en from "../../i18n/resources/en/externalMeetingNotice.json";

import ja from "../../i18n/resources/ja/externalMeetingNotice.json";
import zhTW from "../../i18n/resources/zh-TW/externalMeetingNotice.json";
import ptBR from "../../i18n/resources/pt-BR/externalMeetingNotice.json";
import es from "../../i18n/resources/es/externalMeetingNotice.json";

export type NoticeText = typeof en;

const texts = { ko, en, ja, "zh-TW": zhTW, "pt-BR": ptBR, es } satisfies Record<Lang, NoticeText>;

export function useNoticeText() {
  const { i18n } = useTranslation();
  const lang = normalizeLang(i18n.language);
  return { lang, text: texts[lang] };
}

export function noticeDate(ms: number, lang: string) {
  return new Intl.DateTimeFormat(lang, {
    timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
  }).format(ms) + " KST";
}
