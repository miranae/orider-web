/**
 * 모임 집결 시각 하한 — 서버(orider-g1-web `functions/src/event/club-meetings.ts`
 * `createClubMeeting`/`updateClubMeeting`)와 같은 경계다: 시각이 현재 이하이면 거부하고
 * 미래만 허용한다. 서버가 권위 있는 검증이고, 여기서는 저장 전에 같은 규칙으로 막아
 * 사용자가 바로 고칠 수 있게 한다.
 */
/** 서버가 과거 시각을 거부할 때 쓰는 메시지(`invalid-argument`, `details` 없음). */
export const SERVER_START_NOT_FUTURE_MESSAGE = "미래의 출발 시각을 선택해주세요.";

/** 입력한 날짜·시각을 한국 시각(+09:00)으로 해석한 epoch ms. 형식이 틀리면 NaN. */
export function meetingStartMs(date: string, time: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return Number.NaN;
  return Date.parse(`${date}T${time}:00+09:00`);
}

/** 집결 시각이 현재 시각 이하이면 true (미래만 허용). */
export function isMeetingStartNotFuture(
  date: string,
  time: string,
  now: number = Date.now(),
): boolean {
  const start = meetingStartMs(date, time);
  return Number.isFinite(start) && start <= now;
}

/**
 * 날짜에 요일을 붙인 표시(예: `2026-11-28 (토) 08:00`) — 날짜 숫자만으로는 요일 착오를 확인할 수 없다(#1779).
 * 형식이 틀리면 입력값을 그대로 돌려준다.
 */
export function meetingDateTimeLabel(date: string, time: string, locale = "ko"): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return `${date} ${time}`.trim();
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return `${date} ${time}`.trim();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(day);
  return `${date} (${weekday}) ${time}`.trim();
}

const DAY_MS = 86_400_000;
/** 모임 일시는 한국 시각이므로 「오늘」도 한국 날짜로 센다. */
export function meetingToday(now: number = Date.now()): string {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
}

export function addMeetingDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 그 날이 든 주의 일요일. */
export function meetingWeekStart(date: string): string {
  return addMeetingDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
}

export function meetingWeeks(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addMeetingDays(start, index));
}

/** 달력 묶음의 제목. 달이 걸치면 두 달을 함께 적는다. */
export function meetingWeeksLabel(start: string, count: number, locale = "ko"): string {
  const format = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" });
  const first = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${addMeetingDays(start, count - 1)}T00:00:00Z`);
  return first.getUTCMonth() === last.getUTCMonth() ? format.format(first) : `${format.format(first)} – ${format.format(last)}`;
}

/** 「12월 19일 (토)」처럼 요일까지 읽는 날짜. */
export function meetingDayLabel(date: string, locale = "ko"): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return date;
  const year = date.slice(0, 4) === meetingToday().slice(0, 4) ? {} : { year: "numeric" as const };
  return new Intl.DateTimeFormat(locale, { ...year, month: "long", day: "numeric", weekday: "short", timeZone: "UTC" }).format(day);
}

/** 오전·오후는 번역 문구를 받는다 — 런타임에 따라 Intl 이 한국어에서도 「PM」을 내놓는다. */
export function meetingTimeLabel(time: string, am: string, pm: string, locale = "ko"): string {
  const matched = /^(\d{2}):(\d{2})$/.exec(time);
  if (!matched) return time;
  const hour = Number(matched[1]);
  const clock = `${hour % 12 || 12}:${matched[2]}`;
  const period = hour < 12 ? am : pm;
  return /^(en|es|pt)/.test(locale) ? `${clock} ${period}` : `${period} ${clock}`;
}

/** 5분 단위 분 목록. 이미 저장된 다른 분은 사라지지 않게 함께 싣는다. */
export function minuteChoices(current: number): number[] {
  const list = Array.from({ length: 12 }, (_, index) => index * 5);
  return list.includes(current) ? list : [...list, current].sort((a, b) => a - b);
}

/**
 * 집결 시각을 옮긴 만큼 합류 시각도 옮긴다. 간격을 잃지 않도록, 같은 날을 벗어나거나
 * 원래 집결보다 이른(이미 확인이 필요한) 합류 시각은 그대로 둔다.
 */
export function shiftMeetingTime(time: string, from: string, to: string): string {
  if (![time, from, to].every((value) => /^\d{2}:\d{2}$/.test(value)) || time < from) return time;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const shifted = minutes(time) + minutes(to) - minutes(from);
  if (shifted > 1439) return time;
  return `${String(Math.floor(shifted / 60)).padStart(2, "0")}:${String(shifted % 60).padStart(2, "0")}`;
}
