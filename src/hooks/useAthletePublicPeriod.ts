import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import type { Activity } from "@shared/types";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadActivityDiscovery } from "../services/activityDiscovery";
import { logClientError } from "../services/errorLogger";
import { getPublicAthleteRead, PUBLIC_ATHLETE_ACCESS_MS, removePublicAthleteRead, savePublicAthleteRead, useDeniedPublicActivities } from "../services/publicAthleteReadCache";

export function publicPeriodBounds(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00+09:00`), last = Date.parse(`${to}T00:00:00+09:00`);
  const valid = (day: string, time: number) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) && new Date(time + 32400000).toISOString().slice(0, 10) === day;
  return valid(from, start) && valid(to, last) && start <= last && last - start < 366 * 86400000 ? { start, end: last + 86400000 } : null;
}
type Result = { items: Activity[]; pageStartById: ReadonlyMap<string, string | null>; cursor: string | null; expiresAt: number; authorizedUntil: number; pages: number; status: "loading" | "partial" | "complete" | "error" | "restart" | "stale" | "limit" };
const empty = (): Result => ({ items: [], pageStartById: new Map(), cursor: null, expiresAt: 0, authorizedUntil: 0, pages: 0, status: "loading" });
/** One explicit page per action. No public activity payload or cursor is persisted. */
export function useAthletePublicPeriod(targetUid: string, from: string, to: string, enabled = true, global = false, accessRevision?: object | null, reuseAuthorized = true) {
  const services = useFirebaseServices(), auth = services.auth, sdkUser = auth.currentUser, app = auth.app;
  const signedInAt = sdkUser?.metadata?.lastSignInTime;
  const deniedActivities = useDeniedPublicActivities(services);
  const { user: hostUser } = useAuth();
  const approvedViewer = services.scope === "embedded" ? hostUser : undefined;
  const scope = `${targetUid}|${from}|${to}|${enabled}|${global}`, generation = useRef(0), busy = useRef(false);
  const cacheKey = JSON.stringify([targetUid, "period", scope, accessRevision]);
  const identity = useRef({ scope, services, sdkUser, signedInAt, app, accessRevision });
  const session = useRef<Result>(empty()), controller = useRef<AbortController | null>(null);
  const previousRead = useRef<Result | null>(null);
  const [state, setState] = useState<{ generation: number; result: Result }>();
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  if (identity.current.scope !== scope || identity.current.services !== services || identity.current.sdkUser !== sdkUser || identity.current.signedInAt !== signedInAt || identity.current.app !== app || identity.current.accessRevision !== accessRevision) {
    controller.current?.abort(); previousRead.current = null; identity.current = { scope, services, sdkUser, signedInAt, app, accessRevision }; generation.current++; busy.current = false; session.current = empty();
  }
  const clear = useCallback(() => {
    controller.current?.abort(); controller.current = null; previousRead.current = null; generation.current++; busy.current = false; session.current = empty();
    setState({ generation: generation.current, result: session.current });
  }, []);
  const invalidate = useCallback(() => {
    removePublicAthleteRead(services, cacheKey);
    clear(); session.current = { ...empty(), status: "stale" };
    setState({ generation: generation.current, result: session.current });
  }, [cacheKey, clear, services]);
  const read = useCallback(async (fresh = false) => {
    if (!enabled || (!fresh && busy.current) || document.visibilityState === "hidden") return;
    const user = auth.currentUser;
    const requestSignedInAt = user?.metadata?.lastSignInTime;
    if (approvedViewer !== undefined && (user !== approvedViewer || user?.isAnonymous)) return;
    const bounds = publicPeriodBounds(from, to);
    if (!global && !bounds) return;
    if (fresh) { removePublicAthleteRead(services, cacheKey); clear(); }
    const previous = session.current;
    if (previous.authorizedUntil && Date.now() >= previous.authorizedUntil) {
      invalidate(); return;
    }
    const seq = generation.current;
    const current = () => seq === generation.current && identity.current.services === services && auth.currentUser === user && user?.metadata?.lastSignInTime === requestSignedInAt && auth.app === app && identity.current.accessRevision === accessRevision;
    if (previous.cursor && Date.now() >= previous.expiresAt) {
      session.current = { ...empty(), status: "restart" }; setState({ generation: seq, result: session.current }); return;
    }
    const requestedAt = Date.now();
    const requestController = new AbortController(); controller.current = requestController;
    previousRead.current = previous;
    busy.current = true;
    session.current = { ...previous, status: "loading" }; setState({ generation: seq, result: session.current });
    const logFailure = (error: unknown) => logClientError("useAthletePublicPeriod.read", error,
      { targetUid, global, continuation: Boolean(previous.cursor) }, services, user, "", current);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const page = await Promise.race([loadActivityDiscovery(services, { scope: "athlete", targetUid, ...(global ? { order: "id_asc" as const } : { fromInclusive: bounds!.start, toExclusive: bounds!.end }), limit: 20, ...(previous.cursor ? { cursor: previous.cursor } : {}) }, requestController.signal, logFailure), new Promise<never>((_, reject) => { deadline = setTimeout(() => { reject(Error("request_timeout")); requestController.abort(); }, 15000); })]);
      if (!current()) return;
      if (page.nextCursor && page.nextCursor === previous.cursor) throw Error("invalid_activity_discovery");
      const items = new Map(previous.items.map(item => [item.id, item]));
      const pageStartById = new Map(previous.pageStartById);
      for (const item of page.items) {
        items.set(item.id, item);
        pageStartById.set(item.id, previous.cursor);
      }
      session.current = { items: [...items.values()], pageStartById, cursor: page.nextCursor, expiresAt: page.expiresAt, authorizedUntil: previous.authorizedUntil || requestedAt + PUBLIC_ATHLETE_ACCESS_MS, pages: previous.pages + 1, status: page.exhausted ? "complete" : global && previous.pages + 1 >= 10 ? "limit" : "partial" };
      if (reuseAuthorized) savePublicAthleteRead(services, cacheKey, session.current, Math.min(session.current.authorizedUntil, page.expiresAt));
    } catch (error) {
      const code = String((error as {code?: string})?.code ?? (error as Error)?.message ?? error);
      if (code !== "account_changed" && code !== "request_aborted" && (error as Error)?.name !== "AbortError")
        logFailure(error);
      if (!current()) return;
      const restart = /permission-denied|unauthenticated|not-found|failed-precondition|invalid-argument|account_changed|invalid_activity_discovery/.test(code);
      if (restart) removePublicAthleteRead(services, cacheKey);
      session.current = restart ? { ...empty(), status: "restart" } : { ...previous, status: "error" };
    } finally {
      clearTimeout(deadline);
      if (current()) { previousRead.current = null; busy.current = false; setState({ generation: seq, result: session.current }); }
    }
  }, [services, auth, app, scope, targetUid, from, to, enabled, global, cacheKey, clear, invalidate, approvedViewer, accessRevision, reuseAuthorized]);
  useEffect(() => {
    let currentUser = auth.currentUser;
    let currentSignedInAt = currentUser?.metadata?.lastSignInTime;
    const unsubscribe = onAuthStateChanged(auth, user => {
      if (currentUser === user && currentSignedInAt === user?.metadata?.lastSignInTime) return;
      currentUser = user; currentSignedInAt = user?.metadata?.lastSignInTime; clear(); void read();
    });
    const focus = () => {
      if (document.visibilityState === "hidden" || busy.current) return;
      const result = session.current;
      if (result.authorizedUntil && Date.now() >= Math.min(result.authorizedUntil, result.expiresAt)) invalidate();
      else if (!result.authorizedUntil && result.status === "loading" && enabled) {
        const retained = reuseAuthorized && getPublicAthleteRead<Result>(services, cacheKey);
        if (retained) {
          session.current = retained.value;
          setState({ generation: generation.current, result: retained.value });
        } else void read();
      } else setState({ generation: generation.current, result });
    };
    const visibility = () => {
      const foreground = document.visibilityState !== "hidden";
      setVisible(foreground);
      if (foreground) focus();
    };
    visibility();
    document.addEventListener("visibilitychange", visibility); window.addEventListener("focus", focus);
    return () => {
      unsubscribe(); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("focus", focus);
      if (previousRead.current) session.current = previousRead.current;
      controller.current?.abort(); controller.current = null; previousRead.current = null; generation.current++; busy.current = false;
    };
  }, [read, clear, invalidate, auth, sdkUser, signedInAt, enabled, reuseAuthorized, services, cacheKey]);
  useEffect(() => {
    if (!state?.result.authorizedUntil) return;
    // 승인 창이 끝나도 보이는 목록은 지우지 않는다(띄워 두면 30초 뒤 목록이 사라졌다).
    // 이어 받기 중인 요청은 무효화하고, 다음 사용자 조작에서 새 승인을 받도록 한다.
    const expire = () => { if (busy.current) invalidate(); };
    const timer = window.setTimeout(expire, Math.max(0, state.result.authorizedUntil - Date.now()));
    window.addEventListener("orider:activity-content-changed", invalidate);
    return () => { window.clearTimeout(timer); window.removeEventListener("orider:activity-content-changed", invalidate); };
  }, [state, invalidate]);
  const result = visible && state?.generation === generation.current ? state.result : empty();
  return { ...result, items: deniedActivities.size ? result.items.filter(item => !deniedActivities.has(item.id)) : result.items, generation: generation.current, valid: global || !!publicPeriodBounds(from, to), more: () => read(), refresh: () => read(true) };
}
