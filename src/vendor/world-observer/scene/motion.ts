/**
 * 배경 파일의 motions: 면마다의 무늬와 시간표(키프레임). 앱은 움직임의 종류를 모르고 적힌 시간표만 재생한다.
 * 잘못된 항목은 멈춘 모습으로 그린다.
 */
import type { BackdropColumn } from "./file";

const MAX_ITEMS = 64;
const MAX_SKIN_SIZE = 1024;
const MAX_PARTS = 512;
const MAX_TRACKS = 8;
const MAX_KEYS = 256;
const WIDTH = { move: 3, turn: 4, scale: 3, shape: 0, texture: 2, color: 4 } as const;

/** 무늬가 있는 면의 그림. 꼭짓점 색에 gain 과 함께 곱한다. */
export interface Skin { size: number; rgba: Uint8Array<ArrayBuffer>; gain: number; cutoff: number; blend: boolean }

/** at 은 0 에서 주기까지의 시각, values 는 시각마다 width 개다. */
export interface Track { target: keyof typeof WIDTH; step: boolean; at: Float32Array; values: Float32Array; width: number }

/** 통째로 움직이는 부분. 면은 [first, end), 좌표와 방향은 파일(동, 북, 고도) 기준이다. */
export interface Part { first: number; end: number; pivot: [number, number, number]; yaw: number; startS: number }

export interface Motion {
  faces: Int32Array;
  skin: Skin | null;
  uv?: Float32Array;
  /** null 이면 전체가 제자리에 있고 무늬와 색만 바뀐다. */
  parts: Part[] | null;
  tracks: Track[];
  reachM: number;
}

type Item = {
  faces?: unknown; alpha?: unknown; parts?: unknown; reachM?: unknown; tracks?: unknown; skin?: Record<string, unknown>;
} | null;

/** 무늬나 시간표가 있는 항목만 돌려준다. 나머지 면은 멈춘 면으로 그린다. */
export function readMotions(arrays: Map<string, BackdropColumn>, faceCount: number): Motion[] {
  const out: Motion[] = [];
  const text = arrays.get("motions");
  if (!text) return out;
  let items: unknown[] = [];
  try {
    const list = JSON.parse(new TextDecoder().decode(Uint8Array.from(text.values))) as { items?: unknown };
    if (Array.isArray(list.items)) items = list.items.slice(0, MAX_ITEMS);
  } catch {
    return out;
  }
  const used = new Set<number>();
  let partCount = 0;
  for (const value of items) {
    const item = value as Item;
    const faces = arrays.get(String(item?.faces))?.values;
    if (!item || !faces?.length || faces.some((face) => face < 0 || face >= faceCount || used.has(face))) continue;
    let painted: { skin: Skin; uv: Float32Array } | undefined;
    if (item.skin) {
      painted = readSkin(arrays, item.skin, faces.length, item.alpha === "blend");
      if (!painted) continue;
    }
    const moving = readTracks(arrays, item, faces.length, !!painted, MAX_PARTS - partCount);
    if (!painted && !moving) continue;
    faces.forEach((face) => used.add(face));
    partCount += moving?.parts?.length ?? 0;
    out.push({
      faces: faces as Int32Array, skin: painted?.skin ?? null, uv: painted?.uv,
      parts: moving?.parts ?? null, tracks: moving?.tracks ?? [],
      reachM: typeof item.reachM === "number" && item.reachM > 0 ? Math.min(200, item.reachM) : 0,
    });
  }
  return out;
}

