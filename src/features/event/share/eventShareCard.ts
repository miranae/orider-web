import {
  drawBrand, drawCover, ellipsize, loadRecapShareFonts, RECAP_SHARE_FONT, RECAP_SHARE_HEIGHT, RECAP_SHARE_WIDTH,
  type RecapShareRatio,
} from "../../../components/recap/recapShareCanvas";
import { loadShareCardImage } from "../../activity/share/activityShareCard";

/**
 * 이벤트 참가·완주 공유 카드(#2166). 크루 카드(#2279)·연간 기록 카드(#2161)와 같은 시각 언어 —
 * 브랜드 마크, 청록 강조, 사진 또는 짙은 바탕 위의 흰 글자, Pretendard, 칸 폭에 맞춘 글자 줄이기·말줄임.
 */
const MARGIN = 68;
const INK = "#FFFFFF";
const SOFT = "#C6D6D5";
const ACCENT = "#4FD5D1";
const ON_ACCENT = "#062326";

export type EventShareCardKind = "registered" | "finished";
export type EventShareBackground = CanvasImageSource & { width: number; height: number };

export interface EventShareCard {
  kind: EventShareCardKind;
  /** 배지 글자 — 「참가 확정」·「완주」 */
  badge: string;
  eventName: string;
  riderName: string;
  date: string;
  /** 완주 기록(완주 카드만) */
  result?: string;
  /** 순위 문구(완주 카드만) */
  rank?: string;
  /** 거리·상승고도·평균 속도 등 — 값이 있는 것만 넘긴다(최대 3칸). */
  metrics: readonly { label: string; value: string }[];
  /** 코스 경로 [위도, 경도] — 없으면 가운데에 브랜드 심볼을 옅게 그린다. */
  route?: readonly (readonly [number, number])[];
}

/**
 * 긴 이벤트 이름을 두 줄까지 나눈다. 글자를 먼저 줄이고(최소 60%), 그래도 넘치면 둘째 줄을 말줄임한다.
 * 띄어쓰기가 없는 긴 글자(일본어·중국어 등)는 글자 단위로 나눈다.
 */
export function wrapTitle(
  ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number, maxLines = 2,
): { size: number; lines: string[] } {
  const minSize = Math.round(size * 0.6);
  const split = (fontSize: number) => {
    ctx.font = `${weight} ${fontSize}px ${RECAP_SHARE_FONT}`;
    const words = text.trim().split(/(\s+)/).filter(Boolean);
    const lines: string[] = [];
    let line = "";
    const push = () => { if (line.trim()) lines.push(line.trim()); line = ""; };
    for (const word of words) {
      if (ctx.measureText(line + word).width <= maxWidth) { line += word; continue; }
      if (/^\s+$/.test(word)) { push(); continue; }
      push();
      if (ctx.measureText(word).width <= maxWidth) { line = word; continue; }
      for (const char of Array.from(word)) {
        if (ctx.measureText(line + char).width > maxWidth) push();
        line += char;
      }
    }
    push();
    return lines;
  };
  for (let fontSize = size; fontSize >= minSize; fontSize -= 2) {
    const lines = split(fontSize);
    if (lines.length <= maxLines) return { size: fontSize, lines };
  }
  const lines = split(minSize);
  const kept = lines.slice(0, maxLines);
  ctx.font = `${weight} ${minSize}px ${RECAP_SHARE_FONT}`;
  kept[maxLines - 1] = ellipsize(ctx, `${kept[maxLines - 1]}${lines.length > maxLines ? "…" : ""}`, maxWidth);
  return { size: minSize, lines: kept };
}

