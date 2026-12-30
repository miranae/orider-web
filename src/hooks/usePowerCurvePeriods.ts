import { useEffect, useRef, useState } from "react";
import type { PowerCurvePeriodsRequest, PowerCurvePeriodsResponse } from "@shared/types/power-curve-periods";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadPowerCurvePeriods, PowerCurveWait, validPowerCurvePeriodsRequest } from "../services/powerCurvePeriods";
import { logClientError } from "../services/errorLogger";
export interface PowerCurvePeriodsSelection { request: PowerCurvePeriodsRequest; requestId: number }
export function usePowerCurvePeriods(ownerUid: string | null | undefined, selection: PowerCurvePeriodsSelection | null, callableEnabled = false) {
  const { user } = useAuth();
  const services = useFirebaseServices();
  const session = services.auth.currentUser;
  const owner = !!user && !user.isAnonymous && user.uid === ownerUid && !!session && session.uid === ownerUid && !session.isAnonymous;
  const valid = !!selection && validPowerCurvePeriodsRequest(selection.request);
  const key = owner && valid && callableEnabled ? JSON.stringify([ownerUid, selection]) : null;
  const generation = useRef(0);
  const identity = useRef({ key, services, session });
  if (identity.current.key !== key || identity.current.services !== services || identity.current.session !== session) {
    identity.current = { key, services, session }; generation.current++;
  }
  const [result, setResult] = useState<{ key: string; services: typeof services; generation: number; response: PowerCurvePeriodsResponse | null; error: boolean } | null>(null);
  useEffect(() => {
    if (!key || !ownerUid || !selection) return;
    const current = ++generation.current;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const live = () => active && generation.current === current && services.auth.currentUser === session;
    const load = async (canRetryServer: boolean, canWaitLocally: boolean) => {
      if (!live()) return;
      try {
        const response = await loadPowerCurvePeriods(services, ownerUid, selection.request);
        if (live()) setResult({ key, services, generation: current, response, error: false });
      } catch (error) {
        if (!live()) return;
        // 로컬 대기는 서버를 호출하지 않는다. 각 서버 시도 전에 한 번씩만 기다린다.
        if (error instanceof PowerCurveWait && canWaitLocally) {
          timer = setTimeout(() => void load(canRetryServer, false), error.delayMs);
          return;
        }
        logClientError("powerCurvePeriods.request", error, { periodCount: selection.request.periods.length });
        // 다른 탭에서도 같은 한도를 쓴다. 서버가 명시한 짧은 제한만 한 번 재시도한다.
        const failure = error as { code?: string; details?: { windowSeconds?: unknown; retryAfterSeconds?: unknown } } | null;
        const seconds = failure?.code === "functions/resource-exhausted" && failure.details?.windowSeconds === 10
          ? failure.details.retryAfterSeconds : undefined;
        if (canRetryServer && typeof seconds === "number" && Number.isInteger(seconds) && seconds > 0 && seconds <= 10) {
          timer = setTimeout(() => void load(false, true), seconds * 1000);
          return;
        }
        setResult({ key, services, generation: current, response: null, error: true });
      }
    };
    void load(true, true);
    return () => { active = false; generation.current++; clearTimeout(timer); };
  }, [key, ownerUid, services, selection, session]);
  const current = result && result.key === key && result.services === services && result.generation === generation.current ? result : null;
  return { state: !owner ? "idle" : !callableEnabled ? "preparing" : !selection ? "idle" : !valid ? "invalid" : !current ? "loading" : current.error ? "error" : "ready",
    response: current?.response ?? null };
}
