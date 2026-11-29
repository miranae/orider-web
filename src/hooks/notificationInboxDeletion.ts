import type { Notification } from "@shared/types";

/** 삭제 요청을 모으는 시간. 연속 삭제를 한 번의 호출로 묶어 서버 레이트 리밋(10초/30회)에 닿지 않게 한다. */
export const NOTIFICATION_DELETE_DELAY_MS = 300;
/** deleteWebNotifications 한 번에 보낼 수 있는 최대 ID 수(서버 계약 1~20). */
export const NOTIFICATION_DELETE_BATCH = 20;
/** 숨긴 행만 있는 빈 페이지(커서 있음)를 자동으로 이어 읽는 최대 횟수. */
export const NOTIFICATION_EMPTY_PAGE_FOLLOWS = 3;

/** 알림함 정렬 순서: createdAt 내림차순, 같은 시각이면 id 내림차순(서버 커서 순서와 같다). */
export function compareNotifications(a: Pick<Notification, "id" | "createdAt">, b: Pick<Notification, "id" | "createdAt">): number {
  const at = Number(a.createdAt) || 0, bt = Number(b.createdAt) || 0;
  if (at !== bt) return bt - at;
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
}

/** 실패한 삭제의 원본 행을 원래 순서 자리에 되넣는다. 이미 있는 행은 다시 넣지 않는다. */
export function restoreNotifications(items: Notification[], rows: Notification[]): Notification[] {
  const present = new Set(items.map(item => item.id));
  const next = [...items];
  for (const row of [...rows].sort(compareNotifications)) {
    if (present.has(row.id)) continue;
    present.add(row.id);
    const index = next.findIndex(item => compareNotifications(row, item) < 0);
    next.splice(index < 0 ? next.length : index, 0, row);
  }
  return next;
}

/** 다음 페이지를 붙일 때 이미 보이는 행(실패 복원으로 되돌아온 행 등)을 중복으로 넣지 않는다. */
export function appendNotifications(items: Notification[], page: Notification[]): Notification[] {
  const present = new Set(items.map(item => item.id));
  return [...items, ...page.filter(item => !present.has(item.id))];
}

export function chunkIds(ids: string[], size = NOTIFICATION_DELETE_BATCH): string[][] {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += size) chunks.push(ids.slice(start, start + size));
  return chunks;
}
