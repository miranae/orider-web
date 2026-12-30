/**
 * .bbw 를 화면에 그릴 면으로 바꾼다.
 * 파일 좌표는 (동, 북, 고도), 화면 좌표는 (동, 고도, -북)이다.
 */
import { readBackdropArrays } from "./file";
import { readMotions, type Motion } from "./motion";
import { assemblePlace, readPlaces, type Places } from "./places";
import { levelCenter, roadAt, type Road } from "./road";
import { readSky, type BackdropSky } from "./sky";

const TILE_M = 256;
/** 이보다 먼 곳은 far 묶음만 그린다. */
const STREAM_RADIUS_M = 900;
const LOOP_CLOSE_M = 50;
/** 모형을 세우는 면의 상한. 작은 파일로 메모리를 다 쓰지 못하게 막는다. */
const MAX_PLACE_FACES = 600_000;
const MAX_ROAD_M = 1_000_000;
const MIN_SEGMENT_M = 10;
/** 카메라 가림 판단용 높이 격자의 칸 크기. */
const CELL_M = 4;
type Boxes = {
  count: number; at: Float64Array; size: Float32Array; yaw: Float64Array; color: Uint8Array; mask: Int32Array; seen: Int32Array;
};
type Trees = {
  count: number; at: Float64Array; height: Float32Array; width: Float32Array; crownBase: Float32Array;
  yaw: Float32Array; color: Uint8Array; kind: Int32Array; seen: Int32Array;
};
type Quads = { count: number; points: Float64Array; color: Uint8Array; seen: Int32Array };

export type BackdropWorld = Road & {
  segmentM: number;
  boxes: Boxes;
  farBoxes: Boxes;
  trees: Trees;
  quads: Quads[];
  /** 따로 그리는 면. 무늬가 있거나 시간표대로 움직인다. */
  motions: (Motion & { quads: Quads })[];
  places: Places | null;
  /** 배경 파일의 하늘. 없거나 잘못되었으면 null 이고 고정된 하늘로 그린다. */
  sky: BackdropSky | null;
};

