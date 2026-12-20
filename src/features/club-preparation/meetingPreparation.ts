import { useEffect, useState } from "react";
import type { Meeting } from "./domain";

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

export function pendingPlaceOffers(meeting: Meeting, now: number) {
  return meeting.registrations.flatMap(person => {
    const until = person.offerUntil;
    return person.status === "offered" && until !== undefined && Number.isFinite(until) && until > now
      ? [{ memberId: person.memberId, until }]
      : [];
  });
}

/** Refresh presentation at the next deadline and when returning to the page. */
export function usePlaceOfferClock(meeting: Meeting | undefined) {
  const [tick, setTick] = useState(0);
  const now = Date.now();
  const next = (meeting ? pendingPlaceOffers(meeting, now) : []).reduce(
    (earliest, offer) => Math.min(earliest, offer.until), Infinity,
  );
  useEffect(() => {
    if (!meeting) return;
    const refresh = () => setTick(value => value + 1);
    const timer = Number.isFinite(next)
      ? window.setTimeout(refresh, Math.min(2_147_483_647, Math.max(0, next - Date.now())))
      : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [meeting, next, tick]);
  return now;
}
