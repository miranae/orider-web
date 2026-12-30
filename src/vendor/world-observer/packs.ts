/**
 * 3D 관전에 쓰는 에셋 팩. 내려받기는 횟수가 제한되므로 ZIP 을 sha256 이름으로 캐시한다.
 * 목록·내려받기 주소·fetch·캐시는 호스트가 넣는다. 서명 주소는 오류에도 남기지 않는다.
 */
import { z } from "zod";
import type { ObserverAssets } from "./types";

const CACHE_NAME = "orider-observer-packs-v1";
const CATALOG_MS = 5 * 60_000;
const TIMEOUT_MS = 60_000;
const MEMORY_BYTES = 32 * 1024 * 1024;

/** 팩 저장소. 읽기·지우기가 실패하면 없는 것으로 본다. */
export interface PackCache {
  get(sha256: string): Promise<ArrayBuffer | null>;
  put(sha256: string, data: ArrayBuffer): Promise<void>;
  delete(sha256: string): Promise<void>;
  keys(): Promise<string[]>;
}
export interface ObserverPackEnv {
  /** 팩 목록 전체(배경·라이더·자전거). `{version: 2, packs}` */
  listPacks(): Promise<unknown>;
  /** `{url, bytes, sha256}` */
  downloadUrl(packId: string, version: number): Promise<unknown>;
  fetch: typeof fetch;
  cache: PackCache | null;
  timeoutMs?: number;
}
export interface ObserverPackRequest {
  /** 지금 로그인한 계정을 구분하는 값. 목록·실패 기록·메모리를 계정끼리 나눠 갖지 않는다. */
  userKey: string;
  backdropAssetId: string;
  /** 쓸 라이더·자전거 팩과 그 안의 파일 */
  rider: { packId: string; file: string };
  bike: { packId: string; file: string };
}
export interface PlannedFile { role: keyof ObserverAssets; packId: string; version: number; bytes: number; sha256: string; file: string; fileSha256: string }
export interface ObserverPlan { userKey: string; files: PlannedFile[]; bytes: number; attribution: string }

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const assetSchema = z.object({id: z.string(), kind: z.string().optional(), license: z.string().optional(),
  lods: z.array(z.object({level: z.number(), file: z.string(), bytes: z.number(), sha256: sha})).optional()});
const packSchema = z.object({id: z.string(), version: z.number().int(), bytes: z.number().int().positive(), sha256: sha,
  assets: z.array(z.unknown()).optional()});
const catalogSchema = z.object({version: z.literal(2), packs: z.array(z.unknown())});
const downloadSchema = z.object({url: z.string().url().or(z.string().startsWith("/")), bytes: z.number(), sha256: sha});

/** 브라우저 Cache API 저장소. 저장 공간을 열 수 없으면 모든 호출이 실패한다(없는 것으로 처리된다). */
export function cacheStorageCache(storage: CacheStorage, origin: string): PackCache {
  const prefix = `${origin}/__observer-pack/`;
  const open = () => storage.open(CACHE_NAME);
  return {
    get: async sha256 => await (await (await open()).match(prefix + sha256))?.arrayBuffer() ?? null,
    put: async (sha256, data) => (await open()).put(prefix + sha256, new Response(data.slice(0))),
    delete: async sha256 => void await (await open()).delete(prefix + sha256),
    keys: async () => (await (await open()).keys()).flatMap(r => r.url.startsWith(prefix) ? [r.url.slice(prefix.length)] : []),
  };
}

type Pack = Omit<z.infer<typeof packSchema>, "assets"> & {assets: z.infer<typeof assetSchema>[]};
const catalogs = new Map<string, {at: number; packs: Pack[]}>();
/** 받는 중인 목록. 목록 조회는 횟수가 제한된다. */
const listing = new Map<string, Promise<Pack[]>>();
/** 아래 셋은 `계정:sha256` 으로 찾는다. */
const inFlight = new Map<string, Promise<ArrayBuffer>>();
const failures = new Map<string, Error>();
const memory = new Map<string, ArrayBuffer>();
const keyOf = (userKey: string, sha256: string) => `${userKey}:${sha256}`;

/** 로그아웃이나 시험에서 메모리에 둔 것을 모두 버린다. */
export function resetObserverPacks() {
  catalogs.clear();
  listing.clear();
  inFlight.clear();
  failures.clear();
  memory.clear();
}

