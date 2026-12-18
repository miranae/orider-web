/**
 * 대회 "나가요" — 이 대회에 나갈 예정이라고 표시한다(대회 접수가 아니다).
 *
 * 서버가 사람 수·거리별 수·내 표시와, 내가 볼 수 있는 사람(친구·같은 클럽)만 이름과 함께 준다.
 * 그 밖의 사람은 수(`hiddenCount`)로만 온다 — 화면은 받은 것만 그린다.
 */
import { httpsCallable, type Functions } from "firebase/functions";

export type RaceGoingRelation = "friend" | "club";

export interface RaceGoingPerson {
  uid: string;
  displayName: string;
  photoUrl: string | null;
  distanceLabel: string | null;
  relation: RaceGoingRelation;
}

export interface RaceGoingSummary {
  total: number;
  byDistance: Array<{ label: string; count: number }>;
  /** 내가 "나가요"를 눌렀으면 고른 거리(없으면 null), 안 눌렀으면 null 자체. */
  mine: { distanceLabel: string | null } | null;
  /** 내가 볼 수 있는 다른 사람(친구·같은 클럽). 나는 넣지 않는다. */
  people: RaceGoingPerson[];
  hiddenCount: number;
}

export class RaceGoingContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RaceGoingContractError";
  }
}

const RELATIONS: readonly RaceGoingRelation[] = ["friend", "club"];

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

function label(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** 응답을 방어적으로 읽는다 — 모양이 틀린 사람·거리는 버리고, 본체가 없으면 오류다. */
export function parseRaceGoing(value: unknown): RaceGoingSummary {
  if (!value || typeof value !== "object") throw new RaceGoingContractError("raceGoing 응답을 읽지 못했습니다");
  const d = value as Record<string, unknown>;
  const byDistance = Array.isArray(d.byDistance)
    ? d.byDistance.flatMap((e) => {
      const row = e as Record<string, unknown> | null;
      const name = label(row?.label);
      const n = count(row?.count);
      return name && n > 0 ? [{ label: name, count: n }] : [];
    })
    : [];
  const people = Array.isArray(d.people)
    ? d.people.flatMap((e) => {
      const row = e as Record<string, unknown> | null;
      const uid = label(row?.uid);
      const displayName = label(row?.displayName);
      const relation = RELATIONS.find((r) => r === row?.relation);
      if (!uid || !displayName || !relation) return [];
      return [{ uid, displayName, photoUrl: label(row?.photoUrl), distanceLabel: label(row?.distanceLabel), relation }];
    })
    : [];
  const mineRaw = d.mine as Record<string, unknown> | null | undefined;
  const mine = mineRaw && typeof mineRaw === "object" ? { distanceLabel: label(mineRaw.distanceLabel) } : null;
  // `people` 에는 나를 넣지 않는다. 전체 수가 보이는 사람보다 적게 오면 보이는 쪽에 맞춘다.
  const total = Math.max(count(d.total), people.length + (mine ? 1 : 0));
  return { total, byDistance, mine, people, hiddenCount: count(d.hiddenCount) };
}

export async function fetchRaceGoing(functions: Functions, raceId: string): Promise<RaceGoingSummary> {
  const res = await httpsCallable<{ raceId: string }, unknown>(functions, "getRaceGoing")({ raceId });
  return parseRaceGoing(res.data);
}

/** 나가요 표시·거리 바꾸기(`going: true`)와 취소(`going: false`). 바뀐 요약을 돌려받는다. */
export async function saveRaceGoing(
  functions: Functions,
  raceId: string,
  going: boolean,
  distanceLabel: string | null,
): Promise<RaceGoingSummary> {
  const res = await httpsCallable<{ raceId: string; going: boolean; distanceLabel: string | null }, unknown>(
    functions,
    "setRaceGoing",
  )({ raceId, going, distanceLabel: going ? distanceLabel : null });
  return parseRaceGoing(res.data);
}
