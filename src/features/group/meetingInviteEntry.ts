import { looksLikeLangCode, stripLangPrefix } from "../../i18n/detector";

export const CLUB_LINK_ID = /^[A-Za-z0-9_-]{1,128}$/;
const INVITE_CODE = /^[A-Za-z0-9]{4,12}$/;

export interface EmbeddedMeetingInvite {
  pathname: string;
  code: string;
  clear: () => void;
}

type MeetingIdentity = { groupId: string; meetingId: string };
let stashedInvite: (MeetingIdentity & { code: string }) | null = null;
let embeddedUrlInvite: { path: string; code: string; uid?: string } | null = null;

export function parseMeetingInviteCode(value: unknown): string | null {
  return typeof value === "string" && INVITE_CODE.test(value) ? value : null;
}

export function formatMeetingInviteCode(compact: string): string {
  const code = compact.toUpperCase();
  // The existing callable expects the issued hyphenated code.
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function isEmbeddedMeetingInvitePath(pathname: string): boolean {
  const [, eventId, groupId, meetingId] = stripLangPrefix(pathname)
    .match(/^\/embed\/event\/([^/]+)\/meeting\/([^/]+)\/([^/]+)\/?$/) ?? [];
  return !!groupId && !!meetingId && eventId === meetingId && CLUB_LINK_ID.test(groupId) && CLUB_LINK_ID.test(meetingId);
}

function inviteEntryPath(pathname: string): string {
  const path = stripLangPrefix(pathname);
  const prefix = path.split("/")[1];
  // LocaleRoot also redirects unsupported locale prefixes to a supported locale.
  if (path === pathname && prefix && looksLikeLangCode(prefix)) return path.slice(1 + prefix.length);
  return path;
}

function entryMeeting(pathname: string): MeetingIdentity | null {
  const [, groupId, meetingId] = inviteEntryPath(pathname).match(/^\/m\/([^/]+)\/([^/]+)\/?$/) ?? [];
  if (!groupId || !meetingId || !CLUB_LINK_ID.test(groupId) || !CLUB_LINK_ID.test(meetingId)) return null;
  return { groupId, meetingId };
}

function isEmbeddedMeetingEntry(path: string): boolean {
  return /^\/embed\/event\/[^/]+\/meeting\//.test(path);
}

function withoutInviteFragment(hash: string): string {
  if (!hash) return hash;
  const parts = hash.slice(1).split("&").filter(part => !new URLSearchParams(part).has("invite"));
  return parts.length ? `#${parts.join("&")}` : "";
}

export function meetingInviteUrlToClean(pathname: string, search: string, hash = ""): boolean {
  const path = inviteEntryPath(pathname);
  return (path.startsWith("/m/") || isEmbeddedMeetingEntry(path))
    && (new URLSearchParams(search).has("invite") || withoutInviteFragment(hash) !== hash);
}

/** Remove invite parameters before routing, Firebase initialization or telemetry. */
export function stashMeetingInvite(url = new URL(window.location.href)): void {
  if (!meetingInviteUrlToClean(url.pathname, url.search, url.hash)) return;
  const path = inviteEntryPath(url.pathname);
  const queryCode = url.searchParams.get("invite");
  const meeting = entryMeeting(url.pathname);
  if (meeting) {
    const code = parseMeetingInviteCode(queryCode ?? new URLSearchParams(url.hash.slice(1)).get("invite"));
    stashedInvite = code ? { ...meeting, code } : null;
  }
  if (isEmbeddedMeetingInvitePath(path)) {
    const code = parseMeetingInviteCode(queryCode);
    embeddedUrlInvite = code ? { path, code } : null;
  }
  url.searchParams.delete("invite");
  const cleanedHash = withoutInviteFragment(url.hash);
  if (cleanedHash !== url.hash) url.hash = cleanedHash;
  if (window.location.pathname === url.pathname &&
    meetingInviteUrlToClean(url.pathname, window.location.search, window.location.hash)) {
    window.history.replaceState(window.history.state, "", url);
  }
}

/** Reopen the same compact meeting link in a fresh browser context. */
export function appendMeetingInviteForExternalBrowser(destination: URL): URL {
  const identity = entryMeeting(destination.pathname);
  if (destination.origin === window.location.origin && identity && stashedInvite &&
    identity.groupId === stashedInvite.groupId && identity.meetingId === stashedInvite.meetingId) {
    destination.searchParams.delete("invite");
    const hash = withoutInviteFragment(destination.hash);
    destination.hash = hash ? `${hash}&invite=${stashedInvite.code}` : `invite=${stashedInvite.code}`;
  }
  return destination;
}

export function readMeetingInvite(groupId: string, meetingId: string): string | null {
  if (stashedInvite?.groupId !== groupId || stashedInvite.meetingId !== meetingId) return null;
  return formatMeetingInviteCode(stashedInvite.code);
}

export function readEmbeddedUrlInvite(pathname: string, uid: string): string | null {
  if (!embeddedUrlInvite || embeddedUrlInvite.path !== inviteEntryPath(pathname)) return null;
  if (embeddedUrlInvite.uid && embeddedUrlInvite.uid !== uid) {
    embeddedUrlInvite = null;
    return null;
  }
  embeddedUrlInvite.uid = uid;
  return embeddedUrlInvite.code;
}

export function clearEmbeddedUrlInvite(pathname: string): void {
  if (embeddedUrlInvite?.path === inviteEntryPath(pathname)) embeddedUrlInvite = null;
}

/** Redirect login replaces this document and would discard the invitation. */
export function hasWebMeetingInvite(pathname: string): boolean {
  if (!stashedInvite) return false;
  const { groupId, meetingId } = stashedInvite;
  return stripLangPrefix(pathname).replace(/\/$/, "") === `/club/${groupId}/meetings/${meetingId}`;
}

export function clearDepartedMeetingInvite(pathname: string): void {
  if (embeddedUrlInvite && embeddedUrlInvite.path !== inviteEntryPath(pathname)) embeddedUrlInvite = null;
  if (!stashedInvite) return;
  const { groupId, meetingId } = stashedInvite;
  const entry = entryMeeting(pathname);
  if (entry?.groupId === groupId && entry.meetingId === meetingId) return;
  const path = stripLangPrefix(pathname).replace(/\/$/, "");
  if (path === "/onboarding" || path === `/club/${groupId}/meetings/${meetingId}`) return;
  stashedInvite = null;
}

export function clearMeetingInvite(groupId: string, meetingId?: string): void {
  if (stashedInvite?.groupId === groupId && (!meetingId || stashedInvite.meetingId === meetingId)) {
    stashedInvite = null;
  }
}

export function meetingInviteQueryCode(issued: string): string {
  const compact = issued.replace("-", "");
  return parseMeetingInviteCode(compact) ?? "";
}