function remember(key: string, data: ArrayBuffer) {
  if (data.byteLength > MEMORY_BYTES) return;
  memory.set(key, data);
  let size = [...memory.values()].reduce((sum, item) => sum + item.byteLength, 0);
  for (const [oldest, item] of memory) {
    if (size <= MEMORY_BYTES) break;
    memory.delete(oldest);
    size -= item.byteLength;
  }
}

function catalogFor(env: ObserverPackEnv, userKey: string): Promise<Pack[]> {
  const cached = catalogs.get(userKey);
  if (cached && Date.now() - cached.at < CATALOG_MS) return Promise.resolve(cached.packs);
  let running = listing.get(userKey);
  if (!running) listing.set(userKey, running = readCatalog(env, userKey).finally(() => listing.delete(userKey)));
  return running;
}

async function readCatalog(env: ObserverPackEnv, userKey: string): Promise<Pack[]> {
  const catalog = catalogSchema.parse(await env.listPacks());
  // 모르는 모양의 팩 하나 때문에 전체를 버리지 않는다.
  const packs = catalog.packs.flatMap(raw => {
    const pack = packSchema.safeParse(raw);
    if (!pack.success) return [];
    const assets = (pack.data.assets ?? []).flatMap(a => { const asset = assetSchema.safeParse(a); return asset.success ? [asset.data] : []; });
    return [{...pack.data, assets}];
  });
  catalogs.set(userKey, {at: Date.now(), packs});
  // 목록에서 빠진 옛 팩은 지운다. 빈 목록은 믿지 않는다.
  if (packs.length && env.cache) {
    const listed = new Set(packs.map(p => p.sha256));
    for (const stored of await env.cache.keys().catch(() => [])) {
      if (!listed.has(stored)) await env.cache.delete(stored).catch(() => {});
    }
  }
  return packs;
}

/** 이 코스에서 3D 를 제공할 수 없으면 null. */
export async function planObserverPacks(env: ObserverPackEnv, request: ObserverPackRequest): Promise<ObserverPlan | null> {
  const {userKey, backdropAssetId, rider, bike} = request;
  const packs = await catalogFor(env, userKey);
  const planned = (role: PlannedFile["role"], pack: Pack | undefined, pick: (lod: {level: number; file: string}) => boolean, id?: string): PlannedFile | null => {
    for (const asset of pack?.assets ?? []) {
      if (id && asset.id !== id) continue;
      const lod = asset.lods?.find(pick);
      if (lod) return {role, packId: pack!.id, version: pack!.version, bytes: pack!.bytes, sha256: pack!.sha256, file: lod.file, fileSha256: lod.sha256};
    }
    return null;
  };
  const backdropPack = packs.find(p => p.assets.some(a => a.id === backdropAssetId && a.kind === "backdrop"));
  const files = [
    planned("backdrop", backdropPack, lod => lod.level === 0, backdropAssetId),
    planned("rider", packs.find(p => p.id === rider.packId), lod => lod.file === rider.file),
    planned("bike", packs.find(p => p.id === bike.packId), lod => lod.file === bike.file),
  ];
  if (files.some(f => !f)) return null;
  return {userKey, files: files as PlannedFile[], bytes: files.reduce((sum, f) => sum + f!.bytes, 0),
    attribution: backdropPack!.assets.find(a => a.id === backdropAssetId)?.license ?? ""};
}

const hex = async (data: BufferSource) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(b => b.toString(16).padStart(2, "0")).join("");

/** 메모리에도 저장소에도 없는 팩의 크기 합. */
export async function pendingPackBytes(env: ObserverPackEnv, plan: ObserverPlan) {
  let bytes = 0;
  for (const file of plan.files) {
    if (!memory.has(keyOf(plan.userKey, file.sha256)) && !await env.cache?.get(file.sha256).catch(() => null)) bytes += file.bytes;
  }
  return bytes;
}

