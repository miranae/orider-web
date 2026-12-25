import { logClientError } from "../../services/errorLogger";
import { watchWorldReadiness, type WorldErrorReporter } from "./worldReadiness";
import { throttleWorldReports } from "./worldReportThrottle";

const STABLE_CONNECTION_MS = 30_000;

/** 기본 경로는 호출자가 유지하며, 준비된 월드의 첫 유효 신호 뒤에만 가속 경로를 활성화한다. */
export function followWorldSignal(
  url: string,
  subscribe: () => Promise<unknown>,
  receive: (data: unknown) => boolean,
  disconnected: (code: number) => void,
  report: WorldErrorReporter = logClientError,
  expiresAt?: (request: unknown) => number,
): () => void {
  report = throttleWorldReports(report);
  let active = true, ready = false, denied = false, generation = 0, backoff = 500;
  let socket: WebSocket | undefined;
  let accepted = false;
  let acceptedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let initial: ReturnType<typeof setTimeout> | undefined;
  let renewal: ReturnType<typeof setTimeout> | undefined;
  function close() {
    generation++;
    clearTimeout(timer); clearTimeout(initial); clearTimeout(renewal);
    const previous = socket;
    socket = undefined;
    previous?.close();
  }
  function lost(code: number) {
    close();
    denied = code === 4003 || code === 4004;
    if (accepted || denied) disconnected(code);
    // 첫 신호 뒤 바로 닫히는 일이 되풀이되면 간격을 계속 늘린다. 한동안 유지된 연결만 간격을 되돌린다(g1-web#4248).
    if (accepted && Date.now() - acceptedAt >= STABLE_CONNECTION_MS) backoff = 500;
    accepted = false;
    if (active && ready && !denied) {
      timer = setTimeout(() => void open(), backoff);
      backoff = Math.min(backoff * 2, 5000);
    }
  }
  async function open() {
    if (!active || !ready || denied) return;
    const ticket = ++generation;
    try {
      const request = await subscribe();
      if (!active || ticket !== generation || !ready) return;
      const connection = new WebSocket(url);
      socket = connection;
      const expiration = expiresAt?.(request);
      if (expiration !== undefined) {
        renewal = setTimeout(() => lost(1013), Math.max(0, expiration - Date.now() - 20_000));
      }
      const failed = (phase: string, error: unknown) => {
        if (socket !== connection) return;
        report("RideWorld.signal", error, { endpoint: url, phase });
        lost(1013);
      };
      initial = setTimeout(() => failed("first-frame", new Error("World signal timed out")), 3000);
      connection.addEventListener("open", () => {
        if (socket !== connection) return;
        try { connection.send(JSON.stringify(request)); }
        catch (error) { failed("subscribe", error); }
      });
      connection.addEventListener("close", ({ code }) => {
        if (socket !== connection) return;
        // 4001 은 토큰 만료 뒤 다시 구독하라는 정상 신호다. 백그라운드 탭은 갱신 타이머를 놓칠 수 있어 연결이 성립했던 경우는 보고하지 않는다.
        if (!accepted || (code !== 1000 && code !== 4001)) {
          report("RideWorld.signalClosed", new Error("World signal socket closed"), {
            endpoint: url, code, visibility: document.visibilityState, online: navigator.onLine,
            connectedMs: accepted ? Date.now() - acceptedAt : null,
          });
        }
        // Background tabs can miss the renewal timer before the server expires the session.
        const expired = accepted && code === 4003 && expiration !== undefined && Date.now() >= expiration;
        lost(expired ? 1013 : code);
      });
      connection.addEventListener("error", () => failed("transport", new Error("World WebSocket error")));
      connection.addEventListener("message", ({ data }) => {
        if (socket !== connection) return;
        try {
          if (!receive(JSON.parse(String(data)))) {
            failed("validate", new Error("Invalid World signal frame"));
            return;
          }
          clearTimeout(initial);
          if (!accepted) acceptedAt = Date.now();
          accepted = true;
        } catch (error) {
          failed("decode", error);
        }
      });
    } catch (error) {
      if (active && ticket === generation) {
        report("RideWorld.signal", error, { endpoint: url, phase: "connect" });
        lost(1013);
      }
    }
  }
  const unwatch = watchWorldReadiness(url, available => {
    ready = available;
    if (available) void open();
    else if (!denied) lost(1013);
  }, report);
  return () => { active = false; unwatch(); close(); };
}