export async function decodeBackdrop(bytes: ArrayBuffer): Promise<BackdropWorld> {
  const { header, arrays } = await readBackdropArrays(bytes);
  function column(name: string, columns: number, rows?: number) {
    const value = arrays.get(name);
    if (!value || value.columns !== columns || (rows !== undefined && value.rows !== rows)) {
      throw new Error(`배경 배열이 없거나 크기가 다릅니다 (${name}).`);
    }
    return value;
  }
  function number(value: unknown, name: string) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`배경 머리말 값이 잘못되었습니다 (${name}).`);
    return value;
  }
  function scale(part: string, key: string, zero = false) {
    const value = number((header[part] as Record<string, unknown> | undefined)?.[key], `${part}.${key}`);
    if (!zero && !(value > 0)) throw new Error(`배경 머리말 값이 잘못되었습니다 (${part}.${key}).`);
    return value;
  }
  const z0 = number(header.z0, "z0");
  const roadLengthM = number(header.road_length_m, "road_length_m");
  const segmentM = number(header.seg_m, "seg_m");
  if (roadLengthM <= 0 || roadLengthM > MAX_ROAD_M || segmentM < MIN_SEGMENT_M || segmentM > Math.max(roadLengthM, 1000)) throw new Error("배경의 거리 설정이 잘못되었습니다.");

  function colors(part: string, rows: number) {
    const palette = column(`${part}_pal`, 3);
    const indices = column(`${part}_col`, 1, rows).values;
    const out = new Uint8Array(rows * 3);
    for (let row = 0; row < rows; row += 1) {
      if (indices[row]! >= palette.rows) throw new Error(`배경 팔레트 번호가 잘못되었습니다 (${part}).`);
      for (let i = 0; i < 3; i += 1) out[row * 3 + i] = palette.values[indices[row]! * 3 + i]!;
    }
    return out;
  }
  function eachTile(part: string, rows: number, visit: (row: number, tile: number, east: number, north: number) => void, k = 1) {
    const tiles = column(`${part}_tile`, 3);
    let row = 0;
    for (let tile = 0; tile < tiles.rows; tile += 1) {
      const east = tiles.values[tile * 3]! * TILE_M * k;
      const north = tiles.values[tile * 3 + 1]! * TILE_M * k;
      const end = row + tiles.values[tile * 3 + 2]!;
      if (end > rows) throw new Error(`배경 타일의 물체 수가 잘못되었습니다 (${part}).`);
      for (; row < end; row += 1) visit(row, tile, east, north);
    }
    if (row !== rows) throw new Error(`배경 타일의 물체 수가 잘못되었습니다 (${part}).`);
  }

  function readBoxes(part: string): Boxes {
    const xy = column(`${part}_xy`, 2);
    const count = xy.rows;
    const z = column(`${part}_z`, 1, count).values;
    const size = column(`${part}_size`, 3, count).values;
    const yawDelta = column(`${part}_yaw`, 1, count).values;
    const k = scale(part, "k");
    const step = scale(part, "pos");
    const at = new Float64Array(count * 3);
    const yaw = new Float64Array(count);
    let turn = 0;
    eachTile(part, count, (row, _, east, north) => {
      at[row * 3] = east + xy.values[row * 2]! / step;
      at[row * 3 + 1] = north + xy.values[row * 2 + 1]! / step;
      at[row * 3 + 2] = z0 + z[row]! / 64;
      turn = (turn + yawDelta[row]!) & 65535;
      yaw[row] = turn / 1024 * Math.PI;
    }, k);
    return {
      count, at, yaw, size: Float32Array.from(size, (value) => value / (k === 1 ? 128 : 32)),
      color: colors(part, count), mask: column(`${part}_mask`, 1, count).values as Int32Array,
      seen: column(`${part}_seen`, 2, count).values as Int32Array,
    };
  }

  function readTrees(): Trees {
    const xy = column("tree_xy", 2);
    const count = xy.rows;
    const z = column("tree_z", 1, count).values;
    const at = new Float64Array(count * 3);
    eachTile("tree", count, (row, _, east, north) => {
      at[row * 3] = east + xy.values[row * 2]! / 32;
      at[row * 3 + 1] = north + xy.values[row * 2 + 1]! / 32;
      at[row * 3 + 2] = z0 + z[row]! / 16;
    });
    const scaled = (name: string, factor: number) =>
      Float32Array.from(column(name, 1, count).values, (value) => value * factor);
    return {
      count, at, height: scaled("tree_h", 1 / 8), width: scaled("tree_w", 1 / 16), crownBase: scaled("tree_cb", 1 / 8),
      yaw: scaled("tree_yaw", Math.PI / 128), color: colors("tree", count),
      kind: column("tree_kind", 1, count).values as Int32Array, seen: column("tree_seen", 2, count).values as Int32Array,
    };
  }

  function readQuads(part: string): Quads {
    const first = column(`${part}_p0`, 3);
    const count = first.rows;
    const delta = column(`${part}_d`, 9, count).values;
    const base = column(`${part}_z0`, 1, column(`${part}_tile`, 3).rows).values;
    const xy = scale(part, "xy");
    const zScale = scale(part, "z");
    const pad = scale(part, "pad", true);
    const points = new Float64Array(count * 12);
    let x = 0;
    let y = 0;
    let z = 0;
    eachTile(part, count, (row, tile, east, north) => {
      x = (x + first.values[row * 3]!) & 65535;
      y = (y + first.values[row * 3 + 1]!) & 65535;
      z = (z + first.values[row * 3 + 2]!) & 65535;
      for (let vertex = 0; vertex < 4; vertex += 1) {
        const from = row * 9 + (vertex - 1) * 3;
        const to = row * 12 + vertex * 3;
        points[to] = (x + (vertex ? delta[from]! : 0)) / xy - pad + east;
        points[to + 1] = (y + (vertex ? delta[from + 1]! : 0)) / xy - pad + north;
        points[to + 2] = (z + (vertex ? delta[from + 2]! : 0)) / zScale - 0.01 + base[tile]!;
      }
    });
    return {
      count, points, color: colors(part, count),
      seen: column(`${part}_seen`, 2, count).values as Int32Array,
    };
  }

  const road = column("road", 4).values as Float32Array;
  if (road.length < 8 || road.some((value) => !Number.isFinite(value))) throw new Error("배경 도로 표본이 잘못되었습니다.");
  const near = readQuads("quad");
  const motions = readMotions(arrays, near.count);
  const moved = new Set(motions.flatMap((item) => [...item.faces]));
  const still = Array.from({ length: near.count }, (_, i) => i).filter((i) => !moved.has(i));
  return {
    roadLengthM, segmentM, road,
    loop: Math.hypot(road[0]! - road[road.length - 4]!, road[1]! - road[road.length - 3]!) <= LOOP_CLOSE_M,
    boxes: readBoxes("box"), farBoxes: readBoxes("farbox"), trees: readTrees(),
    quads: [pickQuads(near, still), readQuads("roadq")], sky: readSky(arrays),
    motions: motions.map((item) => ({ ...item, quads: pickQuads(near, item.faces) })),
    places: readPlaces(arrays, z0),
  };
}

