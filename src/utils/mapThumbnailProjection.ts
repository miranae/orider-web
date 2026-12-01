import { isRoutePosition, type RouteSlot } from "./routeGeometry";

const FRAGMENT = "#orider-map-v1=";
export const MAP_THUMBNAIL_PREVIEW_WIDTH = 320;
export const MAP_THUMBNAIL_PREVIEW_HEIGHT = 914 / 8;

type Frame = { west: number; north: number; width: number; height: number; medalsBaked?: boolean };
type CaptureMap = {
  getProjection: () => { name: string };
  getPitch: () => number;
  getBearing: () => number;
  unproject: (pixel: [number, number]) => { lng: number; lat: number };
};
type CanvasCrop = { sourceX: number; sourceY: number; sourceWidth: number; sourceHeight: number };

function decodeFrame(value: string): Frame | null {
  if (value.length > 108 || !/^-?[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?(?:,-?[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?){3}$/.test(value)) return null;
  const [west, north, width, height] = value.split(",").map(Number) as [number, number, number, number];
  if (!(west >= -4 && west <= 4 && north >= -1 && north <= 2
    && width >= 1e-9 && width <= 4 && height >= 1e-9 && height <= 4)) return null;
  return { west, north, width, height };
}

export function thumbnailProjectionFromUrl(url: string | null | undefined): Frame | null {
  const hash = url?.indexOf("#") ?? -1;
  if (hash < 0 || !url?.slice(hash).startsWith(FRAGMENT)) return null;
  const value = url.slice(hash + FRAGMENT.length);
  if (!value.endsWith(";medals")) return decodeFrame(value);
  const frame = decodeFrame(value.slice(0, -7));
  return frame ? { ...frame, medalsBaked: true } : null;
}

function worldY(latitude: number): number {
  const sine = Math.sin(latitude * Math.PI / 180);
  return .5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI);
}

/** Calibrate against the cropped canvas bytes using the same rendered map camera. */
export function captureThumbnailProjection(map: CaptureMap | undefined, canvas: HTMLCanvasElement, crop: CanvasCrop): string | undefined {
  if (map?.getProjection?.().name !== "mercator" || map.getPitch() !== 0 || map.getBearing() !== 0) return undefined;
  const xScale = canvas.clientWidth / canvas.width;
  const yScale = canvas.clientHeight / canvas.height;
  const topLeft = map.unproject([crop.sourceX * xScale, crop.sourceY * yScale]);
  const bottomRight = map.unproject([(crop.sourceX + crop.sourceWidth) * xScale, (crop.sourceY + crop.sourceHeight) * yScale]);
  const north = worldY(topLeft.lat);
  const values = [(topLeft.lng + 180) / 360, north, (bottomRight.lng - topLeft.lng) / 360, worldY(bottomRight.lat) - north];
  const serialized = values.map(value => Number(value.toPrecision(12))).join(",");
  return decodeFrame(serialized) ? serialized : undefined;
}

export function projectThumbnailMarker(frame: Frame, point: RouteSlot): [number, number] | null {
  if (!isRoutePosition(point)) return null;
  const worldX = (point[1] + 180) / 360;
  const center = frame.west + frame.width / 2;
  const x = (worldX + Math.round(center - worldX) - frame.west) / frame.width;
  const y = (worldY(point[0]) - frame.north) / frame.height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1
    ? [x * MAP_THUMBNAIL_PREVIEW_WIDTH, y * MAP_THUMBNAIL_PREVIEW_HEIGHT] : null;
}
