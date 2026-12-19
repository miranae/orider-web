import { ORIDER_APP_STORE_URL, ORIDER_PLAY_STORE_URL } from "../../constants/appStoreLinks";
import { stripLangPrefix } from "../../i18n/detector";
import { clearMeetingInvite, CLUB_LINK_ID, parseMeetingToken } from "./meetingInviteEntry";

const FOCUS_KEY = "orider:focus-club";
export type FocusedClub = { groupId: string; meetingId?: string; at: number };

export function readFocusedClub(): FocusedClub | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(FOCUS_KEY) ?? "null") as FocusedClub | null;
    if (!value || typeof value.groupId !== "string" || !CLUB_LINK_ID.test(value.groupId) ||
      (value.meetingId !== undefined && (typeof value.meetingId !== "string" || !CLUB_LINK_ID.test(value.meetingId))) ||
      !Number.isFinite(value.at)) return null;
    return value;
  } catch {
    return null;
  }
}

export function focusClub(groupId: string, meetingId?: string): void {
  if (!CLUB_LINK_ID.test(groupId) || (meetingId !== undefined && !CLUB_LINK_ID.test(meetingId))) return;
  try {
    sessionStorage.setItem(FOCUS_KEY, JSON.stringify({ groupId, meetingId, at: Date.now() }));
  } catch { /* Storage can be unavailable in an in-app browser. */ }
}

export function clearFocusedClub(): void {
  const focus = readFocusedClub();
  if (focus) clearMeetingInvite(focus.groupId, focus.meetingId);
  try {
    sessionStorage.removeItem(FOCUS_KEY);
  } catch { /* Storage can be unavailable in an in-app browser. */ }
}

export function isFocusedClubPath(pathname: string, focus: FocusedClub): boolean {
  const path = stripLangPrefix(pathname).replace(/\/$/, "");
  const club = `/club/${focus.groupId}`;
  return path === club || path === `${club}/news` || path === "/onboarding" ||
    path.startsWith("/club/join/") || path.startsWith("/group/join/") ||
    new RegExp(`^${club}/meetings/(?!new$)[A-Za-z0-9_-]{1,128}(?:/live)?$`).test(path) ||
    path === `/m/${focus.groupId}/${focus.meetingId}`;
}

export function meetingAppLink(groupId: string, meetingId: string, userAgent: string, invite?: string) {
  if (!CLUB_LINK_ID.test(groupId) || !CLUB_LINK_ID.test(meetingId)) return null;
  const token = parseMeetingToken(invite);
  const target = `meeting/${groupId}/${meetingId}${token ? `?invite=${token}` : ""}`;
  if (/android/i.test(userAgent)) {
    const store = new URL(ORIDER_PLAY_STORE_URL);
    // #2380 and the native #5214 install contract forward the meeting token only on this user-initiated Play handoff.
    store.searchParams.set("referrer", `m=${groupId}/${meetingId}${token ? `&invite=${token}` : ""}`);
    return { href: `intent://${target}#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=${encodeURIComponent(store.href)};end` };
  }
  if (/iphone|ipad|ipod/i.test(userAgent)) return { href: `orider://${target}`, fallback: ORIDER_APP_STORE_URL };
  return null;
}