function pickQuads({ points, color, seen }: Quads, rows: ArrayLike<number>): Quads {
  const count = rows.length;
  const out: Quads = { count, points: new Float64Array(count * 12), color: new Uint8Array(count * 3), seen: new Int32Array(count * 2) };
  for (let to = 0; to < count; to += 1) {
    const i = rows[to]!;
    out.points.set(points.subarray(i * 12, i * 12 + 12), to * 12);
    out.color.set(color.subarray(i * 3, i * 3 + 3), to * 3);
    out.seen.set(seen.subarray(i * 2, i * 2 + 2), to * 2);
  }
  return out;
}

function visibility(world: BackdropWorld, level: number) {
  const from = 2 * level - 1;
  const until = 2 * level + 2;
  const lap = world.loop ? Math.ceil(world.roadLengthM / world.segmentM) : 0;
  const shifts = lap ? [0, lap, -lap] : [0];
  return (seen: Int32Array, i: number) => shifts.some((shift) =>
    seen[i * 2]! + shift <= until && seen[i * 2]! + shift + seen[i * 2 + 1]! >= from);
}

export type Geometry = {
  positions: Float32Array; normals: Float32Array; colors: Float32Array; uvs?: Float32Array; indices: Uint32Array;
  /** 꼭짓점마다 1 이면 카메라를 가릴 때 지울 수 있다. */
  fade: Uint8Array;
};