async function download(env: ObserverPackEnv, file: PlannedFile, key: string, onBytes: (count: number) => void): Promise<ArrayBuffer> {
  const raw = await env.downloadUrl(file.packId, file.version).catch(() => { throw new Error("observer-pack/url"); });
  const reply = downloadSchema.parse(raw);
  // 주소를 받은 뒤의 실패는 다시 해도 같고 횟수만 쓰므로 기억한다. 통신 실패·시간 초과·서버 오류는 다시 할 수 있다.
  const fail = (code: string) => {
    const error = new Error(`observer-pack/${code}`);
    failures.set(key, error);
    return error;
  };
  if (reply.sha256 !== file.sha256 || reply.bytes !== file.bytes) throw fail("catalog-mismatch");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.timeoutMs ?? TIMEOUT_MS);
  // 원래 오류에는 서명 주소가 들어 있을 수 있어 코드만 남긴다.
  const network = () => { throw new Error(controller.signal.aborted ? "observer-pack/timeout" : "observer-pack/network"); };
  try {
    // 호스트가 window.fetch 를 그대로 넣어도 되게, env 에 묶지 않고 부른다.
    const {fetch: request} = env;
    const response = await request(reply.url, {signal: controller.signal}).catch(network);
    if (!response.ok) {
      const temporary = response.status >= 500 || response.status === 408 || response.status === 429;
      throw temporary ? new Error(`observer-pack/http-${response.status}`) : fail(`http-${response.status}`);
    }
    let data: ArrayBuffer;
    const reader = response.body?.getReader();
    if (reader) {
      const bytes = new Uint8Array(file.bytes);
      let length = 0;
      for (;;) {
        const {value, done} = await reader.read().catch(network);
        if (done) break;
        if (length + value.length > file.bytes) { await reader.cancel(); throw fail("size"); }
        bytes.set(value, length);
        length += value.length;
        onBytes(value.length);
      }
      if (length !== file.bytes) throw fail("size");
      data = bytes.buffer;
    } else {
      data = await response.arrayBuffer().catch(network);
      onBytes(data.byteLength);
    }
    if (data.byteLength !== file.bytes || await hex(data) !== file.sha256) throw fail("hash");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function readPack(env: ObserverPackEnv, file: PlannedFile, key: string, onBytes: (count: number) => void): Promise<ArrayBuffer> {
  const hit = memory.get(key) ?? await env.cache?.get(file.sha256).catch(() => null);
  if (hit) {
    if (hit.byteLength === file.bytes && await hex(hit) === file.sha256) { onBytes(hit.byteLength); return hit; }
    memory.delete(key);
    await env.cache?.delete(file.sha256).catch(() => {});
  }
  const data = await download(env, file, key, onBytes);
  // 저장소가 없거나 모자라면 이 화면 동안 메모리에 둔다.
  const stored = env.cache ? await env.cache.put(file.sha256, data).then(() => true, () => false) : false;
  if (!stored) remember(key, data);
  return data;
}

/** 같은 팩을 동시에 요청하면 한 번만 받는다. */
function sharedPack(env: ObserverPackEnv, file: PlannedFile, userKey: string, onBytes: (count: number) => void) {
  const key = keyOf(userKey, file.sha256);
  const failed = failures.get(key);
  if (failed) return Promise.reject(failed);
  const running = inFlight.get(key);
  if (running) return running.then(data => { onBytes(data.byteLength); return data; });
  const started = readPack(env, file, key, onBytes).finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

/** 팩 ZIP 에서 파일 하나를 꺼내 해시를 확인한다. */
async function extract(zipData: ArrayBuffer, file: {file: string; fileSha256: string}) {
  const {default: JSZip} = await import("jszip");
  const entry = (await JSZip.loadAsync(zipData)).file(file.file);
  if (!entry) throw new Error("observer-pack/entry");
  const data = await entry.async("arraybuffer");
  if (await hex(data) !== file.fileSha256) throw new Error("observer-pack/entry-hash");
  return data;
}

/** 게시 목록의 `packId` 팩에서 에셋 하나의 `level` 파일을 받는다. */
export async function loadPackFile(env: ObserverPackEnv, userKey: string, {packId, assetId, level}: {packId: string; assetId: string; level: number}) {
  const pack = (await catalogFor(env, userKey)).find(p => p.id === packId);
  const lod = pack?.assets.find(a => a.id === assetId)?.lods?.find(l => l.level === level);
  if (!pack || !lod) throw new Error("observer-pack/unlisted");
  const file: PlannedFile = {role: "rider", packId, version: pack.version, bytes: pack.bytes, sha256: pack.sha256, file: lod.file, fileSha256: lod.sha256};
  return extract(await sharedPack(env, file, userKey, () => {}), file);
}

export async function loadObserverPacks(env: ObserverPackEnv, plan: ObserverPlan, onProgress: (ratio: number) => void = () => {}): Promise<ObserverAssets> {
  const assets = {} as ObserverAssets;
  let received = 0;
  for (const file of plan.files) {
    assets[file.role] = await extract(await sharedPack(env, file, plan.userKey, count => {
      received += count;
      onProgress(Math.min(1, received / plan.bytes));
    }), file);
  }
  return assets;
}
