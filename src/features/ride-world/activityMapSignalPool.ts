import type { User } from "firebase/auth";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { watchWorldReadiness } from "./worldReadiness";
import { throttleWorldReports } from "./worldReportThrottle";
import { logClientError } from "../../services/errorLogger";
import { getRuntimeConfig, isEmulatorRuntime } from "../../services/runtimeConfig";

const productionEndpoint = "wss://world.orider.co.kr/activity-map-signals";

/**
 * 공개 활동 지도 신호의 월드 엔드포인트. 로컬 실험실은 데모 에뮬레이터, 운영은 런타임 설정
 * `worldActivityMapSignalsEnabled`(g1-web#4214)로만 켠다. 운영 월드는 로그인 회원만 받으므로 익명·비로그인은 Firestore 신호만 쓴다.
 */
export function activityMapWorldEndpoint(projectId: string | undefined, user: User | null): string | undefined {
  if (import.meta.env.DEV && import.meta.env.VITE_ORIDER_LOCAL_WORLD === "1" &&
      import.meta.env.VITE_ORIDER_LOCAL_ACTIVITY_MAP_REDIS === "1" && projectId === "demo-orider-lab") {
    return "ws://127.0.0.1:19487/activity-map-signals";
  }
  const config = getRuntimeConfig();
  // 운영 Firebase 프로젝트를 공유하는 스테이지는 운영 설정을 물려받아도 운영 월드에 붙지 않는다(#1931, useWorldEvent 와 같은 기준).
  const stage = config.appEnvironment === "stage" || config.deploymentProfile === "production-parity-stage" ||
    config.deploymentProfile === "bundled-development";
  if (projectId === "miranae-orider-g1" && !isEmulatorRuntime() && !stage && user && !user.isAnonymous &&
      config.worldActivityMapSignalsEnabled === true) {
    return productionEndpoint;
  }
}

/** denied: 월드는 붙었지만 이 리스너의 활동을 모두 거부했다 — 이미 받은 지도는 Firestore 로 권한을 다시 확인해야 한다. */
type Listener = (ready: boolean, failed: boolean, denied?: boolean) => void;
type Pool = ReturnType<typeof createPool>;
const pools = new WeakMap<FirebaseServices, Map<User | null, Pool>>();

export function subscribeActivityMapSignals(
  services: FirebaseServices, user: User | null, endpoint: string, ids: string[], listener: Listener,
): () => void {
  const accounts = pools.get(services) ?? new Map<User | null, Pool>();
  pools.set(services, accounts);
  const pool = accounts.get(user) ?? createPool(services, user, endpoint, () => accounts.delete(user));
  accounts.set(user, pool);
  return pool.subscribe(ids, listener);
}

