/**
 * 되풀이되는 물체. 모양(model_*)은 한 벌만 담고 자리(place_*)마다 크기·방향·색(skin_*)을 바꿔 세운다.
 * 배열이 없거나 어긋나면 물체 없이 그린다. 바람 값은 쓰지 않는다.
 */
import type { BackdropColumn } from "./file";

const TILE_M = 256;
const MIRROR = 1;
const LIGHT_ONLY = 2;

export interface Places {
  /** 모형마다 [자세한 면 시작, 수, 가벼운 면 시작, 수] */
  heads: Int32Array;
  /** 면마다 꼭짓점 넷의 x·y·z(m) */
  faces: Float32Array;
  twins: Int32Array;
  palette: Int32Array;
  /** [모형, 자세한 색 시작, 가벼운 색 시작] */
  skins: Int32Array;
  skinColors: Int32Array;
  /** 모형마다 가장 높은 점 */
  heights: Float32Array;
  count: number;
  x: Float64Array; y: Float64Array; z: Float64Array;
  skin: Int32Array; yaw: Int32Array; size: Int32Array; tilt: Int32Array; flags: Int32Array; seen: Int32Array;
  /** 자리마다 보이는 면을 한 비트씩 이어 둔 것과 시작 바이트 */
  shown: Int32Array; shownStart: Int32Array;
  /** 자세한 모양을 쓰는 거리: max(detailM, detailHeights × 키) */
  detailM: number; detailHeights: number;
}

export function readPlaces(arrays: Map<string, BackdropColumn>, z0: number): Places | null {
  if (!arrays.has("place_xy")) return null;
  try {
    return read(arrays, z0);
  } catch {
    return null;
  }
}

function need(ok: boolean) {
  if (!ok) throw new Error("물체 배열이 잘못되었습니다.");
}

function read(arrays: Map<string, BackdropColumn>, z0: number): Places {
  function column(name: string, dtype: string, columns: number, rows?: number) {
    const value = arrays.get(name);
    need(!!value && value.dtype === dtype && value.columns === columns && (rows === undefined || value.rows === rows));
    return value!;
  }
  const heads = column("model_head", "<i4", 4).values as Int32Array;
  const p0 = column("model_p0", "<i2", 3);
  const d = column("model_d", "<i2", 9, p0.rows).values;
  const twins = column("model_twin", "|u1", 1, p0.rows).values as Int32Array;
  const palette = column("model_pal", "|u1", 3).values as Int32Array;
  const skins = column("skin_head", "<i4", 3).values as Int32Array;
  const skinColors = column("skin_col", "<u2", 1).values as Int32Array;
  const inRange = (start: number, count: number, size: number) => start >= 0 && count >= 0 && start + count <= size;

  const models = heads.length / 4;
  for (let model = 0; model < models; model += 1) {
    const [near, nearCount, light, lightCount] = heads.subarray(model * 4, model * 4 + 4) as unknown as [number, number, number, number];
    need(inRange(near, nearCount, p0.rows) && inRange(light, lightCount, p0.rows));
    for (let face = near; lightCount > 0 && face < near + nearCount; face += 1) need(twins[face]! < lightCount);
  }
  for (let skin = 0; skin < skins.length; skin += 3) {
    const model = skins[skin]!;
    need(model >= 0 && model < models);
    for (let form = 0; form < 2; form += 1) need(inRange(skins[skin + 1 + form]!, heads[model * 4 + form * 2 + 1]!, skinColors.length));
  }
  need(skinColors.every((color) => color < palette.length / 3));

  const faces = new Float32Array(p0.rows * 12);
  for (let i = 0; i < faces.length; i += 1) {
    const row = Math.floor(i / 12);
    const at = i % 12;
    faces[i] = (p0.values[row * 3 + at % 3]! + (at < 3 ? 0 : d[row * 9 + at - 3]!)) / 1024;
  }
  const heights = Float32Array.from({ length: models }, (_, model) => {
    let top = 0;
    const end = (heads[model * 4]! + heads[model * 4 + 1]!) * 12;
    for (let i = heads[model * 4]! * 12 + 2; i < end; i += 3) top = Math.max(top, faces[i]!);
    return top;
  });

  const xy = column("place_xy", "<u2", 2);
  const count = xy.rows;
  const each = (name: string, dtype: string, columns = 1) => column(name, dtype, columns, count).values as Int32Array;
  const rawZ = each("place_z", "<u2");
  const tiles = column("place_tile", "<i4", 3).values;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  let row = 0;
  for (let tile = 0; tile < tiles.length; tile += 3) {
    const end = row + tiles[tile + 2]!;
    need(end >= row && end <= count);
    for (; row < end; row += 1) {
      x[row] = tiles[tile]! * TILE_M + xy.values[row * 2]! / 128;
      y[row] = tiles[tile + 1]! * TILE_M + xy.values[row * 2 + 1]! / 128;
    }
  }
  need(row === count);
  const skin = each("place_skin", "<u2");
  const flags = each("place_flag", "|u1");
  const shown = column("place_mask", "|u1", 1).values as Int32Array;
  const shownStart = new Int32Array(count);
  let bytes = 0;
  for (let i = 0; i < count; i += 1) {
    need(skin[i]! < skins.length / 3);
    shownStart[i] = bytes;
    bytes += (heads[skins[skin[i]! * 3]! * 4 + (flags[i]! & LIGHT_ONLY ? 3 : 1)]! + 7) >> 3;
  }
  need(bytes === shown.length);

  return {
    heads, faces, twins, palette, skins, skinColors, heights, count, x, y,
    z: Float64Array.from(rawZ, (value) => z0 + value / 64),
    skin, flags, shown, shownStart,
    yaw: each("place_yaw", "<u2"), size: each("place_size", "<u2", 3), tilt: each("place_tilt", "<i2", 2), seen: each("place_seen", "|u1", 2),
    ...detail(arrays),
  };
}

