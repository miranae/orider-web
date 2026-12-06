import { looksLikeLangCode, stripLangPrefix } from "../../i18n/detector";

export const CLUB_LINK_ID = /^[A-Za-z0-9_-]{1,128}$/;
const INVITE_QUERY_CODE = /^[A-Za-z0-9]{4,12}$/;
const INVITE_FRAGMENT = "#invite=";

type MeetingIdentity = { groupId: string; meetingId: string };
let stashedInvite: (MeetingIdentity & { code: string; embedded: boolean }) | null = null;

function inviteEntryPath(pathname: string): string {
  const path = stripLangPrefix(pathname);
  const prefix = path.split("/")[1];
  // LocaleRoot also redirects unsupported locale prefixes to a supported locale.
  if (path === pathname && prefix && looksLikeLangCode(prefix)) return path.slice(1 + prefix.length);
  return path;
}

function entryMeeting(pathname: string): MeetingIdentity | null {
  const path = inviteEntryPath(pathname);
  const compact = path.match(/^\/m\/([^/]+)\/([^/]+)\/?$/);
  const embedded = path.match(/^\/embed\/event\/([^/]+)\/meeting\/([^/]+)\/([^/]+)\/?$/);
  if (embedded && embedded[1] !== embedded[3]) return null;
  const groupId = compact?.[1] ?? embedded?.[2];
  const meetingId = compact?.[2] ?? embedded?.[3];
  if (!groupId || !meetingId || !CLUB_LINK_ID.test(groupId) || !CLUB_LINK_ID.test(meetingId)) return null;
  return { groupId, meetingId };
}

export function meetingInviteUrlToClean(pathname: string, search: string, hash = ""): boolean {
  const path = inviteEntryPath(pathname);
  return (/^\/m\//.test(path) || /^\/embed\/event\/[^/]+\/meeting\//.test(path))
    && (new URLSearchParams(search).has("invite") || hash.startsWith(INVITE_FRAGMENT));
}

/** Remove all credential parameters before routing, Firebase initialization or telemetry. */
export function stashMeetingInvite(url = new URL(window.location.href)): void {
  if (!meetingInviteUrlToClean(url.pathname, url.search, url.hash)) return;
  const fragment = url.hash.startsWith(INVITE_FRAGMENT);
  const code = url.searchParams.get("invite") ?? (fragment ? new URLSearchParams(url.hash.slice(1)).get("invite") : null);
  const meeting = entryMeeting(url.pathname);
  stashedInvite = meeting && code && INVITE_QUERY_CODE.test(code)
    ? { ...meeting, code, embedded: inviteEntryPath(url.pathname).startsWith("/embed/") }
    : null;
  url.searchParams.delete("invite");
  if (fragment) url.hash = "";
  if (window.location.pathname === url.pathname &&
    meetingInviteUrlToClean(url.pathname, window.location.search, window.location.hash)) {
    window.history.replaceState(window.history.state, "", url);
  }
}

/** Hand off to a fresh browser context without including the invitation in the HTTP request. */
export function appendMeetingInviteForExternalBrowser(destination: URL): URL {
  const identity = entryMeeting(destination.pathname);
  if (destination.origin === window.location.origin && inviteEntryPath(destination.pathname).startsWith("/m/") &&
    identity && stashedInvite && !stashedInvite.embedded &&
    identity.groupId === stashedInvite.groupId && identity.meetingId === stashedInvite.meetingId) {
    destination.hash = `${INVITE_FRAGMENT}${encodeURIComponent(stashedInvite.code)}`;
  }
  return destination;
}

export function readMeetingInvite(groupId: string, meetingId: string): string | null {
  if (stashedInvite?.groupId !== groupId || stashedInvite.meetingId !== meetingId) return null;
  const code = stashedInvite.code.toUpperCase();
  // The compact URL uses alphanumerics. The existing callable expects the issued hyphenated code.
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** Redirect login replaces this document and would discard the invitation. */
export function hasWebMeetingInvite(pathname: string): boolean {
  if (!stashedInvite || stashedInvite.embedded) return false;
  const { groupId, meetingId } = stashedInvite;
  return stripLangPrefix(pathname).replace(/\/$/, "") === `/club/${groupId}/meetings/${meetingId}`;
}

export function clearDepartedMeetingInvite(pathname: string): void {
  if (!stashedInvite) return;
  const { groupId, meetingId, embedded } = stashedInvite;
  const entry = entryMeeting(pathname);
  if (entry?.groupId === groupId && entry.meetingId === meetingId) return;
  const path = stripLangPrefix(pathname).replace(/\/$/, "");
  if (!embedded && (path === "/onboarding" || path === `/club/${groupId}/meetings/${meetingId}`)) return;
  stashedInvite = null;
}

export function clearMeetingInvite(groupId: string, meetingId?: string): void {
  if (stashedInvite?.groupId === groupId && (!meetingId || stashedInvite.meetingId === meetingId)) {
    stashedInvite = null;
  }
}

export function meetingInviteQueryCode(issued: string): string {
  const compact = issued.replace("-", "");
  return INVITE_QUERY_CODE.test(compact) ? compact : "";
}