const linear = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
function toLinear(srgb: number) {
  const c = Math.min(1, Math.max(0, srgb));
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

class FaceBuilder {
  private positions = new Float32Array(4096 * 12);
  private normals = new Float32Array(4096 * 12);
  private colors = new Float32Array(4096 * 12);
  private uvs: Float32Array | undefined;
  private faces = 0;
  private fades = new Uint8Array(4096 * 4);
  /** 다음 면들의 지우기 규칙. 0 안 지움, 1 위를 보지 않는 면만, 2 모두 */
  fade: 0 | 1 | 2 = 0;
  private readonly corners = new Float64Array(24);
  private readonly quad = new Float64Array(12);

  constructor(private readonly origin: { east: number; north: number; up: number }, textured = false) {
    if (textured) this.uvs = new Float32Array(4096 * 8);
  }

  face(points: Float64Array, at: number, r: number, g: number, b: number, uv?: Float32Array, uvAt = 0) {
    if ((this.faces + 1) * 12 > this.positions.length) {
      const grow = (old: Float32Array) => {
        const next = new Float32Array(old.length * 2);
        next.set(old);
        return next;
      };
      this.positions = grow(this.positions);
      this.normals = grow(this.normals);
      this.colors = grow(this.colors);
      if (this.uvs) this.uvs = grow(this.uvs);
      const fades = new Uint8Array(this.fades.length * 2);
      fades.set(this.fades);
      this.fades = fades;
    }
    const p = (vertex: number, axis: number) => points[at + vertex * 3 + axis]!;
    // 두 대각선의 외적이 면 법선이다.
    const ux = p(2, 0) - p(0, 0);
    const uy = p(2, 2) - p(0, 2);
    const uz = p(0, 1) - p(2, 1);
    const vx = p(3, 0) - p(1, 0);
    const vy = p(3, 2) - p(1, 2);
    const vz = p(1, 1) - p(3, 1);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    for (let vertex = 0; vertex < 4; vertex += 1) {
      const to = this.faces * 12 + vertex * 3;
      this.positions[to] = p(vertex, 0) - this.origin.east;
      this.positions[to + 1] = p(vertex, 2) - this.origin.up;
      this.positions[to + 2] = this.origin.north - p(vertex, 1);
      this.normals[to] = length ? nx / length : 0;
      this.normals[to + 1] = length ? ny / length : 1;
      this.normals[to + 2] = length ? nz / length : 0;
      this.colors[to] = r;
      this.colors[to + 1] = g;
      this.colors[to + 2] = b;
    }
    const up = length ? ny / length : 1;
    this.fades.fill(this.fade === 2 || (this.fade === 1 && up <= 0.7) ? 1 : 0, this.faces * 4, this.faces * 4 + 4);
    if (this.uvs && uv) this.uvs.set(uv.subarray(uvAt, uvAt + 8), this.faces * 8);
    this.faces += 1;
  }

  /** mask 의 순서는 위, -y, +x, +y, -x 다. */
  box(x: number, y: number, z: number, w: number, d: number, h: number, yaw: number, r: number, g: number, b: number, mask = 31) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (let i = 0; i < 8; i += 1) {
      const dx = (i % 4 === 1 || i % 4 === 2 ? w : -w) / 2;
      const dy = (i % 4 >= 2 ? d : -d) / 2;
      this.corners[i * 3] = x + c * dx - s * dy;
      this.corners[i * 3 + 1] = y + s * dx + c * dy;
      this.corners[i * 3 + 2] = z + (i >= 4 ? h : 0);
    }
    for (let face = 0; face < 5; face += 1) {
      if (!(mask & (1 << face))) continue;
      for (let vertex = 0; vertex < 4; vertex += 1) {
        const from = BOX_FACES[face * 4 + vertex]! * 3;
        for (let axis = 0; axis < 3; axis += 1) this.quad[vertex * 3 + axis] = this.corners[from + axis]!;
      }
      this.face(this.quad, 0, r, g, b);
    }
  }

  build(): Geometry {
    const indices = new Uint32Array(this.faces * 6);
    for (let face = 0; face < this.faces; face += 1) {
      const base = face * 4;
      indices.set([base, base + 1, base + 2, base, base + 2, base + 3], face * 6);
    }
    return {
      positions: this.positions.slice(0, this.faces * 12), normals: this.normals.slice(0, this.faces * 12),
      colors: this.colors.slice(0, this.faces * 12), uvs: this.uvs?.slice(0, this.faces * 8), indices,
      fade: this.fades.slice(0, this.faces * 4),
    };
  }
}

const BOX_FACES = [4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7];
const CROWN_ONE = [[0, 0.8, 0.34], [0.2, 0.95, 0.34], [0.46, 0.72, 0.32], [0.72, 0.42, 0.28]] as const;
const CROWN_TWO = [[0, 1, 0.62, 0.86], [0.55, 0.6, 0.45, 1.08]] as const;

/**
 * 카메라가 지형·건물 속이나 다리 위로 가지 않게 쓰는 격자. up 은 땅에 선 것의 윗면,
 * ceiling 은 도로 위로 지나가는 것(고가도로 등)의 아랫면이다.
 */
export interface HeightGrid { west: number; south: number; cellM: number; size: number; up: Float32Array; ceiling: Float32Array }

/** 도로에서 이만큼 위에 떠 있으면 머리 위 구조물이다. */
const OVERHEAD_M = 2.2;
/** 가로등 같은 가는 물체에 카메라가 출렁이지 않게 이보다 작은 것은 뺀다. */
const BLOCKER_M = 3;

function heightGrid(origin: { east: number; north: number; up: number }, roadUp: (x: number, y: number) => number) {
  const size = Math.ceil(STREAM_RADIUS_M * 2 / CELL_M);
  const grid: HeightGrid = {
    west: origin.east - STREAM_RADIUS_M, south: origin.north - STREAM_RADIUS_M, cellM: CELL_M, size,
    up: new Float32Array(size * size).fill(-1e9), ceiling: new Float32Array(size * size).fill(1e9),
  };
  const cell = (value: number) => Math.min(size - 1, Math.max(0, Math.floor(value / CELL_M)));
  return {
    grid,
    add(x0: number, y0: number, x1: number, y1: number, low: number, top: number) {
      const wide = x1 - x0;
      const deep = y1 - y0;
      if (Math.max(wide, deep) < BLOCKER_M || x1 < grid.west || y1 < grid.south) return;
      if (x0 > grid.west + size * CELL_M || y0 > grid.south + size * CELL_M) return;
      const above = low - roadUp((x0 + x1) / 2, (y0 + y1) / 2);
      // 구름처럼 높이 뜬 면은 치지 않는다.
      if (above > 30 || (above > OVERHEAD_M && Math.min(wide, deep) < BLOCKER_M)) return;
      for (let row = cell(y0 - grid.south); row <= cell(y1 - grid.south); row += 1) {
        for (let column = cell(x0 - grid.west); column <= cell(x1 - grid.west); column += 1) {
          const at = row * size + column;
          if (above > OVERHEAD_M) grid.ceiling[at] = Math.min(grid.ceiling[at]!, low);
          else grid.up[at] = Math.max(grid.up[at]!, top);
        }
      }
    },
  };
}

