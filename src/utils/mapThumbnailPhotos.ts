import { GENERATED_DEFAULT_SCHEME } from "../theme/generated";
import { MAP_THUMBNAIL_PREVIEW_HEIGHT, MAP_THUMBNAIL_PREVIEW_WIDTH, projectThumbnailMarker, thumbnailProjectionFromUrl } from "./mapThumbnailProjection";
import type { RoutePosition } from "./routeGeometry";

export function drawMapThumbnailPhotos(
  output: HTMLCanvasElement, projection: string, positions: readonly RoutePosition[],
): void {
  if (!positions.length) return;
  const frame = thumbnailProjectionFromUrl(`#orider-map-v1=${projection}`);
  const context = output.getContext("2d");
  if (!frame || !context) return;
  const radius = Math.min(output.width, output.height * 2) / 46;
  const background = GENERATED_DEFAULT_SCHEME.light.colors.accent;
  const occupied: [number, number][] = [];
  context.lineWidth = radius / 7;
  context.strokeStyle = "white";
  for (const position of positions) {
    const point = projectThumbnailMarker(frame, position);
    if (!point) continue;
    const x = Math.max(radius, Math.min(output.width - radius, point[0] * output.width / MAP_THUMBNAIL_PREVIEW_WIDTH));
    const y = Math.max(radius, Math.min(output.height - radius, point[1] * output.height / MAP_THUMBNAIL_PREVIEW_HEIGHT));
    if (occupied.some(([px, py]) => Math.hypot(x - px, y - py) < radius * 2)) continue;
    occupied.push([x, y]);
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = background;
    context.fill();
    context.stroke();
    context.fillStyle = "white";
    context.fillRect(x - radius * .45, y - radius * .3, radius * .9, radius * .65);
    context.fillRect(x - radius * .2, y - radius * .48, radius * .4, radius * .18);
    context.beginPath();
    context.arc(x, y, radius * .21, 0, Math.PI * 2);
    context.fillStyle = background;
    context.fill();
  }
}
