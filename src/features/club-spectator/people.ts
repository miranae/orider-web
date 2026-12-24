import { liveRiders } from "./presentation";
import type { MeetingSpectatorSnapshot } from "./types";

export function hasCourseComparison(snapshot: MeetingSpectatorSnapshot) {
  return snapshot.venue ? snapshot.venue === "indoor" : Boolean(snapshot.course);
}

export function spectatorPeople(snapshot: MeetingSpectatorSnapshot, now: number, locale: string) {
  const riders = liveRiders(snapshot, now);
  const byId = new Map(riders.map(r => [r.uid, r]));
  // 구 서버에서도 위치 수신 인원만 표시한다. 신청 인원을 추측하지 않는다.
  const participants: NonNullable<MeetingSpectatorSnapshot["participants"]> = snapshot.participants ?? riders.map(r => ({uid: r.uid, displayName: r.displayName, status: r.status}));
  const people = participants.map(p => ({...p, rider: byId.get(p.uid), rank: null as number | null,
    state: byId.get(p.uid)?.status ?? (p.signalDelayed && p.status === "RIDING" ? "LOST_SIGNAL" : ["REGISTERED", "PAID", "CHECKED_IN"].includes(p.status) ? "WAITING" : ["FINISHED", "DNF"].includes(p.status) ? p.status : "LOCATION_PENDING")}));
  // 코스 있는 모임은 서버 진행값(P6, 다시 계산하지 않음) 순으로 세우고 순위를 붙인다. 진행값이 없으면 받은 순서대로 뒤에 둔다.
  // 야외 모임은 이름순으로 표시하고, 동명이인은 응답 순서와 무관하게 UID로 정렬한다.
  if (!hasCourseComparison(snapshot)) return people.sort((a, b) =>
    a.displayName.localeCompare(b.displayName, locale) || (a.uid < b.uid ? -1 : Number(a.uid > b.uid)));
  const ranked = people.filter(p => p.rider?.progressM != null).sort((a, b) => b.rider!.progressM! - a.rider!.progressM!)
    .map((p, index) => ({...p, rank: index + 1}));
  return [...ranked, ...people.filter(p => p.rider?.progressM == null)];
}
export function spectatorStatus(status: string, en: boolean) {
  const words: Record<string, [string, string]> = {WAITING: ["출발 대기", "Waiting to start"], LOCATION_PENDING: ["위치 대기", "Waiting for position"], RIDING: ["주행 중", "Riding"], STOPPED: ["정지", "Stopped"], LOST_SIGNAL: ["수신 지연", "Signal delayed"], FINISHED: ["주행 완료", "Finished"], DNF: ["중도 종료", "DNF"]};
  return words[status]?.[en ? 1 : 0] ?? status;
}
