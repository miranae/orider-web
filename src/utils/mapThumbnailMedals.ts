import { segmentMedalMark, segmentMedalTone, visibleSegmentMedals, type SegmentMapPlacement } from "../features/activity/detail/segmentMedals";
import { MAP_THUMBNAIL_PREVIEW_HEIGHT, MAP_THUMBNAIL_PREVIEW_WIDTH, projectThumbnailMarker, thumbnailProjectionFromUrl } from "./mapThumbnailProjection";

export function drawMapThumbnailMedals(
  output: HTMLCanvasElement, projection: string,
  medals: readonly SegmentMapPlacement[],
): boolean {
  if (!medals.length) return false;
  const frame = thumbnailProjectionFromUrl(`#orider-map-v1=${projection}`);
  const context = output.getContext("2d");
  if (!frame || !context) return false;
  const radius = Math.min(output.width, output.height * 2) / 40;
  const candidates = medals.flatMap(medal => {
    const pixel = projectThumbnailMarker(frame, medal.position);
    if (!pixel) return [];
    const x = pixel[0] * output.width / MAP_THUMBNAIL_PREVIEW_WIDTH;
    const y = pixel[1] * output.height / MAP_THUMBNAIL_PREVIEW_HEIGHT;
    const markerX = Math.max(radius + 2, Math.min(output.width - radius - 2, x));
    const markerY = Math.max(radius + 2, Math.min(output.height - radius - 2, y));
    return [{ medal: { ...medal, x: markerX, y: markerY }, x: markerX, y: markerY }];
  });
  const visible = visibleSegmentMedals(candidates, radius * 2.3);
  if (!visible.length) return false;
  const swatch = document.createElement("span");
  swatch.className = "ds-map-medal-preview";
  swatch.hidden = true;
  document.body.append(swatch);
  const colors = new Map<string, { fill: string; text: string }>();
  try {
    context.lineWidth = radius / 8;
    context.strokeStyle = "white";
    context.font = `700 ${radius * 1.3}px system-ui`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    for (const medal of visible) {
      const { x, y } = medal;
      const tone = segmentMedalTone(medal);
      let color = colors.get(tone);
      if (!color) {
        swatch.dataset.tone = tone;
        const style = getComputedStyle(swatch);
        color = { fill: style.getPropertyValue("--medal-background").trim() || "gold",
          text: style.getPropertyValue("--medal-foreground").trim() || "black" };
        colors.set(tone, color);
      }
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fillStyle = color.fill;
      context.fill();
      context.stroke();
      context.fillStyle = color.text;
      context.fillText(segmentMedalMark(medal), x, y);
    }
  } finally {
    swatch.remove();
  }
  return true;
}
