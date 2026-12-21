import { LARA_CAFE_ID, laraArticleFromUrl, laraArticleUrl } from "@shared/laraMeetingSource";
import type { ClubMeetingSnapshot } from "../../services/clubMeetings";

export function showsInternalRegistration(item: ClubMeetingSnapshot): boolean {
  if ((item.registrationMode !== undefined && item.registrationMode !== "direct") || item.meeting.capacity === null) return false;
  const ended = item.rideStatus === "CANCELLED" || item.rideStatus === "FINISHED" || item.meeting.status === "cancelled";
  return item.canUseInternalRegistration === undefined || item.canUseInternalRegistration === true || (ended && item.registrationMode === "direct");
}

export function validatedMeetingSource(item: ClubMeetingSnapshot) {
  const raw = item.source?.url;
  if (!raw) return;
  const article = laraArticleFromUrl(raw);
  if (article && item.sourceKey === `lara:${LARA_CAFE_ID}:${article}`) return { provider: "club-lara" as const, url: laraArticleUrl(article) };
  try {
    const url = new URL(raw);
    const goods = url.searchParams.get("goodsNum");
    const departure = item.source?.selNum;
    const id = /^[1-9]\d{0,15}$/;
    if (url.origin === "https://www.tour08.co.kr" && !url.username && !url.password &&
      url.pathname === "/home/goods_view/index.asp" && goods && departure && id.test(goods) && id.test(departure) &&
      item.sourceKey === `tour08:${goods}:${departure}`) return { provider: "travel-workshop" as const, url: `${url.origin}${url.pathname}?ts=goods_day&strApart=E&strBpart=1&strCpart=1&goodsNum=${goods}` };
  } catch { /* Ignore invalid source links. */ }
}

export function meetingSourceLink(item: ClubMeetingSnapshot): string | undefined {
  return validatedMeetingSource(item)?.url;
}

function laraLinkKey(uid: string, groupId: string, articleId: string) {
  return "orider.lara-meeting:" + JSON.stringify([uid, groupId, articleId]);
}

export function rememberLaraMeeting(uid: string, groupId: string, articleId: string, eventId: string) {
  try { sessionStorage.setItem(laraLinkKey(uid, groupId, articleId), eventId); }
  catch { /* The meeting list and source lookup also expose existing links. */ }
}

export function readLaraMeeting(uid: string, groupId: string, articleId: string) {
  try {
    const eventId = sessionStorage.getItem(laraLinkKey(uid, groupId, articleId));
    if (eventId && /^[\w-]{1,128}$/.test(eventId)) return eventId;
  } catch { /* No cached link. */ }
}
