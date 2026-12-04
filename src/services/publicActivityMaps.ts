import { decodeTrack, encodePolyline } from "../utils/polyline";
import { withActivityMapDeadline } from "./activityMapDeadline";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { isFunctionsGatewayRuntime, getRuntimeConfig, isEmulatorRuntime } from "./runtimeConfig";
export interface PublicActivityMap { activityId: string; revision: string; mapPreview: { encodedPolyline: string | null; encodedPolylineParts?: string[]; imageUrl: string | null; squareImageUrl?: string | null }; contentRevision?: number | null; contentSelectedRevision?: number | null }
/** 분리된 공개 지도는 총 200점 이하의 정규 인코딩만 소비한다. */
export function decodePublicMapPolylineParts(value: unknown): [number, number][][] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100 || value.some(part =>
    typeof part !== "string" || !part || part.length > 32768 || !/^[?-~]+$/u.test(part))) return null;
  const parts = value as string[];
  const points = parts.map(part => decodeTrack(part, 201));
  if (points.some((part, index) => part.length < 2 || part.length > 200 || part.some(([lat, lon]) =>
    !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) || encodePolyline(part) !== parts[index]) ||
    points.reduce((sum, part) => sum + part.length, 0) > 200) return null;
  return points;
}
function multipartImageUrl(value: unknown, marker: "parts" | "sq-parts"): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const suffix = new RegExp(`\\.route-v2-${marker}-[0-9a-f]{16}\\.webp$`);
    return url.hostname === "firebasestorage.googleapis.com" && suffix.test(url.pathname) ? value : null;
  } catch { return null; }
}
type Pending = { resolve: (value: PublicActivityMap | null) => void; reject: (reason: unknown) => void };
type QueuedMap = Pending & { consumers: Set<AbortSignal | undefined>; lifetime: AbortController };
const BURST_REQUESTS = 10;
const BURST_WINDOW_MS = 10_000;
type Session = { viewer: FirebaseServices["auth"]["currentUser"]; requests: Map<string, { promise: Promise<PublicActivityMap | null>; pending: QueuedMap }>; queue: Map<string, QueuedMap>; starts: number[]; retryAt: number; scheduled: boolean };
const sessions = new WeakMap<object, Session>(), connected = new WeakSet<object>();
/** In-flight only; no payload cache survives a completed request or identity change. */
export function loadPublicActivityMap(services: FirebaseServices, activityId: string, signal?: AbortSignal): Promise<PublicActivityMap | null> {
  const viewer = services.auth.currentUser; let session = sessions.get(services);
  if (!session || session.viewer !== viewer) { session = { viewer, requests: new Map(), queue: new Map(), starts: [], retryAt: 0, scheduled: false }; sessions.set(services, session); }
  const scope = session;
  if (!activityId || activityId.includes("/")) return Promise.reject(Error("invalid_activity"));
  if (signal?.aborted) return Promise.reject(Error("map_request_cancelled"));
  const existing = scope.requests.get(activityId);
  const addConsumer = (pending: QueuedMap) => {
    if (pending.consumers.has(signal)) return;
    pending.consumers.add(signal);
    signal?.addEventListener("abort", () => {
      pending.consumers.delete(signal);
      if (pending.consumers.size === 0 && scope.requests.get(activityId)?.pending === pending) {
        scope.queue.delete(activityId);
        scope.requests.delete(activityId);
        pending.lifetime.abort();
        pending.reject(Error("map_request_cancelled"));
      }
    }, { once: true, signal: pending.lifetime.signal });
  };
  if (existing) { addConsumer(existing.pending); return existing.promise; }
  let pending!: QueuedMap;
  const promise = new Promise<PublicActivityMap | null>((resolve, reject) => {
    pending = { resolve, reject, consumers: new Set(), lifetime: new AbortController() };
  });
  scope.requests.set(activityId, { pending, promise });
  scope.queue.set(activityId, pending);
  addConsumer(pending);
  if (!scope.scheduled) { scope.scheduled = true; setTimeout(() => { void drain(); }, 16); }
  async function drain() {
    while (scope.queue.size > 0) {
      const now = Date.now();
      scope.starts = scope.starts.filter(start => now - start < BURST_WINDOW_MS);
      const nextStart = Math.max(scope.retryAt, scope.starts.length >= BURST_REQUESTS ? scope.starts[0]! + BURST_WINDOW_MS : 0);
      if (nextStart > now) {
        await new Promise(resolve => setTimeout(resolve, nextStart - now));
        continue;
      }
      const batch: [string, QueuedMap][] = [];
      for (const [id, pending] of scope.queue) {
        scope.queue.delete(id);
        batch.push([id, pending]);
        if (batch.length === 20) break;
      }
      let ids: string[] = [];
      try {
        const { data } = await withActivityMapDeadline(async assertLive => {
        const current = () => { assertLive(); if (services.auth.currentUser !== viewer) throw Error("account_changed"); };
        current(); await services.ensureAppCheckReady(); current();
        ids = batch.filter(([, pending]) => pending.consumers.size > 0).map(([id]) => id);
        if (!ids.length) return { data: { items: [] } };
        const functions = isFunctionsGatewayRuntime(getRuntimeConfig()) ? services.functions : getFunctions(services.functions.app, "asia-northeast3");
        if (isEmulatorRuntime() && !connected.has(functions)) { connectFunctionsEmulator(functions, "localhost", Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001)); connected.add(functions); }
        scope.starts.push(Date.now());
        const result = await httpsCallable<object, { items: (PublicActivityMap | { activityId: string; unavailable: true })[] }>(functions, "getActivityPublicMaps", { timeout: 10000 })({ activityIds: ids }); current();
        return result;
        });
        if (!data || !Array.isArray(data.items) || data.items.length !== ids.length || new Set(data.items.map(item => item.activityId)).size !== ids.length || data.items.some(item => !ids.includes(item.activityId))) throw Error("invalid_public_maps");
        for (const item of data.items) {
          if (!("unavailable" in item) && (typeof item.revision !== "string" || !item.revision || !item.mapPreview || ![item.mapPreview.encodedPolyline, item.mapPreview.imageUrl].every(value => value === null || typeof value === "string"))) throw Error("invalid_public_maps");
          if (!("unavailable" in item) && item.mapPreview.imageUrl) {
            const url = new URL(item.mapPreview.imageUrl);
            if (url.protocol !== "https:" || url.username || url.password) throw Error("invalid_public_maps");
          }
          if (!("unavailable" in item) && item.mapPreview.encodedPolylineParts !== undefined) {
            const parts = item.mapPreview.encodedPolylineParts;
            if (item.mapPreview.encodedPolyline !== null || !decodePublicMapPolylineParts(parts)) throw Error("invalid_public_maps");
            // 조각 모양의 정본만 전달한다. 렌더러가 소유자, 버킷, 리비전과 경로 해시를 확인한다.
            item.mapPreview = { ...item.mapPreview,
              imageUrl: multipartImageUrl(item.mapPreview.imageUrl, "parts"),
              squareImageUrl: multipartImageUrl(item.mapPreview.squareImageUrl, "sq-parts") };
          }
          // 정사각 정본(squareImageUrl)은 부가 필드다. 구버전 서버엔 없고, 형식이 이상하면 이 값만 버린다 —
          // 부가 필드 하나 때문에 같은 배치의 기존 지도까지 실패시키지 않는다(카드는 실시간 지도로 대체된다).
          if (!("unavailable" in item) && item.mapPreview.squareImageUrl != null) {
            let usable = false;
            try {
              const url = typeof item.mapPreview.squareImageUrl === "string" ? new URL(item.mapPreview.squareImageUrl) : null;
              usable = !!url && url.protocol === "https:" && !url.username && !url.password;
            } catch { usable = false; }
            if (!usable) item.mapPreview = { ...item.mapPreview, squareImageUrl: null };
          }
          if (!("unavailable" in item) && (item.contentRevision !== undefined || item.contentSelectedRevision !== undefined)) {
            const head = item.contentRevision, selected = item.contentSelectedRevision;
            const legacy = head === null && selected === null;
            if (!legacy && (!Number.isSafeInteger(head) || !Number.isSafeInteger(selected)
              || (head as number) < 0 || (selected as number) < 0 || (selected as number) > (head as number))) throw Error("invalid_public_maps");
          }
        }
        for (const [id, pending] of batch) {
          if (!pending.consumers.size) continue;
          const item = data.items.find(item => item.activityId === id)!;
          pending.resolve("unavailable" in item ? null : {
            activityId: item.activityId,
            revision: item.revision,
            mapPreview: item.mapPreview,
            contentRevision: item.contentRevision,
            contentSelectedRevision: item.contentSelectedRevision,
          });
        }
      } catch (error) {
        const failure = error as { code?: string; details?: { retryAfterSeconds?: unknown } } | null;
        if (failure?.code === "functions/resource-exhausted") {
          const seconds = failure.details?.retryAfterSeconds;
          const delay = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : BURST_WINDOW_MS;
          scope.retryAt = Date.now() + Math.min(delay, 3_600_000);
        }
        batch.forEach(([, pending]) => pending.reject(error));
      }
      finally {
        for (const [id, pending] of batch) {
          pending.lifetime.abort();
          if (scope.requests.get(id)?.pending === pending) scope.requests.delete(id);
        }
      }
    }
    scope.scheduled = false;
  }
  return promise;
}
