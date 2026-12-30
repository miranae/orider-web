/** 자동 중계가 누구를 어떤 시점으로 보여 줄지 정한다. 순위·격차는 서버 값만 읽는다. */
import { courseLine, type PlaybackRider } from "./playback";
import type { ObserverCourse, ObserverRider } from "./types";

export const MIN_SHOT_MS = 8000;
export const ROTATE_MS = 20000;
/** 같은 두 사람의 접전을 이만큼 비추면 다른 장면을 한 번 보여 준다. */
export const BATTLE_MAX_MS = 40000;
const FINISH_M = 300;
const BATTLE_M = 10;

export interface DirectorRider {
  uid: string;
  rank: number | null;
  gapToLeaderM: number | null;
  /** 서버 진행값. 1위 행이 없어 선두 격차가 비어도 접전을 판단한다. */
  progressM?: number | null;
  /** 결승까지 남은 거리. 결승을 모르면(코스 없음·순환 코스) null. 화면에 보여 주지 않는다. */
  remainingM: number | null;
  /** 새 위치를 받고 있어 고를 수 있다. */
  fresh: boolean;
}
export interface Shot {
  uid: string;
  view: "drone" | "chase";
  startedAt: number;
  rule: "finish" | "battle" | "rotate";
  /** 접전 장면의 두 사람 */
  pair?: string;
  /** 오래 비춘 접전. 이 순환 장면이 끝날 때까지 접전 장면을 쉰다. */
  rested?: string;
}

/** 서버 값(순위·격차·진행)과 재생 상태를 합쳐 중계 후보를 만든다. 화면에 남아 있는 사람만 나온다. */
export function directorRiders(riders: readonly ObserverRider[], playing: readonly PlaybackRider[], course: ObserverCourse | null): DirectorRider[] {
  const byUid = new Map(riders.map(r => [r.uid, r]));
  const finishM = course ? course.finishM ?? (courseLine(course).loop ? null : course.distanceM) : null;
  return playing.map(p => {
    const rider = byUid.get(p.uid);
    return {uid: p.uid, rank: rider?.rank ?? null, gapToLeaderM: rider?.gapToLeaderM ?? null, progressM: rider?.progressM ?? null,
      remainingM: finishM !== null && rider?.courseM != null && !p.reverse ? finishM - rider.courseM : null,
      fresh: !p.delayed && p.status !== "FINISHED"};
  });
}

/** riders 에는 화면에 남아 있는 사람만 넘긴다. */
export function direct(previous: Shot | null, riders: readonly DirectorRider[], now: number): Shot | null {
  const ordered = [...riders].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  const current = previous && ordered.some(r => r.uid === previous.uid) ? previous : null;
  if (current && now - current.startedAt < MIN_SHOT_MS) return current;
  const fresh = ordered.filter(r => r.fresh);
  if (!fresh.length) return current;
  const shot = (uid: string, rule: Shot["rule"], pair?: string): Shot =>
    current && current.uid === uid && current.rule === rule && current.pair === pair && current.view === "drone"
      ? current : {uid, rule, view: "drone", startedAt: now, pair};
  const leader = fresh.find(r => r.rank === 1);
  if (leader && leader.remainingM !== null && leader.remainingM <= FINISH_M) return shot(leader.uid, "finish");
  const gap = (r: DirectorRider) => r.gapToLeaderM ?? (r.rank === 1 ? 0 : null);
  // 진행값이 있으면 그 차를, 없으면(event_snapshot 형식) 선두 격차의 차를 쓴다.
  const between = (front: DirectorRider, rear: DirectorRider) => {
    if (front.progressM != null && rear.progressM != null) return front.progressM - rear.progressM;
    const a = gap(front), b = gap(rear);
    return a === null || b === null ? null : a - b;
  };
  const ranked = ordered.filter(r => r.rank !== null);
  // 한 접전을 오래 비췄으면 순환 장면 하나를 끝까지 본 뒤에 접전으로 돌아온다.
  let rested = current?.rested && now - current.startedAt < ROTATE_MS ? current.rested : undefined;
  for (let i = 1; i < ranked.length; i += 1) {
    const front = ranked[i - 1]!;
    const rear = ranked[i]!;
    if (!front.fresh || !rear.fresh) continue;
    const apart = between(front, rear);
    if (apart === null || Math.abs(apart) > BATTLE_M) continue;
    // 두 사람이 자리를 바꿔도 같은 접전이다.
    const pair = [front.uid, rear.uid].sort().join("|");
    if (rested) break;
    if (current?.rule === "battle" && current.pair === pair && now - current.startedAt >= BATTLE_MAX_MS) { rested = pair; break; }
    // 보던 접전이면 비추던 사람과 시작 시각을 그대로 둔다. 자리가 바뀔 때마다 컷하지 않는다.
    if (current?.rule === "battle" && current.pair === pair) return current;
    return shot(rear.uid, "battle", pair);
  }
  if (current?.rule === "rotate" && now - current.startedAt < ROTATE_MS && fresh.some(r => r.uid === current.uid)) return current;
  const from = current ? ordered.findIndex(r => r.uid === current.uid) : -1;
  const next = [...ordered.slice(from + 1), ...ordered.slice(0, from + 1)].find(r => r.fresh)!;
  return {uid: next.uid, rule: "rotate", view: current?.view === "drone" ? "chase" : "drone", startedAt: now, rested};
}
