const CAFE_ORIGIN = "https://cafe.naver.com";
export const LARA_CAFE_ID = "30162577";

export function laraArticleId(value: string): string | undefined {
  if (!/^\d{1,16}$/.test(value)) return;
  const id = Number(value);
  if (Number.isSafeInteger(id) && id > 0) return String(id);
}

export function laraArticleFromUrl(value: string): string | undefined {
  if (typeof value !== "string" || /[\\\s]/.test(value)) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (url.origin !== CAFE_ORIGIN || url.username || url.password || url.hash) return;
  const match = /^\/clublara\/(\d+)$/.exec(url.pathname)
    ?? new RegExp(`^/f-e/cafes/${LARA_CAFE_ID}/articles/(\\d+)$`).exec(url.pathname);
  return match?.[1] ? laraArticleId(match[1]) : undefined;
}

export function laraArticleUrl(id: string): string {
  return `${CAFE_ORIGIN}/clublara/${id}`;
}
