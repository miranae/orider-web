import type { YearRecap } from "../../utils/yearRecap";

/**
 * 연간 기록 공유 카드를 <canvas> 로 직접 그린다 (#2161, 시안 B: 사진 위 + 단색 패널).
 *
 * 위쪽은 배경 사진(가운데 기준 자르기), 아래쪽은 짙은 단색 패널에 합계 2×2·월별 막대를 그린다.
 * 스토리(1080×1920)는 최고 기록 목록을 더 담는다. 카드는 항상 사진 위 기준의 어두운 배색이라
 * 라이트·다크 테마 토큰을 읽지 않는다 — 공유 이미지는 보는 사람의 테마와 무관하다.
 *
 * 모든 글자는 칸 폭을 재서 넘치면 줄이거나(숫자) 말줄임으로 자른다(닉네임·라벨). 사진이 없거나
 * 못 불러오면 패널 색 단색으로 그려 공유는 계속된다.
 */

/** 공유 카드 비율 */
export type RecapShareRatio = "square" | "story";

/** 카드에 표시할 문구 (i18n 로 번역된 문자열을 소비처에서 주입) */
export interface RecapShareLabels {
  /** 상단 타이틀 (예: "2026 연말결산") */
  title: string;
  /** 종목 표시 (예: "사이클"). 통합(모든 종목)이면 null — 칩을 그리지 않는다. */
  sport: string | null;
  /** 닉네임 */
  nickname: string;
  distance: string;
  time: string;
  elevation: string;
  activities: string;
  /** 시간 단위 (시간) */
  hourUnit: string;
  /** 활동 수 단위 (회) — 빈 문자열이면 단위 없이 */
  countUnit: string;
  /** 일 단위 (일) */
  dayUnit: string;
  longestDistance: string;
  longestDuration: string;
  biggestClimb: string;
  /** 최장 연속 (최근 90일 기준) */
  longestStreak: string;
  /** 푸터 브랜드 문구 */
  footer: string;
  /** 숫자 표기 로캘 (기본 ko-KR) */
  locale?: string;
}

export const RECAP_SHARE_WIDTH = 1080;
export const RECAP_SHARE_HEIGHT: Record<RecapShareRatio, number> = { square: 1080, story: 1920 };

// 카드 고유 배색 — 사진 위 가독성 기준이라 테마 토큰과 분리한다. 청록은 브랜드 accent(#2161).
const TEAL = "#4FD5D1";
const TEAL_DEEP = "#008986";
const PANEL = "#0B1315";
const INK = "#FFFFFF";
const INK_SOFT = "rgba(255,255,255,0.8)";
const INK_MUTED = "rgba(255,255,255,0.62)";
const BAR_IDLE = "rgba(255,255,255,0.42)";
const RULE = "rgba(255,255,255,0.12)";

/** 캔버스 글꼴 — 번들한 Pretendard 를 먼저, 없으면 시스템 글꼴 */
export const RECAP_SHARE_FONT = '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", system-ui, sans-serif';

function font(weight: number, size: number): string {
  return `${weight} ${size}px ${RECAP_SHARE_FONT}`;
}

/**
 * 카드에 쓸 글자의 글꼴을 미리 불러온다. Pretendard 는 unicode-range 로 쪼개 내려받는
 * dynamic subset 이라, 화면에 없던 글자는 캔버스에 그리는 순간 시스템 글꼴로 대체된다.
 */
export async function loadRecapShareFonts(text: string): Promise<void> {
  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  if (!fonts?.load) return;
  await Promise.all([500, 700, 800].map((weight) => fonts.load(font(weight, 40), text))).catch(() => undefined);
}

/** 사진을 W×H 칸에 가운데 기준으로 덮어 그린다 */
export function drawCover(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, W: number, H: number) {
  if (!img.width || !img.height) return;
  const s = Math.max(W / img.width, H / img.height);
  const w = img.width * s;
  const h = img.height * s;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

/** maxW 를 넘으면 끝을 잘라 말줄임표를 붙인다 */
export function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && ctx.measureText(`${chars.join("")}…`).width > maxW) chars.pop();
  return `${chars.join("")}…`;
}

