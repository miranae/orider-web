import { describe, expect, it } from "vitest";
import { captureThumbnailProjection, projectThumbnailMarker, thumbnailProjectionFromUrl } from "./mapThumbnailProjection";

describe("thumbnail image projection", () => {
  it("calibrates the saved crop, accounting for the canvas pixel ratio", () => {
    const map = {
      getProjection: () => ({ name: "mercator" }),
      getBearing: () => 0,
      getPitch: () => 0,
      unproject: ([x, y]: [number, number]) => ({
        lng: x - 50,
        lat: Math.atan(Math.sinh(Math.PI * (1 - y / 50))) * 180 / Math.PI,
      }),
    };
    const canvas = { width: 200, height: 200, clientWidth: 100, clientHeight: 100 } as HTMLCanvasElement;
    const projection = captureThumbnailProjection(map, canvas, { sourceX: 20, sourceY: 20, sourceWidth: 160, sourceHeight: 160 });
    const frame = thumbnailProjectionFromUrl(`https://example.test/image.webp#orider-map-v1=${projection}`);
    expect(frame).not.toBeNull();
    const position = projectThumbnailMarker(frame!, [0, 0]);
    expect(position?.[0]).toBeCloseTo(160);
    expect(position?.[1]).toBeCloseTo(57.125);
    expect(projectThumbnailMarker(frame!, [0, 100])).toBeNull();
  });

  it("uses the image's world copy across the date line", () => {
    const frame = thumbnailProjectionFromUrl("https://example.test/image.webp#orider-map-v1=0.99,0.49,0.02,0.02");
    expect(projectThumbnailMarker(frame!, [0, -180])?.[0]).toBeCloseTo(160);
  });

  it.each(["", "#other=0.49,0.49,0.02,0.02", "#orider-map-v1=0.49,0.49,0,0.02", "#orider-map-v1=0.49,0.49,0.02,NaN"])(
    "ignores a missing or malformed image calibration %s", fragment => {
      expect(thumbnailProjectionFromUrl(`https://example.test/image.webp${fragment}`)).toBeNull();
    },
  );
});
