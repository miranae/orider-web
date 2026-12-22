import type { BoardPost } from "@shared/types";

/**
 * 수집·요약한 외부 글. `sourceSite` 는 크롤러(admin SDK)만 쓴다 — Firestore rules 가
 * 사용자 쓰기에서 거부한다.
 */
export function isExternalSummary(post: Pick<BoardPost, "sourceSite">): boolean {
  return Boolean(post.sourceSite);
}

/** 작성자 칸에 보일 이름. 외부 글의 nickname 은 오라이더 사용자가 아니므로 출처를 보인다. */
export function postAuthorName(post: Pick<BoardPost, "sourceSite" | "nickname">): string {
  return post.sourceSite || post.nickname;
}

function format(epochMs: number, locale: string, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(epochMs);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, options).format(date) : "";
}

const DATE: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric" };

/** 분까지의 작성 시각. */
export function formatBoardDateTime(epochMs: number, locale: string): string {
  return format(epochMs, locale, { ...DATE, hour: "numeric", minute: "2-digit" });
}

/**
 * 글의 날짜. 외부 글은 원글 시각을 알 수 없다 — 크롤러(upload.js)는 원글 날짜를 KST 자정으로,
 * 날짜가 없으면 수집 시각으로 저장한다. 그래서 KST 기준 날짜만 보인다.
 */
export function formatPostDate(post: Pick<BoardPost, "sourceSite" | "createdAt">, locale: string): string {
  return format(post.createdAt, locale, isExternalSummary(post) ? { ...DATE, timeZone: "Asia/Seoul" } : DATE);
}

/** 상세의 글 시각 — 사용자 글은 분까지, 외부 글은 날짜만. */
export function formatPostDateTime(post: Pick<BoardPost, "sourceSite" | "createdAt">, locale: string): string {
  return isExternalSummary(post) ? formatPostDate(post, locale) : formatBoardDateTime(post.createdAt, locale);
}
