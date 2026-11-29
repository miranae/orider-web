import { liveRiders } from "./presentation";
import type { MeetingSpectatorSnapshot } from "./types";
export function spectatorPeople(snapshot: MeetingSpectatorSnapshot, now: number) {
  const riders = liveRiders(snapshot, now);
  const byId = new Map(riders.map(r => [r.uid, r]));
  // 구 서버에서도 위치 수신 인원만 표시한다. 신청 인원을 추측하지 않는다.
  const participants = snapshot.participants ?? riders.map(r => ({uid: r.uid, displayName: r.displayName, status: r.status}));
  const people = participants.map(p => {
    const hidden = "locationHidden" in p && p.locationHidden === true;
    const rider = hidden ? undefined : byId.get(p.uid);
    const state = rider?.status ?? (["REGISTERED", "PAID", "CHECKED_IN"].includes(p.status) ? "WAITING" : ["FINISHED", "DNF"].includes(p.status) ? p.status
      // 공개 범위로 위치를 받지 않는 주행자는 신호 문제(위치 대기·수신 지연)와 구분한다.
      : hidden ? "LOCATION_HIDDEN" : "LOCATION_PENDING");
    return {...p, rider, state, rank: null as number | null};
  });
  // 코스 있는 모임은 서버 진행값(P6, 다시 계산하지 않음) 순으로 세우고 순위를 붙인다. 진행값이 없으면 받은 순서대로 뒤에 둔다.
  // 코스 없는 야외 모임은 진행값이 없으므로 받은 순서를 그대로 쓴다.
  if (!snapshot.course) return people;
  const ranked = people.filter(p => p.rider?.progressM != null).sort((a, b) => b.rider!.progressM! - a.rider!.progressM!)
    .map((p, index) => ({...p, rank: index + 1}));
  return [...ranked, ...people.filter(p => p.rider?.progressM == null)];
}
export function spectatorStatus(status: string, en: boolean) {
  const words: Record<string, [string, string]> = {WAITING: ["출발 대기", "Waiting to start"], LOCATION_PENDING: ["위치 대기", "Waiting for position"], LOCATION_HIDDEN: ["위치 비공개", "Location private"], RIDING: ["주행 중", "Riding"], STOPPED: ["정지", "Stopped"], LOST_SIGNAL: ["수신 지연", "Signal delayed"], FINISHED: ["주행 완료", "Finished"], DNF: ["중도 종료", "DNF"]};
  return words[status]?.[en ? 1 : 0] ?? status;
}
