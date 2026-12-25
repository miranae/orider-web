/** 서버 순위가 바뀌어 5초 유지된 선두 교체·추월과 완주를 알린다. */
export const NOTICE_HOLD_MS = 5000;
export interface NoticeRider { uid: string; rank: number | null; status: string }
export interface RaceNotice { kind: "lead" | "pass" | "finish"; uid: string; otherUid?: string }

export function createNoticeTracker() {
  const confirmed = new Map<string, number>();
  const pending = new Map<string, {rank: number; since: number}>();
  const finished = new Map<string, boolean>();
  let quietUntil: number | null = null;
  return {
    /** connected 가 false 면 순위 기준을 버린다. 다시 연결된 직후의 순위 변화는 알리지 않는다. 완주는 표본이 낡아도 알린다. */
    update(riders: readonly NoticeRider[], now: number, connected: boolean): RaceNotice[] {
      const notices: RaceNotice[] = [];
      for (const rider of riders) {
        const done = rider.status === "FINISHED";
        if (done && finished.get(rider.uid) === false) notices.push({kind: "finish", uid: rider.uid});
        finished.set(rider.uid, done);
      }
      if (!connected) { confirmed.clear(); pending.clear(); quietUntil = null; return notices; }
      quietUntil ??= now + NOTICE_HOLD_MS;
      const quiet = now < quietUntil;
      const committed: {uid: string; rank: number; before: number}[] = [];
      for (const {uid, rank} of riders) {
        if (rank === null) { pending.delete(uid); continue; }
        const before = confirmed.get(uid);
        if (before === undefined || quiet) { confirmed.set(uid, rank); pending.delete(uid); continue; }
        if (rank === before) { pending.delete(uid); continue; }
        const candidate = pending.get(uid);
        if (candidate?.rank !== rank) pending.set(uid, {rank, since: now});
        else if (now - candidate.since >= NOTICE_HOLD_MS) committed.push({uid, rank, before});
      }
      for (const {uid, rank, before} of committed) {
        if (rank < before) {
          // 그 자리에 있던 사람이 지금 뒤에 있을 때만 추월로 본다.
          const other = [...confirmed].find(([id, value]) => id !== uid && value === rank &&
            (riders.find(r => r.uid === id)?.rank ?? 0) > rank)?.[0];
          if (rank === 1) notices.push({kind: "lead", uid, otherUid: other});
          else if (other) notices.push({kind: "pass", uid, otherUid: other});
        }
      }
      for (const {uid, rank} of committed) { confirmed.set(uid, rank); pending.delete(uid); }
      return notices;
    },
  };
}
