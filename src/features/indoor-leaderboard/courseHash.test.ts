import { describe, expect, it } from "vitest";
import gpx from "../club-preparation/builtinCourses/bukak_haneulgil.gpx?raw";
import { courseGeometrySha256, indoorCourseHash } from "./courseHash";

const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
  .map(byte => byte.toString(16).padStart(2, "0")).join("");

describe("indoor course hashes", () => {
  it("writes signed IEEE-754 bits and null elevation", async () => {
    await expect(indoorCourseHash([
      { latitude: 1, longitude: -1, elevationM: 0 },
      { latitude: 2, longitude: 0.5, elevationM: null },
    ])).resolves.toBe(await sha("4607182418800017408,-4616189618054758400,0;4611686018427387904,4602678819172646912,null"));
  });

  it("matches the geometry hash the app pins for a bundled course", async () => {
    const points = [...gpx.matchAll(/<trkpt lon="([^"]+)" lat="([^"]+)"><ele>([^<]+)<\/ele>/g)]
      .map(([, longitude, latitude, elevationM]) => ({
        latitude: Number(latitude), longitude: Number(longitude), elevationM: Number(elevationM),
      }));
    expect(points).toHaveLength(820);
    // 앱 `BuiltInVirtualCourses.BUKAK_HANEULGIL` 의 값.
    await expect(courseGeometrySha256(points)).resolves.toBe("98221c05e40924a0d999aa96444e8f14717f00f99e13ca4bc4c0e51996b494c2");
  });
});