export interface LevelData {
  origin: { east: number; north: number; up: number };
  still: Geometry;
  /** world.motions 순서의 번호와 면. part 가 있으면 그 부분의 기준점·방향을 원점으로 둔 면이다. */
  moving: { index: number; part?: number; geometry: Geometry }[];
  heights: HeightGrid;
}

/** level 구간에서 그리는 면. 좌표는 origin(그 구간 가운데의 도로 위치) 기준이다. */
export function buildLevel(world: BackdropWorld, level: number): LevelData {
  const origin = roadAt(world, levelCenter(world, level));
  const visible = visibility(world, level);
  const inRadius = (x: number, y: number) => {
    const gap = (value: number, here: number) =>
      Math.max(0, Math.abs((Math.floor(value / TILE_M) + 0.5) * TILE_M - here) - TILE_M / 2);
    return Math.hypot(gap(x, origin.east), gap(y, origin.north)) <= STREAM_RADIUS_M;
  };
  const { distance, up: roadUp } = nearRoad(world, level);
  const heights = heightGrid(origin, roadUp);
  const still = new FaceBuilder(origin);

  function boxes(list: Boxes, far: boolean) {
    for (let i = 0; i < list.count; i += 1) {
      if (!visible(list.seen, i)) continue;
      const [x, y, z] = [list.at[i * 3]!, list.at[i * 3 + 1]!, list.at[i * 3 + 2]!];
      const [w, d, h] = [list.size[i * 3]!, list.size[i * 3 + 1]!, list.size[i * 3 + 2]!];
      if (!far) {
        if (!inRadius(x, y)) continue;
        const middle = w + d + h - Math.min(w, d, h) - Math.max(w, d, h);
        if (middle < distance(x, y) / 420) continue;
        const c = Math.abs(Math.cos(list.yaw[i]!));
        const s = Math.abs(Math.sin(list.yaw[i]!));
        const halfX = (w * c + d * s) / 2;
        const halfY = (w * s + d * c) / 2;
        heights.add(x - halfX, y - halfY, x + halfX, y + halfY, z, z + h);
      }
      // 작은 상자는 소품이라 윗면까지, 큰 것은 지형일 수 있어 옆면만 지운다. 먼 것은 그대로 둔다.
      still.fade = far ? 0 : Math.max(w, d) < 4 ? 2 : 1;
      still.box(x, y, z, w, d, h, list.yaw[i]!, linear[list.color[i * 3]!]!, linear[list.color[i * 3 + 1]!]!,
        linear[list.color[i * 3 + 2]!]!, list.mask[i]);
    }
  }
  boxes(world.boxes, false);
  boxes(world.farBoxes, true);

  const { trees } = world;
  for (let i = 0; i < trees.count; i += 1) {
    const x = trees.at[i * 3]!;
    const y = trees.at[i * 3 + 1]!;
    if (!visible(trees.seen, i) || !inRadius(x, y)) continue;
    still.fade = 2;
    tree(still, trees, i, distance(x, y));
  }

  function shown(list: Quads, i: number) {
    const p = list.points;
    const at = i * 12;
    return visible(list.seen, i)
      && inRadius((p[at]! + p[at + 3]! + p[at + 6]! + p[at + 9]!) / 4, (p[at + 1]! + p[at + 4]! + p[at + 7]! + p[at + 10]!) / 4);
  }
  function quads(list: Quads, builder: FaceBuilder, solid: boolean, uv?: Float32Array) {
    const p = list.points;
    for (let i = 0; i < list.count; i += 1) {
      const at = i * 12;
      if (!shown(list, i)) continue;
      builder.face(p, at, linear[list.color[i * 3]!]!, linear[list.color[i * 3 + 1]!]!, linear[list.color[i * 3 + 2]!]!, uv, i * 8);
      if (!solid) continue;
      const xs = [p[at]!, p[at + 3]!, p[at + 6]!, p[at + 9]!];
      const ys = [p[at + 1]!, p[at + 4]!, p[at + 7]!, p[at + 10]!];
      const zs = [p[at + 2]!, p[at + 5]!, p[at + 8]!, p[at + 11]!];
      heights.add(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), Math.min(...zs), Math.max(...zs));
    }
  }
  // 첫 묶음은 지형·시설, 둘째는 도로면이다. 도로면은 가림 격자에 넣지 않는다.
  world.quads.forEach((list, i) => {
    still.fade = i === 0 ? 1 : 0;
    quads(list, still, i === 0);
  });
  if (world.places) placeModels(world.places, visible, origin, distance, still);

  const moving: LevelData["moving"] = [];
  world.motions.forEach((item, index) => {
    const builder = () => {
      const made = new FaceBuilder(item.parts ? ZERO : origin, !!item.skin);
      made.fade = item.skin ? 0 : 1;
      return made;
    };
    const add = (made: FaceBuilder, part?: number) => {
      const geometry = made.build();
      if (geometry.indices.length) moving.push({ index, part, geometry });
    };
    if (!item.parts) {
      const made = builder();
      quads(item.quads, made, false, item.uv);
      add(made);
      return;
    }
    item.parts.forEach((part, number) => {
      if (!partShown(item.quads, part, item.reachM)) return;
      const made = builder();
      const [c, s] = [Math.cos(part.yaw), Math.sin(part.yaw)];
      const local = new Float64Array(12);
      for (let i = part.first; i < part.end; i += 1) {
        for (let vertex = 0; vertex < 4; vertex += 1) {
          const from = i * 12 + vertex * 3;
          const x = item.quads.points[from]! - part.pivot[0];
          const y = item.quads.points[from + 1]! - part.pivot[1];
          local[vertex * 3] = c * x + s * y;
          local[vertex * 3 + 1] = c * y - s * x;
          local[vertex * 3 + 2] = item.quads.points[from + 2]! - part.pivot[2];
        }
        made.face(local, 0, linear[item.quads.color[i * 3]!]!, linear[item.quads.color[i * 3 + 1]!]!,
          linear[item.quads.color[i * 3 + 2]!]!, item.uv, i * 8);
      }
      add(made, number);
    });
  });
  return { origin, still: still.build(), moving, heights: heights.grid };

  /** 부분은 한 면이라도 보이는 구간이고, 움직이는 범위까지 쳐서 반경 안이면 통째로 그린다. */
  function partShown(list: Quads, { first, end }: { first: number; end: number }, reachM: number) {
    let seen = false;
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = first; i < end; i += 1) {
      seen ||= visible(list.seen, i);
      for (let vertex = 0; vertex < 4; vertex += 1) {
        const x = list.points[i * 12 + vertex * 3]!;
        const y = list.points[i * 12 + vertex * 3 + 1]!;
        [west, south, east, north] = [Math.min(west, x), Math.min(south, y), Math.max(east, x), Math.max(north, y)];
      }
    }
    const gap = Math.hypot((west + east) / 2 - origin.east, (south + north) / 2 - origin.north);
    return seen && gap - Math.hypot(east - west, north - south) / 2 - reachM <= STREAM_RADIUS_M;
  }
}

