import { looksLikeLangCode, stripLangPrefix } from "../../i18n/detector";

export const CLUB_LINK_ID = /^[A-Za-z0-9_-]{1,128}$/;
const INVITE_CODE = /^[A-Za-z0-9]{4,12}$/;

export interface EmbeddedMeetingInvite {
  pathname: string;
  code: string;
  clear: () => void;
}

type MeetingIdentity = { groupId: string; meetingId: string };
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const KEY = "orider:meeting-invite:v1";
const TTL = 60 * 60_000;
type InviteSession = MeetingIdentity & {
  code?: string;
  invalid?: boolean;
  at: number;
  uid?: string;
  requestId?: string;
  loginPending?: boolean;
  socialState?: string;
  viewed?: boolean;
  wasMember?: boolean;
  publicJoin?: boolean;
  result?: import("./meetingInviteApi").MeetingJoinResult;
};
let memory: InviteSession | null | undefined;
let capturedWebEntry: MeetingIdentity | null = null;
const listeners = new Set<() => void>();
const reportedStorageFailures = new Set<string>();

function reportStorageFailure(operation: "read" | "write" | "remove") {
  if (reportedStorageFailures.has(operation)) return;
  reportedStorageFailures.add(operation);
  void import("../../services/errorLogger").then(({ logClientError }) => {
    logClientError("MeetingInviteSession", new Error(`meeting-invite-storage-${operation}`));
  }).catch(() => {});
}

export function subscribeMeetingSession(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readMeetingSession(): InviteSession | null {
  if (memory === undefined) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as InviteSession | null;
      memory = saved && typeof saved.groupId === "string" && CLUB_LINK_ID.test(saved.groupId)
        && typeof saved.meetingId === "string" && CLUB_LINK_ID.test(saved.meetingId)
        && (!saved.code || parseMeetingInvite(saved.code))
        && (saved.uid === undefined || typeof saved.uid === "string")
        && (saved.requestId === undefined || CLUB_LINK_ID.test(saved.requestId))
        ? saved : null;
    } catch {
      memory = null;
      reportStorageFailure("read");
    }
  }
  if (memory && (!Number.isFinite(memory.at) || memory.at > Date.now() || Date.now() - memory.at >= TTL)) {
    const expired = memory;
    // Preserve the fact that this link required a credential after erasing it.
    memory = expired.code || expired.invalid
      ? { groupId: expired.groupId, meetingId: expired.meetingId, invalid: true, at: Date.now(), viewed: expired.viewed }
      : null;
    const replacement = memory;
    queueMicrotask(() => { if (memory === replacement) saveMeetingSession(replacement); });
  }
  return memory ?? null;
}

export function saveMeetingSession(session: InviteSession | null) {
  memory = session;
  let persisted = true;
  try {
    if (session) sessionStorage.setItem(KEY, JSON.stringify(session));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Same-document sign-in still works with the in-memory session.
    persisted = false;
    reportStorageFailure(session ? "write" : "remove");
  }
  listeners.forEach(listener => listener());
  return persisted;
}

/** Bind only a successful login started for this exact attendance request. */
export function completeMeetingInviteLogin(requestId: string, uid: string) {
  const session = readMeetingSession();
  if (!session?.loginPending || session.uid || session.requestId !== requestId) return false;
  saveMeetingSession({ ...session, uid, socialState: undefined });
  return true;
}

export function bindMeetingInviteSocialState(requestId: string, state: string, returnTo: string) {
  const session = readMeetingSession();
  if (!session?.loginPending || session.uid || session.requestId !== requestId || !hasWebMeetingInvite(new URL(returnTo, window.location.origin).pathname)) return false;
  return saveMeetingSession({ ...session, socialState: state });
}

export function completeMeetingInviteSocialLogin(state: string, uid: string, returnTo: string) {
  const session = readMeetingSession();
  if (!session?.requestId || session.socialState !== state || !hasWebMeetingInvite(new URL(returnTo, window.location.origin).pathname)) return false;
  return completeMeetingInviteLogin(session.requestId, uid);
}

