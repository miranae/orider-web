const origin = "https://www.tour08.co.kr";
const base = "/home/goods_view/";
const productPath = base + "index.asp";
const departurePaths = [base + "Day_ifrm_day_cal2.asp", base + "Day_ifrm_schedule.asp"];
const domestic = { strApart: "E", strBpart: "1", strCpart: "1" };

export type Tour08Selection = { url: string; goodsNum: string; selNum?: string };

function sourceNumber(value: string | null): string | undefined {
  if (!value || !/^\d{1,16}$/.test(value)) return;
  const number = Number(value);
  return number > 0 && Number.isSafeInteger(number) ? String(number) : undefined;
}

export function tour08ProductUrl(goodsNum: string): string | undefined {
  if (sourceNumber(goodsNum) !== goodsNum) return;
  const query = new URLSearchParams({ ts: "goods_day", ...domestic, goodsNum });
  return origin + productPath + "?" + query;
}

export function parseTour08Source(input: string): Tour08Selection | undefined {
  const value = input.trim();
  if (value.length > 2048 || /[\\\s#]/.test(value)) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (url.origin !== origin || url.username || url.password) return;
  const product = url.pathname === productPath;
  if (!product && !departurePaths.includes(url.pathname)) return;

  const expected = product ? { ts: "goods_day", ...domestic } : domestic;
  for (const [key, param] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1) return;
    if (key !== "goodsNum" && key !== "selNum" && expected[key as keyof typeof expected] !== param) return;
  }
  if (Object.entries(expected).some(([key, param]) => url.searchParams.get(key) !== param)) return;
  const goodsNum = sourceNumber(url.searchParams.get("goodsNum"));
  const selNum = sourceNumber(url.searchParams.get("selNum"));
  if (!goodsNum || (!selNum && (!product || url.searchParams.has("selNum")))) return;

  const canonical = tour08ProductUrl(goodsNum);
  if (!canonical) return;
  return { goodsNum, url: canonical, ...(selNum ? { selNum } : {}) };
}