const ZERO = { east: 0, north: 0, up: 0 };

function placeModels(places: Places, visible: (seen: Int32Array, i: number) => boolean, origin: LevelData["origin"],
  distance: (x: number, y: number) => number, builder: FaceBuilder) {
  const colors = Float32Array.from(places.palette, (value) => linear[value]!);
  let faces = 0;
  builder.fade = 2;
  for (let i = 0; i < places.count && faces < MAX_PLACE_FACES; i += 1) {
    const x = places.x[i]!;
    const y = places.y[i]!;
    if (!visible(places.seen, i) || Math.hypot(x - origin.east, y - origin.north) > STREAM_RADIUS_M) continue;
    assemblePlace(places, i, distance(x, y), (points, color) => {
      faces += 1;
      builder.face(points, 0, colors[color * 3]!, colors[color * 3 + 1]!, colors[color * 3 + 2]!);
    });
  }
}

/** 이 구간에서 라이더가 지나는 도로까지의 거리(세부 단계)와 가장 가까운 도로의 높이. */
function nearRoad(world: BackdropWorld, level: number) {
  const last = world.road.length / 4 - 1;
  const step = world.roadLengthM / last;
  const samples: number[] = [];
  const first = Math.ceil((2 * level - 1) * world.segmentM / step);
  const end = Math.ceil((2 * level + 3) * world.segmentM / step) - 1;
  for (let i = first; i <= Math.max(first, end); i += 1) {
    const at = (world.loop ? ((i % last) + last) % last : Math.min(last, Math.max(0, i))) * 4;
    samples.push(world.road[at]!, world.road[at + 1]!, world.road[at + 2]!);
  }
  const nearest = (x: number, y: number) => {
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < samples.length; i += 3) {
      const gap = (samples[i]! - x) ** 2 + (samples[i + 1]! - y) ** 2;
      if (gap < best) {
        best = gap;
        at = i;
      }
    }
    return { gap: best, up: samples[at + 2]! };
  };
  return {
    distance: (x: number, y: number) => Math.sqrt(nearest(x, y).gap),
    up: (x: number, y: number) => nearest(x, y).up,
  };
}

