import { useEffect, useState } from "react";
import type { Meeting, Registration } from "./domain";
import { meetingStartMs } from "./meetingSchedule";

export function placeOfferDeadline(meeting: Meeting, person: Registration | undefined) {
  if (meeting.status !== "open" || person?.status !== "offered" || !Number.isFinite(person.offerUntil)) return NaN;
  return Math.min(person.offerUntil!, meetingStartMs(meeting.date, meeting.time));
}

export function meetingSeatCounts(meeting: Meeting, now: number) {
  return {
    joined: meeting.registrations.filter(person => person.status === "joined").length,
    reserved: pendingPlaceOffers(meeting, now).length,
    waiting: meeting.registrations.filter(person => person.status === "waiting").length,
  };
}

export function getMyMeetingPreparation(meeting: Meeting, uid: string) {
  const registration = meeting.registrations.find(person => person.memberId === uid && person.status === "joined");
  if (!registration) return undefined;

  const join = meeting.joins.find(point => point.id === registration.joinId);
  const team = meeting.teams?.find(group => group.memberIds.includes(uid));
  const leaderId = team?.leaderId;
  const leader = leaderId && team?.memberIds.includes(leaderId) &&
    meeting.registrations.some(person => person.memberId === leaderId && person.status === "joined")
    ? leaderId : undefined;
  return { join, team, leader };
}

/** 서버는 제안 기한을 본인에게만 준다. 남의 제안은 기한(until) 없이 유효 제안으로 센다 — 서버 정원 계산과 같다. */
export function pendingPlaceOffers(meeting: Meeting, now: number): { memberId: string; until?: number }[] {
  return meeting.registrations.flatMap(person => {
    if (person.status === "offered" && person.offerUntil === undefined) {
      return meeting.status === "open" && meetingStartMs(meeting.date, meeting.time) > now
        ? [{ memberId: person.memberId }]
        : [];
    }
    const until = placeOfferDeadline(meeting, person);
    return until > now
      ? [{ memberId: person.memberId, until }]
      : [];
  });
}

/** Refresh presentation at the next deadline and when returning to the page. */
export function usePlaceOfferClock(meeting: Meeting | undefined) {
  const [tick, setTick] = useState(0);
  const now = Date.now();
  const start = meeting ? meetingStartMs(meeting.date, meeting.time) : NaN;
  const next = (meeting ? pendingPlaceOffers(meeting, now) : []).reduce(
    (earliest, offer) => Math.min(earliest, offer.until ?? earliest), start > now ? start : Infinity,
  );
  useEffect(() => {
    if (!meeting) return;
    const refresh = () => setTick(value => value + 1);
    const timer = Number.isFinite(next)
      ? window.setTimeout(refresh, Math.min(2_147_483_647, Math.max(0, next - Date.now())))
      : undefined;
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [meeting, next, tick]);
  return now;
}