/** 파일이 권하는 자세한 모양의 거리. 없거나 범위를 벗어나면 기본값이다. */
function detail(arrays: Map<string, BackdropColumn>) {
  let hints: { version?: unknown; detailM?: unknown; detailHeights?: unknown } = {};
  try {
    const text = arrays.get("hints");
    if (text) hints = JSON.parse(new TextDecoder().decode(Uint8Array.from(text.values))) ?? {};
  } catch {
    // 권장값이 깨졌으면 기본값을 쓴다.
  }
  const within = (value: unknown, low: number, high: number, fallback: number) =>
    hints.version === 1 && typeof value === "number" && value >= low && value <= high ? value : fallback;
  return { detailM: within(hints.detailM, 15, 60, 45), detailHeights: within(hints.detailHeights, 3, 15, 10) };
}

/**
 * i 번째 물체의 보이는 면을 face 에 넘긴다. roadGapM 은 길까지의 거리다.
 * 넘기는 점 배열은 다음 면에 다시 쓴다. 색은 model_pal 의 번호다.
 */
export function assemblePlace(places: Places, i: number, roadGapM: number, face: (points: Float64Array, color: number) => void) {
  const { heads, faces, shown } = places;
  const skin = places.skin[i]! * 3;
  const model = places.skins[skin]!;
  const flags = places.flags[i]!;
  const [scaleX, scaleY, scaleZ] = [places.size[i * 3]! / 1024, places.size[i * 3 + 1]! / 1024, places.size[i * 3 + 2]! / 1024];
  const only = (flags & LIGHT_ONLY) !== 0;
  const light = only || (heads[model * 4 + 3]! > 0 &&
    roadGapM >= Math.max(places.detailM, places.detailHeights * places.heights[model]! * scaleZ));
  const first = heads[model * 4 + (light ? 2 : 0)]!;
  const faceCount = heads[model * 4 + (light ? 3 : 1)]!;
  const colors = places.skins[skin + (light ? 2 : 1)]!;
  const start = places.shownStart[i]!;
  const marked = (n: number) => (shown[start + (n >> 3)]! >> (n & 7)) & 1;
  // 보임 표시는 자세한 모양으로 잰 것이라 가벼운 모양은 짝이 보이면 그리고, 짝이 없는 면은 늘 그린다.
  let paired: Uint8Array | undefined;
  if (light && !only) {
    const near = heads[model * 4]!;
    paired = new Uint8Array(faceCount).fill(1);
    for (let n = 0; n < heads[model * 4 + 1]!; n += 1) paired[places.twins[near + n]!] = 0;
    for (let n = 0; n < heads[model * 4 + 1]!; n += 1) if (marked(n)) paired[places.twins[near + n]!] = 1;
  }

  const yaw = places.yaw[i]! / 65_536 * 2 * Math.PI;
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const [tiltX, tiltY] = [places.tilt[i * 2]! / 4096, places.tilt[i * 2 + 1]! / 4096];
  const mirror = (flags & MIRROR) !== 0;
  const points = new Float64Array(12);
  for (let n = 0; n < faceCount; n += 1) {
    if (paired ? !paired[n] : !marked(n)) continue;
    for (let corner = 0; corner < 4; corner += 1) {
      // 좌우를 뒤집은 모형은 꼭짓점 순서도 뒤집는다.
      const from = (first + n) * 12 + (mirror ? 3 - corner : corner) * 3;
      const px = faces[from]! * (mirror ? -scaleX : scaleX);
      const py = faces[from + 1]! * scaleY;
      const east = px * c - py * s;
      const north = px * s + py * c;
      points[corner * 3] = places.x[i]! + east;
      points[corner * 3 + 1] = places.y[i]! + north;
      points[corner * 3 + 2] = places.z[i]! + faces[from + 2]! * scaleZ + east * tiltX + north * tiltY;
    }
    face(points, places.skinColors[colors + n]!);
  }
}
