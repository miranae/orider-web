import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";

export const BOARD_SEGMENTS = ["course", "course_leg_v1", "first_km_v1"] as const;
export const BOARD_POWERS = ["measured", "estimated"] as const;
export const BOARD_SCOPES = ["all", "friends", "club"] as const;

export type BoardQuery = {
  courseId: string;
  segmentId: typeof BOARD_SEGMENTS[number];
  powerSource: typeof BOARD_POWERS[number];
  scope: typeof BOARD_SCOPES[number];
  clubId?: string;
};
export type BoardEntry = {
  rank: number;
  userId: string;
  elapsedMs: number;
  finishedAt: number;
  isMe: boolean;
  /** 목록 밖의 내 기록에는 이름이 없고, 순위 이름을 숨긴 라이더는 빈 문자열이다. */
  nickname?: string;
};
export type Board = { entries: BoardEntry[]; me: BoardEntry | null; truncated: boolean };

export async function readIndoorLeaderboard(services: FirebaseServices, query: BoardQuery, courseHash: string): Promise<Board> {
  const viewer = services.auth.currentUser;
  await services.ensureAppCheckReady();
  if (services.auth.currentUser !== viewer) throw new Error("account_changed");
  return (await httpsCallable<BoardQuery & { courseHash: string }, Board>(services.functions, "getIndoorLeaderboard")(
    { ...query, courseHash })).data;
}