function drawRoute(
  ctx: CanvasRenderingContext2D, route: EventShareCard["route"], top: number, height: number, symbol: HTMLImageElement | null,
) {
  if (height <= 40) return;
  const points = route?.filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon)) ?? [];
  if (points.length < 2) {
    if (!symbol) return;
    const width = Math.min(RECAP_SHARE_WIDTH - 2 * MARGIN, height) * 0.7;
    const imageHeight = width * symbol.naturalHeight / symbol.naturalWidth;
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.drawImage(symbol, (RECAP_SHARE_WIDTH - width) / 2, top + (height - imageHeight) / 2, width, imageHeight);
    ctx.restore();
    return;
  }
  const lats = points.map(([lat]) => lat);
  const lons = points.map(([, lon]) => lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const longitudeScale = Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
  const width = RECAP_SHARE_WIDTH - 2 * MARGIN;
  const scale = Math.min(width / Math.max((maxLon - minLon) * longitudeScale, 0.00001),
    height / Math.max(maxLat - minLat, 0.00001));
  const at = ([lat, lon]: readonly [number, number]) => [
    RECAP_SHARE_WIDTH / 2 + (lon - (minLon + maxLon) / 2) * longitudeScale * scale,
    top + height / 2 - (lat - (minLat + maxLat) / 2) * scale,
  ] as const;
  ctx.lineWidth = 7;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(112,242,230,0.85)";
  ctx.beginPath();
  points.forEach((point, index) => {
    const [x, y] = at(point);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // 출발(흰 점)·도착(청록 점)
  for (const [point, color] of [[points[0]!, INK], [points[points.length - 1]!, ACCENT]] as const) {
    const [x, y] = at(point);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.fill();
  }
}

export async function drawEventShareCard(
  card: EventShareCard, ratio: RecapShareRatio, photo: EventShareBackground | null, signal?: AbortSignal,
): Promise<HTMLCanvasElement> {
  const metrics = card.metrics.slice(0, 3);
  const [brand, symbol] = await Promise.all([
    loadShareCardImage("/brand/2026-12-13/lockup-en-reverse.svg", signal),
    loadShareCardImage("/brand/2026-12-13/symbol-white.svg", signal),
    loadRecapShareFonts([
      card.badge, card.eventName, card.riderName, card.date, card.result ?? "", card.rank ?? "",
      ...metrics.flatMap(metric => [metric.label, metric.value]), "0123456789:·,.",
    ].join(" ")),
  ]);
  signal?.throwIfAborted();
  const canvas = document.createElement("canvas");
  const width = canvas.width = RECAP_SHARE_WIDTH;
  const height = canvas.height = RECAP_SHARE_HEIGHT[ratio];
  const story = ratio === "story";
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  // 세로 그라데이션 — 행마다 같은 색이라 PNG 가 잘 압축된다(크루 카드와 같음).
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, "#0B181C");
  gradient.addColorStop(0.55, "#123436");
  gradient.addColorStop(1, "#0A161B");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  if (photo) {
    // 사진은 카드 전체에 깔고, 글자가 놓이는 위(제목·기록)·아래(지표)는 짙게, 가운데(경로)는 옅게 덮는다.
    drawCover(ctx, photo, width, height);
    const shade = ctx.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, "rgba(5,18,22,0.82)");
    shade.addColorStop(0.45, "rgba(5,18,22,0.55)");
    shade.addColorStop(0.7, "rgba(5,18,22,0.62)");
    shade.addColorStop(1, "rgba(5,18,22,0.92)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
  }

  const available = width - MARGIN * 2;
  const text = (value: string, x: number, y: number, size: number, color = INK, weight = 700, maxWidth = available) => {
    ctx.font = `${weight} ${size}px ${RECAP_SHARE_FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(ellipsize(ctx, value, maxWidth), x, y);
  };

  let y = story ? 230 : 110;
  // 배지 — 완주는 청록 바탕, 참가는 옅은 청록 바탕.
  ctx.font = `800 30px ${RECAP_SHARE_FONT}`;
  const badge = ellipsize(ctx, card.badge, available - 44);
  const badgeWidth = ctx.measureText(badge).width + 44;
  const finished = card.kind === "finished";
  ctx.fillStyle = finished ? ACCENT : "rgba(79,213,209,0.18)";
  ctx.beginPath();
  ctx.roundRect(MARGIN, y - 40, badgeWidth, 56, 28);
  ctx.fill();
  text(badge, MARGIN + 22, y, 30, finished ? ON_ACCENT : ACCENT, 800);

  const title = wrapTitle(ctx, card.eventName, 800, story ? 76 : 64, available);
  y += story ? 40 : 30;
  for (const line of title.lines) {
    y += Math.round(title.size * 1.18);
    text(line, MARGIN, y, title.size, INK, 800);
  }
  y += story ? 58 : 50;
  text(`${card.riderName} · ${card.date}`, MARGIN, y, 30, SOFT, 500);
  if (card.result) {
    y += story ? 150 : 112;
    text(card.result, MARGIN, y, story ? 120 : 92, ACCENT, 800);
    if (card.rank) {
      y += story ? 62 : 50;
      text(card.rank, MARGIN, y, 34, INK, 700);
    }
  }

  const footer = height - (story ? 180 : 74);
  const metricY = footer - (story ? 120 : 100);
  const routeTop = y + (story ? 70 : 40);
  drawRoute(ctx, card.route, routeTop, (metrics.length ? metricY - 80 : footer - 80) - routeTop, symbol);

  const column = available / Math.max(metrics.length, 1);
  metrics.forEach((metric, index) => {
    text(metric.value, MARGIN + index * column, metricY, story ? 46 : 40, INK, 800, column - 16);
    text(metric.label, MARGIN + index * column, metricY + 38, 24, SOFT, 500, column - 16);
  });
  ctx.fillStyle = "rgba(255,255,255,0.23)";
  ctx.fillRect(MARGIN, footer - 45, available, 2);
  drawBrand(ctx, brand, MARGIN, footer - 30, 40);
  return canvas;
}

export async function shareEventImage(file: File, title: string, options?: { text?: string; downloadOnly?: boolean }): Promise<"shared" | "downloaded"> {
  if (!options?.downloadOnly && navigator.share && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title, ...(options?.text ? { text: options.text } : {}) });
    return "shared";
  }
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  URL.revokeObjectURL(url);
  return "downloaded";
}