function tree(builder: FaceBuilder, trees: Trees, i: number, distance: number) {
  const [x, y, z] = [trees.at[i * 3]!, trees.at[i * 3 + 1]!, trees.at[i * 3 + 2]!];
  const h = trees.height[i]!;
  const w = trees.width[i]!;
  const cb = trees.crownBase[i]!;
  const yaw = trees.yaw[i]!;
  const crown = h - cb;
  const jitter = (q: number, low: number, high: number) => {
    const phase = i * 0.61803 + q * 0.37;
    return low + (high - low) * (phase - Math.floor(phase));
  };
  const leaves = (dx: number, dy: number, dz: number, width: number, depth: number, height: number, shade: number, angle: number) =>
    builder.box(x + dx, y + dy, z + dz, width, depth, height, angle, toLinear(trees.color[i * 3]! / 255 * shade),
      toLinear(trees.color[i * 3 + 1]! / 255 * shade), toLinear(trees.color[i * 3 + 2]! / 255 * shade));
  if (distance < 110) {
    const trunk = trees.kind[i]! % 2 === 1 ? [0.478, 0.314, 0.22] as const : [0.373, 0.318, 0.271] as const;
    const size = 0.05 * h + 0.08;
    builder.box(x, y, z - 0.4, size, size, cb + crown * 0.4 + 0.4, yaw, toLinear(trunk[0]), toLinear(trunk[1]), toLinear(trunk[2]));
  }
  if (distance < 35) {
    for (let q = 0; q < 12; q += 1) {
      const angle = yaw + q * 2.4;
      const f = (q + 0.3) / 12;
      const profile = Math.sin(Math.PI * (q % 2 === 0 ? 0.25 + 0.6 * f : 0.18 + 0.74 * f));
      const radius = q < 11 ? w / 2 * 0.56 * profile : 0;
      const size = w * (0.5 - 0.16 * f) * jitter(q, 0.85, 1.15);
      leaves(radius * Math.cos(angle), radius * Math.sin(angle), cb + crown * f * 0.8, size, size * 0.92, crown * 0.24,
        (0.74 + 0.42 * f) * jitter(q + 5, 0.92, 1.08), yaw + q * 0.5);
    }
  } else if (distance < 110) {
    CROWN_ONE.forEach(([f, width, height], q) => {
      const angle = yaw + q * 2;
      leaves(w * 0.1 * Math.cos(angle), w * 0.1 * Math.sin(angle), cb + crown * f, w * width, w * width * 0.9, crown * height,
        0.78 + 0.12 * q, yaw + q * 0.4);
    });
  } else if (distance < 380) {
    const bottom = cb * 0.5;
    for (const [f, width, height, shade] of CROWN_TWO) {
      leaves(0, 0, bottom + (h - bottom) * f, w * width, w * width, (h - bottom) * height, shade, yaw);
    }
  } else leaves(0, 0, cb * 0.5, w * 0.88, w * 0.88, (h - cb * 0.5) * 0.96, 0.95, yaw);
}