/** 글꼴 크기를 줄여 maxW 에 맞춘다(최소 절반). 반환값은 실제 쓴 크기. */
export function fitSize(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxW: number): number {
  let s = size;
  const min = Math.round(size * 0.5);
  ctx.font = font(weight, s);
  while (s > min && ctx.measureText(text).width > maxW) {
    s -= 2;
    ctx.font = font(weight, s);
  }
  return s;
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, maxW: number) {
  ctx.font = font(500, size);
  ctx.fillStyle = color;
  ctx.fillText(ellipsize(ctx, text, maxW), x, y);
}

/**
 * 값과 단위를 한 덩어리로 maxW 안에 그린다. 넘치면 둘을 같은 비율로 줄인다
 * (예: "148,920 m" 가 옆 칸을 침범하지 않도록).
 */
function drawValueUnit(ctx: CanvasRenderingContext2D, value: string, unit: string, x: number, y: number, size: number, maxW: number) {
  const unitRatio = 0.36;
  let s = size;
  const measure = () => {
    ctx.font = font(800, s);
    const vw = ctx.measureText(value).width;
    ctx.font = font(700, Math.round(s * unitRatio));
    const uw = unit ? ctx.measureText(unit).width + s * 0.1 : 0;
    return { vw, uw };
  };
  let m = measure();
  while (s > size * 0.45 && m.vw + m.uw > maxW) {
    s -= 2;
    m = measure();
  }
  ctx.font = font(800, s);
  ctx.fillStyle = INK;
  ctx.fillText(value, x, y);
  if (unit) {
    ctx.font = font(700, Math.round(s * unitRatio));
    ctx.fillStyle = TEAL;
    ctx.fillText(unit, x + m.vw + s * 0.1, y);
  }
}

/** 브랜드 마크 안의 꺾은선 (100×100 칸 기준, public/favicon.svg 와 같은 좌표) */
export const BRAND_MARK_POINTS = [[16, 72], [37, 39], [52, 56], [69, 32], [79.9, 61]] as const;

/** 브랜드 마크(둥근 청록 사각 + 흰 선, public/favicon.svg 와 같은 모양) + 워드마크 */
export function drawBrand(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  const g = ctx.createLinearGradient(x, y, x + size, y + size);
  g.addColorStop(0, TEAL);
  g.addColorStop(1, TEAL_DEEP);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, size * 0.22);
  ctx.fill();
  const k = size / 100;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 13 * k;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  BRAND_MARK_POINTS.forEach(([px, py], i) => {
    if (i === 0) ctx.moveTo(x + px * k, y + py * k);
    else ctx.lineTo(x + px * k, y + py * k);
  });
  ctx.stroke();
  ctx.font = font(800, Math.round(size * 0.56));
  ctx.fillStyle = INK;
  ctx.textBaseline = "middle";
  ctx.fillText("O-Rider", x + size * 1.25, y + size / 2 + 2);
  ctx.restore();
}

/** 오른쪽 정렬 종목 칩 */
function drawChip(ctx: CanvasRenderingContext2D, text: string, xRight: number, yTop: number, size: number, maxW: number) {
  ctx.save();
  ctx.font = font(700, size);
  const label = ellipsize(ctx, text, maxW - size * 1.2);
  const w = ctx.measureText(label).width + size * 1.2;
  const h = size * 1.8;
  ctx.fillStyle = "rgba(79,213,209,0.18)";
  ctx.strokeStyle = "rgba(79,213,209,0.7)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(xRight - w, yTop, w, h, h / 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.textBaseline = "middle";
  ctx.fillText(label, xRight - w + size * 0.6, yTop + h / 2 + 1);
  ctx.restore();
}

