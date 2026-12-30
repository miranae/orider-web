/** 배경을 풀고 구간 면을 만드는 작업자. 화면이 멈추지 않게 여기서 한다. */
import { buildLevel, decodeBackdrop, type BackdropWorld, type Geometry, type LevelData } from "./world";
import type { Motion } from "./motion";
import type { Road } from "./road";
import type { BackdropSky } from "./sky";

export type LevelRequest = { type: "open"; bytes: ArrayBuffer } | { type: "level"; level: number };
export type LevelReply =
  | { type: "open"; road: Road & { segmentM: number }; sky: BackdropSky | null; motions: Pick<Motion, "skin" | "parts" | "tracks">[] }
  | { type: "level"; level: number; data: LevelData }
  | { type: "error"; message: string };

const scope = self as unknown as Worker;
let world: BackdropWorld | undefined;

const buffers = (geometry: Geometry) =>
  [geometry.positions, geometry.normals, geometry.colors, geometry.indices, geometry.fade, ...(geometry.uvs ? [geometry.uvs] : [])]
    .map((array) => array.buffer as ArrayBuffer);

scope.onmessage = async ({ data: request }: MessageEvent<LevelRequest>) => {
  try {
    if (request.type === "open") {
      world = await decodeBackdrop(request.bytes);
      const { roadLengthM, segmentM, loop, road, sky, motions } = world;
      scope.postMessage({
        type: "open", road: { roadLengthM, segmentM, loop, road }, sky, motions: motions.map(({ skin, parts, tracks }) => ({ skin, parts, tracks })),
      } satisfies LevelReply);
    } else if (world) {
      const data = buildLevel(world, request.level);
      scope.postMessage({ type: "level", level: request.level, data } satisfies LevelReply, [
        ...buffers(data.still), ...data.moving.flatMap((item) => buffers(item.geometry)), data.heights.up.buffer as ArrayBuffer, data.heights.ceiling.buffer as ArrayBuffer,
      ]);
    }
  } catch (cause) {
    scope.postMessage({ type: "error", message: cause instanceof Error ? cause.message : "배경을 만들지 못했습니다." } satisfies LevelReply);
  }
};
