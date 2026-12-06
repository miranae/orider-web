import {
  ellipsize, loadRecapShareFonts, RECAP_SHARE_FONT, RECAP_SHARE_HEIGHT, RECAP_SHARE_WIDTH, type RecapShareRatio,
} from "../../../components/recap/recapShareCanvas";
import type { ClubMeetingRecap } from "../../../services/clubMeetings";
import { decodePolyline } from "../../../utils/polyline";
import { loadShareCardImage } from "../../activity/share/activityShareCard";

const MARGIN = 68;
const INK = "#FFFFFF";
const SOFT = "#C6D6D5";
const ACCENT = "#4FD5D1";

interface Labels {
  date: string;
  together: string;
  basis: string;
  distance?: string;
  elevation?: string;
}

function drawRoundImage(
  ctx: CanvasRenderingContext2D, image: HTMLImageElement | null, name: string, x: number, y: number, size: number,
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  if (image) {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, x, y, size, size);
  } else {
    ctx.fillStyle = "#215254";
    ctx.fillRect(x, y, size, size);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = INK;
    ctx.font = `700 ${size * 0.38}px ${RECAP_SHARE_FONT}`;
    ctx.fillText(Array.from(name.trim())[0] ?? "?", x + size / 2, y + size / 2);
  }
  ctx.restore();
}

function drawRoutes(ctx: CanvasRenderingContext2D, riders: ClubMeetingRecap["publicRiders"], top: number, height: number) {
  const routes = riders.flatMap(({ encodedPolyline }) => {
    const points = encodedPolyline ? decodePolyline(encodedPolyline, 200) : [];
    return points.length >= 2 ? [points] : [];
  });
  if (!routes.length) return;
  const points = routes.flat();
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
  ctx.lineWidth = 6;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(112,242,230,0.70)";
  for (const route of routes) {
    ctx.beginPath();
    route.forEach(([lat, lon], index) => {
      const x = RECAP_SHARE_WIDTH / 2 + (lon - (minLon + maxLon) / 2) * longitudeScale * scale;
      const y = top + height / 2 - (lat - (minLat + maxLat) / 2) * scale;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

export function meetingRecapRiderStrip(recap: ClubMeetingRecap) {
  const rows = [...recap.publicRiders, ...recap.nameOnlyRiders];
  return { visible: rows.slice(0, 6), extra: Math.max(0, rows.length - 6) };
}

export async function drawMeetingRecapCard(
  recap: ClubMeetingRecap, labels: Labels, ratio: RecapShareRatio, photo: ImageBitmap | null, signal?: AbortSignal,
): Promise<HTMLCanvasElement> {
  const { visible, extra } = meetingRecapRiderStrip(recap);
  const loadImage = (url: string | null) => url ? loadShareCardImage(url, signal) : Promise.resolve(null);
  const [logo, avatars] = await Promise.all([
    loadImage(recap.club.logo),
    Promise.all(visible.map(rider => loadImage(rider.avatar))),
    loadRecapShareFonts([
      recap.club.name, recap.meeting.title, ...visible.map(rider => rider.name), ...Object.values(labels), "O-Rider +0123456789",
    ].join(" ")),
  ]);
  signal?.throwIfAborted();
  const canvas = document.createElement("canvas");
  const width = canvas.width = RECAP_SHARE_WIDTH;
  const height = canvas.height = RECAP_SHARE_HEIGHT[ratio];
  const story = ratio === "story";
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#0B181C");
  gradient.addColorStop(0.55, "#123436");
  gradient.addColorStop(1, "#0A161B");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  if (photo) {
    const scale = Math.max(width / photo.width, height / photo.height);
    const w = photo.width * scale;
    const h = photo.height * scale;
    ctx.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    ctx.fillStyle = "rgba(5,18,22,0.71)";
    ctx.fillRect(0, 0, width, height);
  }

  const available = width - MARGIN * 2;
  const text = (value: string, x: number, y: number, size: number, color = INK, weight = 700, maxWidth = available) => {
    ctx.font = `${weight} ${size}px ${RECAP_SHARE_FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(ellipsize(ctx, value, maxWidth), x, y);
  };
  const header = story ? 200 : 100;
  drawRoundImage(ctx, logo, recap.club.name, MARGIN, header - 36, 68);
  text(recap.club.name, MARGIN + 88, header + 10, 35, SOFT, 700, available - 88);
  text(recap.meeting.title, MARGIN, header + 110, story ? 74 : 62, INK, 800);
  text(labels.date, MARGIN, header + 164, 30, SOFT, 500);
  text(labels.together, MARGIN, header + (story ? 298 : 243), story ? 77 : 59, ACCENT, 800);

  const metrics = [labels.distance, labels.elevation].filter((value): value is string => Boolean(value));
  if (recap.headline?.basis === "public" && metrics.length) {
    const metricY = header + (story ? 394 : 317);
    metrics.forEach((metric, index) => text(metric, MARGIN + index * available / 2, metricY, 38, INK, 700, available / 2 - 20));
    text(labels.basis, MARGIN, metricY + 41, 27, SOFT, 500);
  }

  const footer = height - (story ? 180 : 74);
  const stripY = footer - (story ? 253 : 193);
  const routeTop = header + (story ? 520 : 397);
  drawRoutes(ctx, recap.publicRiders, routeTop, stripY - routeTop - 32);

  const avatarSize = story ? 98 : 80;
  const slot = available / 7;
  ctx.textAlign = "center";
  visible.forEach((rider, index) => {
    const center = MARGIN + slot * (index + 0.5);
    drawRoundImage(ctx, avatars[index] ?? null, rider.name, center - avatarSize / 2, stripY, avatarSize);
    text(rider.name, center, stripY + avatarSize + 40, 26, INK, 700, slot - 12);
  });
  if (extra) text(`+${extra}`, MARGIN + slot * 6.5, stripY + avatarSize / 2 + 12, 39, ACCENT, 800, slot);
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(255,255,255,0.23)";
  ctx.fillRect(MARGIN, footer - 45, available, 2);
  text("O-Rider", MARGIN, footer, 32, SOFT);
  return canvas;
}
