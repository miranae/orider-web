import { laraArticleFromUrl } from "./laraMeetingSource";

/** Public Naver board metadata only; comments are never attendance counts. */
export interface CafeScheduleEntry {
  id: string;
  title: string;
  dates: string[];
  boardId: number;
  boardName: string;
  author: string;
  commentCount: number | null;
  url: string;
  closed: boolean;
  cancelled: boolean;
}
export interface ClubCafeSchedule {
  source: "naver-cafe";
  cafeUrl: string;
  syncedAt: number;
  entries: CafeScheduleEntry[];
  undatedCount: number;
  truncated: boolean;
}

export function parseLaraCafeSchedule(value: unknown): ClubCafeSchedule | null {
  if (value === null) return null;
  const schedule = value as ClubCafeSchedule | undefined;
  if (!schedule || schedule.source !== "naver-cafe" ||
      schedule.cafeUrl !== "https://cafe.naver.com/clublara" ||
      !Number.isFinite(schedule.syncedAt) || !Array.isArray(schedule.entries) ||
      schedule.entries.length > 250 || schedule.entries.some(entry =>
        !entry || !laraArticleFromUrl(entry.url) || !Array.isArray(entry.dates) ||
        entry.dates.some(date => typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)))) {
    throw new Error("Invalid cafe schedule");
  }
  return schedule;
}