/** 월별 거리 막대 — 가장 많이 탄 달은 청록 */
function drawMonthlyBars(ctx: CanvasRenderingContext2D, monthly: number[], x: number, y: number, w: number, h: number, labelSize: number | null) {
  const max = Math.max(0, ...monthly);
  const gap = w * 0.018;
  const bw = (w - gap * 11) / 12;
  const best = max > 0 ? monthly.indexOf(max) : -1;
  monthly.forEach((v, i) => {
    const bh = v > 0 && max > 0 ? Math.max(6, (v / max) * h) : 4;
    const bx = x + i * (bw + gap);
    ctx.fillStyle = i === best ? TEAL : BAR_IDLE;
    ctx.beginPath();
    ctx.roundRect(bx, y + h - bh, bw, bh, Math.min(8, bw / 3));
    ctx.fill();
    if (labelSize) {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = font(500, labelSize);
      ctx.fillStyle = INK_MUTED;
      ctx.fillText(String(i + 1), bx + bw / 2, y + h + labelSize * 1.4);
      ctx.restore();
    }
  });
}

function vGradient(ctx: CanvasRenderingContext2D, y0: number, y1: number, c0: string, c1: string, W: number) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, c0);
  g.addColorStop(1, c1);
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, W, y1 - y0);
}

/**
 * 비율별 배치. 정사각은 합계+월별, 스토리는 최고 기록 목록을 더한다.
 * 큰 값(6자리 고도·28자 닉네임)에서도 겹치지 않는 것을 시안 렌더로 확인한 좌표다.
 */
const LAYOUT = {
  square: { pad: 72, photoH: 470, brand: [60, 50], chip: [62, 25], titleS: 64, titleUp: 66, nickGap: 46, nickS: 30, grid0: 104, gridGap: 150, valueS: 80, labelGap: 40, labelS: 26, bars: [870, 90], barLabel: null, footS: 26 },
  story: { pad: 88, photoH: 880, brand: [88, 64], chip: [92, 30], titleS: 88, titleUp: 96, nickGap: 58, nickS: 40, grid0: 150, gridGap: 190, valueS: 100, labelGap: 48, labelS: 32, bars: [1610, 130], barLabel: 22, footS: 34 },
} as const;