export function cancelMeetingInviteSocialLogin(state: string | null): string | undefined {
  const session = readMeetingSession();
  if (!state || session?.socialState !== state || !session.loginPending || session.uid) return;
  saveMeetingSession({ ...session, requestId: undefined, loginPending: undefined, socialState: undefined });
  return `/club/${session.groupId}/meetings/${session.meetingId}`;
}

export function meetingSession(groupId: string, meetingId: string) {
  const session = readMeetingSession();
  return session?.groupId === groupId && session.meetingId === meetingId ? session : null;
}

export function enterMeetingLink(groupId: string, meetingId: string) {
  const captured = capturedWebEntry;
  capturedWebEntry = null;
  if (captured?.groupId !== groupId || captured.meetingId !== meetingId || !meetingSession(groupId, meetingId)) {
    saveMeetingSession({ groupId, meetingId, at: Date.now() });
  }
}

export function beginMeetingVisit(groupId: string, meetingId: string) {
  if (!meetingSession(groupId, meetingId)) saveMeetingSession({ groupId, meetingId, at: Date.now() });
}

export function parseMeetingToken(value: unknown): string | null {
  return typeof value === "string" && TOKEN.test(value) ? value : null;
}

export function parseMeetingInvite(value: unknown): string | null {
  return parseMeetingToken(value) ?? parseMeetingInviteCode(value);
}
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
  const values = [...url.searchParams.getAll("invite"), ...new URLSearchParams(url.hash.slice(1)).getAll("invite")];
  const code = values.length === 1 ? parseMeetingInvite(values[0]) : null;
  const meeting = entryMeeting(url.pathname);
  if (meeting) {
    capturedWebEntry = meeting;
    saveMeetingSession({ ...meeting, code: code ?? undefined, invalid: !code, at: Date.now() });
  }
  else if (path.startsWith("/m/")) saveMeetingSession(null);
  if (isEmbeddedMeetingInvitePath(path)) embeddedUrlInvite = code ? { path, code } : null;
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
  const stashedInvite = readMeetingSession();
  if (destination.origin === window.location.origin && identity && stashedInvite?.code &&
    identity.groupId === stashedInvite.groupId && identity.meetingId === stashedInvite.meetingId) {
    destination.searchParams.delete("invite");
    const hash = withoutInviteFragment(destination.hash);
    destination.hash = hash ? `${hash}&invite=${stashedInvite.code}` : `invite=${stashedInvite.code}`;
  }
  return destination;
}

export function readMeetingInvite(groupId: string, meetingId: string): string | null {
  const code = meetingSession(groupId, meetingId)?.code;
  return code ? parseMeetingToken(code) ?? formatMeetingInviteCode(code) : null;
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

/** OAuth callbacks can temporarily take the tab away from the bound meeting. */
export function isMeetingInviteAuthReturn(pathname: string): boolean {
  const path = stripLangPrefix(pathname).replace(/\/$/, "");
  return path === "/strava/callback" || path === "/auth/social/callback";
}

/** Keep invite sign-in in place so blocked storage does not lose the request. */
export function hasWebMeetingInvite(pathname: string): boolean {
  const stashedInvite = readMeetingSession();
  if (!stashedInvite) return false;
  const { groupId, meetingId } = stashedInvite;
  return stripLangPrefix(pathname).replace(/\/$/, "") === `/club/${groupId}/meetings/${meetingId}`;
}

export function clearDepartedMeetingInvite(pathname: string): void {
  if (embeddedUrlInvite && embeddedUrlInvite.path !== inviteEntryPath(pathname)) embeddedUrlInvite = null;
  const stashedInvite = readMeetingSession();
  if (!stashedInvite) return;
  const { groupId, meetingId } = stashedInvite;
  const entry = entryMeeting(pathname);
  if (entry?.groupId === groupId && entry.meetingId === meetingId) return;
  const path = stripLangPrefix(pathname).replace(/\/$/, "");
  if (path === "/onboarding" || isMeetingInviteAuthReturn(path)
    || path === `/club/${groupId}/meetings/${meetingId}`) return;
  saveMeetingSession(null);
}

export function clearMeetingInvite(groupId: string, meetingId?: string): void {
  const stashedInvite = readMeetingSession();
  if (stashedInvite?.groupId === groupId && (!meetingId || stashedInvite.meetingId === meetingId)) {
    saveMeetingSession(null);
  }
}