function createPool(services: FirebaseServices, user: User | null, endpoint: string, onEmpty: () => void) {
  const listeners = new Map<Listener, Set<string>>();
  let subscribed: string[] = [];
  let sockets: WebSocket[] = [];
  let connected = false;
  let generation = 0;
  let backoff = 500;
  let baselineTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let scopeTimer: ReturnType<typeof setTimeout> | undefined;
  let available = false;
  // 월드가 권한 확인에서 거부한 활동(g1-web#4249). 연결 단위 상태라 다시 붙을 때마다 비우고 서버의 첫 프레임으로 다시 받는다.
  // 월드는 거부 활동도 구독에 남겨 신호마다 다시 확인하고, 허용되면 allowedActivityIds 로 알린다(g1-web#4262).
  // 거부된 동안 그 활동은 Firestore 신호로만 받는다.
  const denied = new Set<string>();
  // 4003(권한 없음)으로 닫힌 배치의 활동. 같은 범위로 다시 붙어도 거부되므로 범위가 바뀔 때까지 월드 구독에서 빼고,
  // 나머지 배치는 계속 다시 붙는다(#1938, #1961).
  const blocked = new Set<string>();
  const report = throttleWorldReports((source, error, context) => logClientError(source, error, context, services, user));
  let unwatch: (() => void) | undefined;

  // 월드가 실제로 전달하는 활동이 하나도 없는 리스너(전부 거부·차단)에는 준비 상태를 알리지 않는다(#1961).
  const covered = (ids: Iterable<string>) => [...ids].some(id => subscribed.includes(id) && !denied.has(id) && !blocked.has(id));
  function notify(ready: boolean, failed: boolean, activityIds?: string[]) {
    for (const [listener, ids] of listeners) {
      if (!activityIds || activityIds.some(id => ids.has(id))) {
        if (ready && !covered(ids)) listener(false, failed, true);
        else listener(ready, failed);
      }
    }
  }
  function disconnect() {
    generation++;
    connected = false;
    denied.clear();
    clearTimeout(baselineTimer);
    sockets.forEach(socket => socket.close());
    sockets = [];
  }
  function retry() {
    disconnect();
    notify(false, true);
    if (available) reconnectTimer = setTimeout(() => void connect(), backoff);
    backoff = Math.min(backoff * 2, 5000);
  }
  async function connect() {
    const worldIds = subscribed.filter(id => !blocked.has(id));
    if (!available || !worldIds.length || !listeners.size || services.auth.currentUser !== user) return;
    const sequence = ++generation;
    try {
      const token = await user?.getIdToken();
      // 운영 월드는 ID 토큰과 App Check 토큰을 함께 확인한다.
      const appCheck = endpoint === productionEndpoint ? await services.getAppCheckToken() : undefined;
      if (endpoint === productionEndpoint && !appCheck) throw new Error("Activity map App Check token unavailable");
      if (generation !== sequence || services.auth.currentUser !== user) return;
      const request = (activityIds: string[]) => JSON.stringify({ v: 1, type: "activity_map_subscribe", activityIds, token, ...(appCheck ? { appCheck } : {}) });
      const encoder = new TextEncoder();
      const batches: string[][] = [[]];
      for (const id of worldIds) {
        const batch = batches[batches.length - 1]!;
        if (batch.length === 100 || encoder.encode(request([...batch, id])).byteLength > 4096) batches.push([id]);
        else batch.push(id);
      }
      if (batches.some(batch => !batch.length || encoder.encode(request(batch)).byteLength > 4096)) {
        throw Error("activity map signal request too large");
      }
      const ready = new Set<WebSocket>();
      const lost = (phase: string, error: unknown) => {
        if (generation !== sequence) return;
        report("RideWorld.activityMapSignal", error, { phase });
        retry();
      };
      baselineTimer = setTimeout(() => lost("first-frame", new Error("Activity map signal timed out")), 6000);
      for (const batch of batches) {
        const socket = new WebSocket(endpoint);
        sockets.push(socket);
        socket.onopen = () => {
          try { socket.send(request(batch)); }
          catch (error) { lost("subscribe", error); }
        };
        socket.onerror = () => lost("transport", new Error("Activity map WebSocket failed"));
        socket.onclose = ({ code }) => {
          if (generation === sequence && code === 4003) batch.forEach(id => blocked.add(id));
          lost("close", new Error(`Activity map WebSocket closed (${code})`));
        };
        socket.onmessage = ({ data }) => {
          if (generation !== sequence || services.auth.currentUser !== user) return;
          try {
            const frame = JSON.parse(String(data)) as {
              v?: number; type?: string; activityId?: string; deniedActivityIds?: unknown; allowedActivityIds?: unknown;
            } | null;
            if (frame?.v !== 1 || frame.type !== "activity_map_signal" ||
                (frame.deniedActivityIds !== undefined && !Array.isArray(frame.deniedActivityIds)) ||
                (frame.allowedActivityIds !== undefined && !Array.isArray(frame.allowedActivityIds))) {
              lost("protocol", new Error("Invalid activity map signal frame")); return;
            }
            const deniedIds = (frame.deniedActivityIds ?? []) as unknown[];
            const allowedIds = (frame.allowedActivityIds ?? []) as unknown[];
            if ((frame.activityId !== undefined && !batch.includes(frame.activityId)) ||
                [...deniedIds, ...allowedIds].some(id => typeof id !== "string" || !batch.includes(id))) {
              lost("scope", new Error("Unexpected activity map signal scope")); return;
            }
            for (const id of deniedIds as string[]) denied.add(id);
            for (const id of allowedIds as string[]) denied.delete(id);
            ready.add(socket);
            if (ready.size !== batches.length) return;
            clearTimeout(baselineTimer);
            backoff = 500;
            // 붙은 뒤의 프레임은 바뀐 활동(없으면 뷰어 신호라 전체)과 새로 거부·허용된 활동의 리스너에만 알린다.
            const changed = connected && frame.activityId !== undefined
              ? [frame.activityId, ...deniedIds as string[], ...allowedIds as string[]] : undefined;
            connected = true;
            notify(true, false, changed);
          } catch (error) { lost("decode", error); }
        };
      }
    } catch (error) {
      if (generation === sequence) {
        report("RideWorld.activityMapSignal", error, { phase: "connect" });
        retry();
      }
    }
  }
  function scheduleScope() {
    if (scopeTimer !== undefined) return;
    scopeTimer = setTimeout(() => {
      scopeTimer = undefined;
      const ids = [...new Set([...listeners.values()].flatMap(values => [...values]))].sort();
      if (ids.length === subscribed.length && ids.every((id, index) => id === subscribed[index])) return;
      subscribed = ids;
      blocked.clear();
      clearTimeout(reconnectTimer);
      disconnect();
      notify(false, false);
      void connect();
    }, 25);
  }
  return {
    subscribe(ids: string[], listener: Listener) {
      listeners.set(listener, new Set(ids));
      unwatch ??= watchWorldReadiness(endpoint, ready => {
        available = ready;
        if (ready) void connect();
        else {
          clearTimeout(reconnectTimer);
          disconnect();
          notify(false, true);
        }
      }, report);
      if (connected && ids.every(id => subscribed.includes(id)) && covered(ids)) listener(true, false);
      scheduleScope();
      return () => {
        listeners.delete(listener);
        if (listeners.size) { scheduleScope(); return; }
        clearTimeout(scopeTimer);
        clearTimeout(reconnectTimer);
        unwatch?.();
        disconnect();
        onEmpty();
      };
    },
  };
}
