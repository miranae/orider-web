import type { User } from "firebase/auth";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { watchWorldReadiness, type WorldErrorReporter } from "./worldReadiness";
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
type Listener = (ready: boolean, failed: boolean, denied?: boolean, changed?: boolean, fullyAllowed?: boolean) => void;
type Pool = ReturnType<typeof createPool>;
const pools = new WeakMap<FirebaseServices, Map<User | null, Pool>>();

export function subscribeActivityMapSignals(
  services: FirebaseServices, user: User | null, endpoint: string, ids: string[], listener: Listener, reportFullCoverage = false,
): () => void {
  if (!ids.length) return () => {};
  const accounts = pools.get(services) ?? new Map<User | null, Pool>();
  pools.set(services, accounts);
  const pool = accounts.get(user) ?? createPool(services, user, endpoint, () => accounts.delete(user));
  accounts.set(user, pool);
  return pool.subscribe(ids, listener, reportFullCoverage);
}

type BatchUpdate = {
  ready: boolean;
  failed: boolean;
  blockedAll?: boolean;
  deniedIds?: Set<string>;
  changedIds?: string[];
  changed?: boolean;
};

const MAX_BATCH_GROUPS = 12;

function createPool(services: FirebaseServices, user: User | null, endpoint: string, onEmpty: () => void) {
  const listeners = new Map<Listener, { ids: Set<string>; reportFullCoverage: boolean }>();
  const batches = new Set<{
    ids: string[];
    connection: ReturnType<typeof createBatch>;
    update: BatchUpdate;
  }>();
  const report = throttleWorldReports((source, error, context) => logClientError(source, error, context, services, user));
  let available = false;
  let scopeTimer: ReturnType<typeof setTimeout> | undefined;
  let unwatch: (() => void) | undefined;

  function admission(ids: Set<string>) {
    let covered = 0;
    let pending = false;
    let explicitlyDenied = false;
    for (const id of ids) {
      const batch = Array.from(batches).find(item => item.ids.includes(id));
      const denied = batch?.update.deniedIds?.has(id);
      if (denied) explicitlyDenied = true;
      if (!batch?.update.ready && !batch?.update.blockedAll) {
        pending = true;
        continue;
      }
      if (!denied && !batch.update.blockedAll) covered++;
    }
    if (pending) return explicitlyDenied ? "pending-denial" : "pending";
    return covered === ids.size ? "allowed" : covered > 0 ? "partial" : "denied";
  }

  function notifyAdmission(listener: Listener, ids: Set<string>, reportFullCoverage: boolean, changed?: boolean) {
    const access = admission(ids);
    if (access === "pending-denial" && reportFullCoverage) listener(false, false, true, changed, false);
    if (access === "pending" || access === "pending-denial") return;
    const admitted = access !== "denied";
    if (reportFullCoverage) listener(admitted, false, admitted ? undefined : true, changed, access === "allowed");
    else if (changed) listener(admitted, false, admitted ? undefined : true, true);
    else if (admitted) listener(true, false);
    else listener(false, false, true);
  }

  function publish(source: string[], update: BatchUpdate) {
    const affected = update.changedIds ?? source;
    for (const [listener, { ids, reportFullCoverage }] of listeners) {
      if (!affected.some(id => ids.has(id))) continue;
      if (update.failed) {
        // A 4003 can reject the token or any one activity in the batch. Only
        // an activity-level denial frame identifies which cached data to discard.
        listener(false, true);
        continue;
      }
      notifyAdmission(listener, ids, reportFullCoverage, update.changed);
    }
  }

  function scheduleScope() {
    if (scopeTimer !== undefined) return;
    scopeTimer = setTimeout(() => {
      scopeTimer = undefined;
      const desired = new Set([...listeners.values()].flatMap(({ ids }) => [...ids]));
      for (const batch of batches) {
        if (batch.ids.some(id => desired.has(id))) continue;
        batch.connection.stop();
        batches.delete(batch);
      }
      const subscribed = new Set([...batches].flatMap(batch => batch.ids));
      if ([...desired].every(id => subscribed.has(id))) return;
      // The protocol accepts one immutable subscription per socket. Add a batch for new
      // IDs without interrupting existing signals, and only compact unusually large pools.
      const compact = batches.size >= MAX_BATCH_GROUPS;
      for (const batch of batches) {
        if (!batch.update.blockedAll && !compact) continue;
        if (compact && batch.update.ready) publish(batch.ids, { ready: false, failed: true });
        batch.connection.stop();
        batches.delete(batch);
        batch.ids.forEach(id => subscribed.delete(id));
      }
      const ids = [...desired].filter(id => !subscribed.has(id)).sort();
      const batch = {
        ids,
        update: { ready: false, failed: false } as BatchUpdate,
        connection: createBatch(services, user, endpoint, ids, report, update => {
          batch.update = update;
          publish(ids, update);
        }),
      };
      batches.add(batch);
      if (available) batch.connection.setAvailable(true);
    }, 25);
  }

  return {
    subscribe(ids: string[], listener: Listener, reportFullCoverage: boolean) {
      const targets = new Set(ids);
      listeners.set(listener, { ids: targets, reportFullCoverage });
      unwatch ??= watchWorldReadiness(endpoint, ready => {
        available = ready;
        for (const batch of batches) batch.connection.setAvailable(ready);
      }, report);
      notifyAdmission(listener, targets, reportFullCoverage);
      scheduleScope();
      return () => {
        listeners.delete(listener);
        if (listeners.size) { scheduleScope(); return; }
        clearTimeout(scopeTimer);
        unwatch?.();
        for (const batch of batches) batch.connection.stop();
        onEmpty();
      };
    },
  };
}

