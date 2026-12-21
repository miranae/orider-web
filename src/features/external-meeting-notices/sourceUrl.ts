// Keep in sync with the server contract pinned by orider-web #2412.
export function normalizeExternalNoticeUrl(raw: string): string | null {
  if (raw.length > 1024 || /[\s\p{Cc}\\#]/u.test(raw)) return null;
  const match = /^https:\/\/(cafe\.naver\.com|www\.tour08\.co\.kr)(?::443)?(\/[^?]*)(?:\?(.+))?$/iu.exec(raw);
  if (!match) return null;
  const [, host = "", path = "", query] = match;
  const cafe = host.toLowerCase() === "cafe.naver.com";
  if (cafe ? !/^\/f-e\/cafes\/[0-9]+\/articles\/[0-9]+$/u.test(path)
    : path !== "/home/goods_view/index.asp") return null;

  const params = new URLSearchParams(query);
  // Reject empty segments and bare keys before URLSearchParams can normalize them.
  if (query && !query.split("&").every(pair => /^[^=]+=[^=]*$/u.test(pair))) return null;
  const values = cafe
    ? new Map([["menuid", /^[0-9]+$/u]])
    : new Map([["ts", /^goods_day$/u], ["goodsNum", /^[0-9]+$/u],
      ...["strApart", "strBpart", "strCpart"].map(key => [key, /^[A-Za-z0-9]*$/u] as const)]);
  for (const [key, value] of params) {
    if (!values.get(key)?.test(value) || params.getAll(key).length !== 1) return null;
  }
  if (!cafe && (!params.has("ts") || !params.has("goodsNum"))) return null;
  params.sort();
  return `https://${host.toLowerCase()}${path}${params.size ? `?${params}` : ""}`;
}