/** 연말결산 공유 카드를 캔버스에 그린다. */
export function drawRecapShareCard(
  recap: YearRecap,
  labels: RecapShareLabels,
  ratio: RecapShareRatio = "square",
  background: (CanvasImageSource & { width: number; height: number }) | null = null,
): HTMLCanvasElement {
  const W = RECAP_SHARE_WIDTH;
  const H = RECAP_SHARE_HEIGHT[ratio];
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const L = LAYOUT[ratio];
  const story = ratio === "story";
  const pad = L.pad;
  const cw = W - pad * 2;
  const locale = labels.locale ?? "ko-KR";
  const int = (v: number) => Math.round(v).toLocaleString(locale);
  const dec1 = (v: number) => v.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  // 배경: 패널 단색 → 위쪽 사진 → 위·아래 그라데이션
  ctx.fillStyle = PANEL;
  ctx.fillRect(0, 0, W, H);
  if (background) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, L.photoH);
    ctx.clip();
    drawCover(ctx, background, W, L.photoH);
    ctx.restore();
    vGradient(ctx, 0, story ? 300 : 200, "rgba(0,0,0,0.5)", "rgba(0,0,0,0)", W);
    vGradient(ctx, L.photoH * 0.45, L.photoH + 1, "rgba(11,19,21,0)", PANEL, W);
  } else {
    vGradient(ctx, 0, L.photoH, "rgba(0,137,134,0.35)", PANEL, W);
  }

  // 머리: 브랜드 + 종목 칩
  drawBrand(ctx, pad, L.brand[0], L.brand[1]);
  if (labels.sport) drawChip(ctx, labels.sport, W - pad, L.chip[0], L.chip[1], cw / 2);

  // 제목 + 닉네임 (사진 아래쪽)
  ctx.textBaseline = "alphabetic";
  const titleY = L.photoH - L.titleUp;
  fitSize(ctx, labels.title, 800, L.titleS, cw);
  ctx.fillStyle = INK;
  ctx.fillText(labels.title, pad, titleY);
  drawLabel(ctx, labels.nickname, pad, titleY + L.nickGap, L.nickS, INK_SOFT, cw);

  // 합계 2×2
  const colW = cw / 2;
  const cells: Array<[string, string, string]> = [
    [int(recap.totalDistanceMeters / 1000), "km", labels.distance],
    [int(recap.totalDurationMillis / 3600000), labels.hourUnit, labels.time],
    [int(recap.totalElevationMeters), "m", labels.elevation],
    [int(recap.totalCount), labels.countUnit, labels.activities],
  ];
  const grid0 = L.photoH + L.grid0;
  cells.forEach(([value, unit, label], i) => {
    const x = pad + (i % 2) * colW;
    const y = grid0 + Math.floor(i / 2) * L.gridGap;
    drawValueUnit(ctx, value, unit, x, y, L.valueS, colW - 28);
    drawLabel(ctx, label, x, y + L.labelGap, L.labelS, INK_MUTED, colW - 28);
  });

  // 스토리: 최고 기록 목록 (값이 있는 것만)
  if (story) {
    const rows: Array<[string, string]> = [];
    if (recap.longestDistance) rows.push([labels.longestDistance, `${dec1(recap.longestDistance.value / 1000)} km`]);
    if (recap.longestDuration) rows.push([labels.longestDuration, `${dec1(recap.longestDuration.value / 3600000)} ${labels.hourUnit}`]);
    if (recap.biggestClimb) rows.push([labels.biggestClimb, `${int(recap.biggestClimb.value)} m`]);
    if (recap.consistency90d.longestStreakDays > 0) rows.push([labels.longestStreak, `${int(recap.consistency90d.longestStreakDays)}${labels.dayUnit}`]);
    rows.forEach(([label, value], i) => {
      const y = 1350 + i * 62;
      ctx.font = font(800, 36);
      const vw = Math.min(ctx.measureText(value).width, cw / 2);
      drawLabel(ctx, label, pad, y, 32, "rgba(255,255,255,0.7)", cw - vw - 32);
      ctx.save();
      ctx.font = font(800, 36);
      ctx.fillStyle = INK;
      ctx.textAlign = "right";
      ctx.fillText(ellipsize(ctx, value, cw / 2), W - pad, y);
      ctx.restore();
      if (i < rows.length - 1) {
        ctx.fillStyle = RULE;
        ctx.fillRect(pad, y + 22, cw, 2);
      }
    });
  }

  // 월별 추이
  drawMonthlyBars(ctx, recap.monthly.map((m) => m.distanceMeters), pad, L.bars[0], cw, L.bars[1], L.barLabel);

  // 구분선 + 푸터
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, H - L.footS * 3.1);
  ctx.lineTo(W - pad, H - L.footS * 3.1);
  ctx.stroke();
  drawLabel(ctx, labels.footer, pad, H - L.footS * 1.5, L.footS, "rgba(255,255,255,0.7)", cw);

  return canvas;
}

/** 캔버스를 PNG Blob 으로 변환 */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

/** Reduce an oversized export while preserving the preview and the card aspect ratio. */
export async function fitRecapSharePng(blob: Blob, maxBytes: number): Promise<Blob> {
  if (blob.size < maxBytes) return blob;

  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Unable to resize recap card");

    for (const scale of [0.75, 0.5]) {
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const resized = await canvasToPngBlob(canvas);
      if (resized && resized.size < maxBytes) return resized;
    }
    throw new Error("Recap card exceeds the host share size limit");
  } finally {
    bitmap.close();
  }
}