function createBatch(
  services: FirebaseServices, user: User | null, endpoint: string, ids: string[],
  report: WorldErrorReporter, notify: (update: BatchUpdate) => void,
) {
  let sockets: WebSocket[] = [];
  let connected = false;
  let generation = 0;
  let backoff = 500;
  let baselineTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let available = false;
  // World reports denied IDs on baseline and may later allow them without a reconnect.
  const denied = new Set<string>();
  // A socket closed with 4003 is retried only when its subscription scope changes.
  const blocked = new Set<string>();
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
    notify({ ready: false, failed: true, blockedAll: blocked.size === ids.length });
    if (available && blocked.size < ids.length) reconnectTimer = setTimeout(() => void connect(), backoff);
    backoff = Math.min(backoff * 2, 5000);
  }
  async function connect() {
    const worldIds = ids.filter(id => !blocked.has(id));
    if (!available || !worldIds.length || services.auth.currentUser !== user) return;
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
            if (ready.size !== batches.length) {
              if (deniedIds.length) {
                notify({ ready: false, failed: false, deniedIds: new Set(denied), changedIds: deniedIds as string[] });
              }
              return;
            }
            clearTimeout(baselineTimer);
            backoff = 500;
            // 붙은 뒤의 프레임은 바뀐 활동(없으면 뷰어 신호라 전체)과 새로 거부·허용된 활동의 리스너에만 알린다.
            const changed = connected;
            const changedIds = changed && frame.activityId !== undefined
              ? [frame.activityId, ...deniedIds as string[], ...allowedIds as string[]] : undefined;
            connected = true;
            notify({ ready: true, failed: false, deniedIds: new Set([...denied, ...blocked]), changed, changedIds });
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
  return {
    setAvailable(ready: boolean) {
      available = ready;
      if (ready) void connect();
      else {
        clearTimeout(reconnectTimer);
        disconnect();
        notify({ ready: false, failed: true, blockedAll: blocked.size === ids.length });
      }
    },
    stop() {
      available = false;
      clearTimeout(reconnectTimer);
      disconnect();
    },
  };
}