function readSkin(arrays: Map<string, BackdropColumn>, raw: Record<string, unknown>, faces: number, blend: boolean) {
  const { size, gain, uvScale, cutoff, texture, uv } = raw;
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > MAX_SKIN_SIZE || (size & (size - 1))) return;
  const pixels = arrays.get(String(texture));
  const coords = arrays.get(String(uv));
  if (pixels?.values.length !== size * size * 4 || coords?.values.length !== faces * 8) return;
  if (typeof gain !== "number" || !(gain > 0) || typeof uvScale !== "number" || !(uvScale > 0)) return;
  return {
    uv: Float32Array.from(coords.values, (v) => v / uvScale),
    skin: {
      size, gain, rgba: Uint8Array.from(pixels.values),
      cutoff: typeof cutoff === "number" && cutoff > 0 && cutoff < 1 ? cutoff : 0, blend,
    } satisfies Skin,
  };
}

function readTracks(arrays: Map<string, BackdropColumn>, item: NonNullable<Item>, faces: number, painted: boolean, room: number) {
  let parts: Part[] | null = null;
  if (item.parts !== undefined) {
    const rows = arrays.get(String(item.parts));
    if (rows?.dtype !== "<f4" || rows.columns !== 6 || !rows.rows || rows.rows > room || !rows.values.every(Number.isFinite)) return;
    parts = [];
    let first = 0;
    for (let i = 0; i < rows.rows; i += 1) {
      const [count, x, y, z, yaw, startS] = rows.values.subarray(i * 6, i * 6 + 6) as unknown as number[];
      if (!Number.isInteger(count) || count! < 1 || first + count! > faces) return;
      parts.push({ first, end: first + count!, pivot: [x!, y!, z!], yaw: yaw!, startS: startS! });
      first += count!;
    }
    if (first !== faces) return;
  }
  const list = item.tracks;
  if (!Array.isArray(list) || !list.length || list.length > MAX_TRACKS) return;
  const tracks: Track[] = [];
  for (const raw of list as (Record<string, unknown> | null)[]) {
    const target = String(raw?.target) as Track["target"];
    if (!raw || !Object.prototype.hasOwnProperty.call(WIDTH, target)) return;
    if (target === "texture" ? !painted : target !== "color" && !parts) return;
    const times = arrays.get(String(raw.times));
    const cells = arrays.get(String(raw.values));
    if (times?.dtype !== "<f4" || times.columns !== 1 || times.rows < 2 || times.rows > MAX_KEYS || !cells) return;
    const at = times.values as Float32Array;
    if (at[0] !== 0 || at.some((t, i) => !Number.isFinite(t) || (i > 0 && !(t > at[i - 1]!)))) return;
    let values: Float32Array;
    let width: number = WIDTH[target];
    if (target === "shape") {
      // 값은 시각 × 부분의 면 × 꼭짓점 넷의 벗어난 거리다.
      const size = parts![0]!.end - parts![0]!.first;
      const scale = raw.valueScale;
      width = size * 12;
      if (parts!.some((part) => part.end - part.first !== size) || typeof scale !== "number" || !(scale > 0)) return;
      if (cells.columns !== 3 || cells.rows !== at.length * size * 4) return;
      values = Float32Array.from(cells.values, (v) => v / scale);
    } else {
      if (cells.dtype !== "<f4" || cells.columns !== width || cells.rows !== at.length) return;
      values = cells.values as Float32Array;
    }
    if (!values.every(Number.isFinite)) return;
    tracks.push({ target, step: raw.step === true, at, values, width });
  }
  return { parts, tracks };
}

/** clockS 에서 앞 키의 번호와 다음 키까지의 비율. 주기마다 되풀이한다. */
export function keyAt({ at, step }: Track, clockS: number): [index: number, fraction: number] {
  const period = at[at.length - 1]!;
  const time = ((clockS % period) + period) % period;
  let low = 0;
  let high = at.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (at[middle]! <= time) low = middle;
    else high = middle - 1;
  }
  return [low, step ? 0 : (time - at[low]!) / (at[low + 1]! - at[low]!)];
}

export function sample({ values, width }: Track, [index, fraction]: [number, number], column: number) {
  const from = values[index * width + column]!;
  return from + (values[(index + 1) * width + column]! - from) * fraction;
}
