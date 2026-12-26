/**
 * 배경 파일에 담긴 하늘(하늘 그림, 햇빛, 주변광, 안개).
 * 잘못된 하늘은 버리고 이유만 남긴다. 배경은 하늘 없이 그대로 그린다.
 */
import type { BackdropColumn } from "./file";

const VERSION = 1;
const SIZES = [16, 32, 64, 128, 256, 512];
/** 화면의 큐브맵 면마다 읽어 올 파일의 면. three.js 가 X 를 뒤집어 읽으므로 +X 와 −X 를 바꾼다. */
const SOURCE_FACE = [1, 0, 2, 3, 4, 5];

type Rgb = [number, number, number];
export type BackdropSky = {
  size: number;
  /** 화면에 보이는 밝기(선형 RGB). (6 × size²)행 × 3열. */
  radiance: Float32Array;
  ambient: { color: Rgb; intensity: number };
  sun: { color: Rgb; intensity: number; down: number; /** 빛이 나아가는 방향 */ direction?: Rgb };
  fog?: { color: Rgb; distanceM: number; density: number; heightFalloff: number; maxOpacity: number };
};

function object(value: unknown, name: string) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${name} 항목이 없거나 잘못되었습니다`);
  return value as Record<string, unknown>;
}
function number(value: unknown, name: string, low: number, high: number) {
  if (typeof value !== "number" || !(value >= low && value <= high)) throw new Error(`${name} 값이 범위를 벗어났습니다`);
  return value;
}
function triple(value: unknown, name: string, low: number, high: number) {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${name} 값은 숫자 세 개여야 합니다`);
  return value.map((v) => number(v, name, low, high)) as Rgb;
}

function parse(arrays: Map<string, BackdropColumn>, text: BackdropColumn): BackdropSky {
  if (text.dtype !== "|u1" || text.ndim !== 1) throw new Error("하늘 정보의 배열 모양이 다릅니다");
  const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(text.values));
  let head: Record<string, unknown>;
  try {
    head = object(JSON.parse(json), "sky");
  } catch {
    throw new Error("하늘 정보가 JSON 이 아닙니다");
  }
  if (head.version !== VERSION) throw new Error(`모르는 하늘 버전입니다 (${String(head.version)})`);
  const size = head.size as number;
  if (!SIZES.includes(size)) throw new Error("하늘 그림의 크기가 다릅니다");
  const pixels = typeof head.pixels === "string" ? arrays.get(head.pixels) : undefined;
  if (!pixels || pixels.dtype !== "<u2" || pixels.ndim !== 2 || pixels.rows !== 6 * size * size || pixels.columns !== 3) {
    throw new Error("하늘 그림이 없거나 배열 모양이 다릅니다");
  }
  const gain = number(head.gain, "gain", 0, 64);
  if (gain === 0) throw new Error("gain 값이 범위를 벗어났습니다");
  const ambient = object(head.ambient, "ambient");
  const sun = object(head.sun, "sun");
  const sky: BackdropSky = {
    size,
    radiance: Float32Array.from(pixels.values, (v) => v / 65535 * gain),
    ambient: { color: triple(ambient.color, "ambient.color", 0, 1), intensity: number(ambient.intensity, "ambient.intensity", 0.05, 20) },
    sun: { color: triple(sun.color, "sun.color", 0, 1), intensity: number(sun.intensity, "sun.intensity", 0, 20), down: number(sun.down, "sun.down", 0.1, 3) },
  };
  if (sun.direction !== undefined && sun.direction !== null) {
    const way = triple(sun.direction, "sun.direction", -2, 2);
    const length = Math.hypot(...way);
    if (!(length >= 0.5 && length <= 2 && way[1] <= -0.05)) throw new Error("해의 방향은 길이 0.5~2 로 아래를 향해야 합니다");
    sky.sun.direction = way;
  }
  if (head.fog !== undefined && head.fog !== null) {
    const fog = object(head.fog, "fog");
    sky.fog = {
      color: triple(fog.color, "fog.color", 0, 64),
      distanceM: number(fog.distanceM, "fog.distanceM", 0, 5000),
      density: number(fog.density, "fog.density", 0, 0.1),
      heightFalloff: number(fog.heightFalloff, "fog.heightFalloff", 0, 1),
      maxOpacity: number(fog.maxOpacity, "fog.maxOpacity", 0, 1),
    };
  }
  return sky;
}

export function readSky(arrays: Map<string, BackdropColumn>): BackdropSky | null {
  const text = arrays.get("sky");
  if (!text) return null;
  try {
    return parse(arrays, text);
  } catch {
    return null;
  }
}

/**
 * three.js 큐브맵의 여섯 면(+X, −X, +Y, −Y, +Z, −Z, RGBA). 배경을 그릴 때 X 를 뒤집어 읽으므로
 * +X 와 −X 를 바꾸고 모든 면을 좌우로 뒤집어야 파일의 동쪽이 화면의 동쪽에 보인다.
 */
export function cubeFaces({ size, radiance }: Pick<BackdropSky, "size" | "radiance">) {
  return SOURCE_FACE.map((face) => {
    const out = new Float32Array(size * size * 4).fill(1);
    for (let row = 0; row < size; row += 1) {
      for (let column = 0; column < size; column += 1) {
        const from = (face * size * size + row * size + size - 1 - column) * 3;
        out.set(radiance.subarray(from, from + 3), (row * size + column) * 4);
      }
    }
    return out;
  });
}
