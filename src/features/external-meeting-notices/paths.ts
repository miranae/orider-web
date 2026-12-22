import { normalizeLang, stripLangPrefix } from "../../i18n/detector";

export const externalNoticesEnabled = () => import.meta.env.VITE_EXTERNAL_MEETING_NOTICES_ENABLED === "true";
export const externalNoticeDepartureEnabled = () => externalNoticesEnabled() &&
  import.meta.env.VITE_EXTERNAL_NOTICE_DEPARTURE_ENABLED === "true";

export const myNoticesPath = (groupId: string) => `/club/${groupId}/external-notices`;
export const publicNoticePath = (lang: string, noticeId: string) => `/${normalizeLang(lang)}/external-notices/${noticeId}`;

export function isExternalNoticePath(path: string) {
  return /^\/(?:external-notices\/|club\/[\w-]+\/external-notices(?:\/|$))/i.test(stripLangPrefix(path));
}

export function redactExternalNoticeId(value: string) {
  return value.replace(/((?:\/|%2f)external-notices(?:\/|%2f))[A-Za-z0-9_-]{43}(?=\/|[?#&\s]|%2f|%3f|%23|$)/giu, "$1[redacted]");
}
