import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { createPublicActivityClient, isPublicActivityAccessError, type PublicActivityDetail } from "../services/publicActivityDetail";
import { startJourneyMeasurement, type JourneyOutcome } from "../services/journeyMeasurement";
import { revokeCachedNativeActivityPhoto } from "../services/nativeActivityPhotoCache";
import { discardPublicActivityRevisit, forgetPublicActivityDetail, isPublicActivityReceiptCurrent, PUBLIC_ACCESS_VERIFIED_TTL_MS, readPublicActivityDetail, subscribePublicActivityDetailChanges, type PublicActivityReceipt } from "../services/publicActivityDetailCache";
export interface PublicActivitySessionOptions {
 activityId: string; retryKey: number; embedded?: boolean; initialDetail?: PublicActivityDetail; initialDetailVerifiedAt?: number;
 initialDetailReceipt?: PublicActivityReceipt;
 detailMeasurement?: (outcome: JourneyOutcome) => void; onDetailRetry?: () => void;
 onReady: () => void; onError: (code: "activity_load_failed" | "thumbnail_preview_empty") => void;
}
/** 캐시된 상세를 다시 표시할 수 있는 검증 유효 시간. 만료 후 탭에 복귀하면 서버에서 다시 확인한다. */
export { PUBLIC_ACCESS_VERIFIED_TTL_MS } from "../services/publicActivityDetailCache";
function sameJson(a: unknown, b: unknown): boolean {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}
function accessWasLost(error: unknown): boolean {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  return isPublicActivityAccessError(error) || code === "functions/unauthenticated"
    || error instanceof Error && error.message === "account_changed";
}
/** Current-public-access lifecycle; presentation and private owner readers stay outside this hook. */
export function usePublicActivitySession({ activityId, retryKey, embedded = false, initialDetail, initialDetailVerifiedAt, initialDetailReceipt, onReady, onError, detailMeasurement: routeMeasurement, onDetailRetry }: PublicActivitySessionOptions) {
  const services = useFirebaseServices();
  const { user } = useAuth();
  const contextUid = user?.uid ?? null;
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const client = useMemo(() => createPublicActivityClient(services), [services, user?.uid, viewer, signedInAt]);
  const session = useMemo(() => ({ client, activityId, services, viewer, signedInAt }), [client, activityId, services, viewer, signedInAt]);
  const [accepted, setAccepted] = useState<{ session: typeof session; receipt: PublicActivityReceipt } | null>(null);
  const receipt = accepted?.session === session ? accepted.receipt : null;
  const latestReceipt = useRef(receipt);
  latestReceipt.current = receipt;
  const [storedDetail, setStoredDetail] = useState<{ session: typeof session; value: PublicActivityDetail | null } | null>(null);
  const detail = storedDetail?.session === session ? storedDetail.value : null;
  const setDetail = useCallback((value: PublicActivityDetail | null | ((current: PublicActivityDetail | null) => PublicActivityDetail | null)) => {
    setStoredDetail(current => ({ session, value: typeof value === "function" ? value(current?.session === session ? current.value : null) : value }));
  }, [session]);
  const [loading, setLoading] = useState(true);
  const [mapFresh, setMapFresh] = useState(false);
  const [mapCheckNeeded, setMapCheckNeeded] = useState(false);
  const [verifiedMap, setVerifiedMap] = useState<{ client: typeof client; activityId: string; value: PublicActivityDetail["mapPreview"] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [removed, setRemoved] = useState<{ scope: string; action: "hide" | "block" } | null>(null);
  const safetyScope = `${user?.uid ?? "anonymous"}:${activityId}`;
  const [attempt, setAttempt] = useState(0);
  const previousRetry = useRef({ attempt, retryKey });
  const [draft, setDraft] = useState<{ session: typeof session; text: string } | null>(null);
  const text = draft?.session === session ? draft.text : "";
  const setText = useCallback((value: string) => setDraft({ session, text: value }), [session]);
  const acceptedSession = useRef<typeof session | null>(null);
  const requestSession = useRef<typeof session | null>(null);
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState(false);
  const [posted, setPosted] = useState(false);
  const generation = useRef(0);
  const settledGeneration = useRef(0);
  const verifiedAt = useRef<number | null>(null);
  const detailMeasurement = useRef<ReturnType<typeof startJourneyMeasurement> | null>(null);
  const socialMeasurement = useRef<ReturnType<typeof startJourneyMeasurement> | null>(null);
  const inFlight = useRef(false);
  const commentRequest = useRef<{ text: string; id: string } | null>(null);
  const revokeAccess = useCallback(() => {
    socialMeasurement.current?.("access_denied");
    forgetPublicActivityDetail(services, activityId, true);
    setAccepted(null);
    revokeCachedNativeActivityPhoto(services, activityId);
    generation.current += 1; inFlight.current = false; commentRequest.current = null; acceptedSession.current = null;
    setDetail(null); setFailed(true); setAccessDenied(true); setText(""); setBusy(false);
  }, [activityId, services, setDetail, setText]);
  const callbacks = useRef({ onReady, onError });
  callbacks.current = { onReady, onError };
  useEffect(() => {
    const request = ++generation.current;
    const finish = (attempt === 0 ? routeMeasurement : undefined) ?? startJourneyMeasurement("activity_detail_ready", embedded ? "embedded_public_activity" : "web_public_activity", "detail");
    detailMeasurement.current = finish;
    setMapFresh(false); setMapCheckNeeded(false); setAccepted(null); setDetail(null); setLoading(true); setFailed(false); setAccessDenied(false); setPosted(false); setMutationError(false); setBusy(false); inFlight.current = false;
    if (requestSession.current !== session) { commentRequest.current = null; acceptedSession.current = null; }
    requestSession.current = session;
    const force = previousRetry.current.attempt !== attempt || previousRetry.current.retryKey !== retryKey;
    previousRetry.current = { attempt, retryKey };
    const seed = !routeMeasurement && initialDetail?.activity.id === activityId
      ? { detail: initialDetail, verifiedAt: initialDetailVerifiedAt ?? Date.now() } : undefined;
    void readPublicActivityDetail(services, activityId, () => client.load(activityId), { force, seed, handoff: initialDetailReceipt, contextUid }).then(receipt => {
      if (generation.current !== request) return;
      const { detail: data, verifiedAt: checkedAt } = receipt;
      settledGeneration.current = request;
      acceptedSession.current = session; verifiedAt.current = checkedAt;
      setAccepted({ session, receipt });
      setDetail(data); setVerifiedMap({ client, activityId, value: data.mapPreview }); setMapFresh(document.visibilityState !== "hidden"); setLoading(false); callbacks.current.onReady();
    }).catch(error => {
      if (generation.current !== request) return;
      settledGeneration.current = request;
      if (accessWasLost(error)) { forgetPublicActivityDetail(services, activityId, true); revokeCachedNativeActivityPhoto(services, activityId); setText(""); commentRequest.current = null; acceptedSession.current = null; }
      setLoading(false); setFailed(true); setAccessDenied(accessWasLost(error)); callbacks.current.onError("activity_load_failed");
    });
    return () => { generation.current += 1; finish("cancelled"); socialMeasurement.current?.("cancelled"); };
  }, [activityId, client, retryKey, attempt, initialDetail, initialDetailVerifiedAt, initialDetailReceipt, embedded, setDetail, routeMeasurement, services, session, setText, contextUid]);
  useEffect(() => {
    if (loading || settledGeneration.current !== generation.current) return;
    if (failed) detailMeasurement.current?.(accessDenied ? "access_denied" : "error");
    else if (!routeMeasurement && detail?.activity.id === activityId) detailMeasurement.current?.("success");
  }, [loading, failed, accessDenied, detail, activityId, routeMeasurement, attempt]);

  const hasDetail = detail !== null;
  useEffect(() => {
    if (loading || failed || !hasDetail) return;
    let alive = true, sequence = 0, refreshing = false, invalidated = false;
    const visible = () => document.visibilityState !== "hidden";
    const refresh = async () => {
      if (!visible() || refreshing || !invalidated) return;
      invalidated = false;
      refreshing = true;
      const request = ++sequence, ownerGeneration = generation.current;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const receipt = await Promise.race([readPublicActivityDetail(services, activityId, () => client.load(activityId), { contextUid }), new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("public_map_refresh_timeout")), 10_000);
        })]);
        if (!alive || request !== sequence || ownerGeneration !== generation.current || invalidated) return;
        const { detail: fresh, verifiedAt: checkedAt } = receipt;
        setAccepted({ session, receipt });
        // 내용이 같으면 기존 객체를 유지해 분석 화면 전체가 다시 그려지지 않게 한다.
        setDetail(current => {
          if (!current) return current;
          const next = { ...fresh, ...(inFlight.current ? {
            viewerHasKudos: current.viewerHasKudos,
            activity: { ...fresh.activity, kudosCount: current.activity.kudosCount, commentCount: current.activity.commentCount },
          } : {}) };
          return sameJson(current, next) ? current : next;
        });
        verifiedAt.current = checkedAt;
        setVerifiedMap(current => current?.client === client && current.activityId === activityId && sameJson(current.value, fresh.mapPreview)
          ? current : { client, activityId, value: fresh.mapPreview });
        setMapCheckNeeded(false);
        setMapFresh(visible());
      } catch (reason) {
        if (!alive || request !== sequence || ownerGeneration !== generation.current || invalidated) return;
        if (accessWasLost(reason)) revokeAccess();
        setMapCheckNeeded(true);
        setMapFresh(false);
      } finally {
        clearTimeout(timeout);
        if (request === sequence) {
          refreshing = false;
          if (alive && ownerGeneration === generation.current && invalidated) void refresh();
        }
      }
    };
    const invalidate = () => {
      invalidated = true;
      setAccepted(null);
      setMapCheckNeeded(false);
      verifiedAt.current = null;
      setMapFresh(false);
      void refresh();
    };

    // 유효한 검증 결과는 재사용하고, 만료된 결과는 탭에 복귀할 때 다시 확인한다.
    const visibility = () => {
      if (!visible()) { setMapFresh(false); return; }
      if (refreshing) return;
      if (invalidated) { void refresh(); return; }

      const sameSession = acceptedSession.current === session && services.auth.currentUser === session.viewer
        && session.viewer?.metadata?.lastSignInTime === session.signedInAt
        && services.isSessionApproved?.(session.viewer) !== false;
      const checkedAt = verifiedAt.current;
      if (!sameSession || checkedAt === null) {
        setMapCheckNeeded(true);
        setMapFresh(false);
        return;
      }

      const age = Date.now() - checkedAt;
      if (age < 0 || age >= PUBLIC_ACCESS_VERIFIED_TTL_MS) {
        invalidate();
        return;
      }
      setMapCheckNeeded(false);
      setMapFresh(true);
    };
    const stop = subscribePublicActivityDetailChanges(services, activityId, invalidate, contextUid);
    document.addEventListener("visibilitychange", visibility);
    // 상세를 그린 뒤 여기까지 오는 사이의 변경·가시성 신호는 놓쳤을 수 있으므로 한 번 확인한다.
    if (latestReceipt.current && !isPublicActivityReceiptCurrent(services, latestReceipt.current)) invalidate();
    visibility();
    return () => {
      alive = false; sequence++;
      stop();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [activityId, client, loading, failed, revokeAccess, hasDetail, setDetail, services, session, contextUid]);

  const mutate = useCallback(async (action: "kudos" | "comment") => {
    if (!user || user.isAnonymous || !detail || inFlight.current || (action === "comment" && !text.trim())) return;
    inFlight.current = true; setBusy(true); setMutationError(false); setPosted(false);
    const request = generation.current;
    const finish = startJourneyMeasurement("social_action_result", embedded ? "embedded_public_activity" : "web_public_activity", action);
    socialMeasurement.current = finish;
    let outcome: JourneyOutcome = "success";
    try {
      const countKey = action === "kudos" ? "kudosCount" : "commentCount";
      const previousCount = detail.activity[countKey];
      let confirmed = detail;
      if (action === "kudos") {
        const result = await client.setKudos(activityId, !detail.viewerHasKudos);
        if (request !== generation.current) return;
        confirmed = { ...detail, viewerHasKudos: result.enabled, activity: { ...detail.activity,
          kudosCount: Math.max(0, detail.activity.kudosCount + (result.enabled === detail.viewerHasKudos ? 0 : result.enabled ? 1 : -1)) } };
      } else {
        const body = text.trim();
        if (commentRequest.current?.text !== body) commentRequest.current = { text: body, id: crypto.randomUUID() };
        await client.postComment(activityId, body, commentRequest.current.id);
        if (request !== generation.current) return;
        setText(""); setPosted(true); commentRequest.current = null;
        confirmed = { ...detail, activity: { ...detail.activity, commentCount: previousCount + 1 } };
      }
      setDetail(confirmed);
      discardPublicActivityRevisit(services, activityId);
      // Aggregate triggers can lag the confirmed write. Preserve only the unchanged
      // pre-write count while retrying; changed server counts remain authoritative.
      try {
        for (let read = 0; read < 3; read += 1) {
          if (read > 0) await new Promise(resolve => setTimeout(resolve, read * 250));
          if (request !== generation.current) return;
          const refreshed = await client.load(activityId);
          if (request !== generation.current) return;
          const aggregatePending = confirmed.activity[countKey] !== previousCount && refreshed.activity[countKey] === previousCount;
          setDetail(aggregatePending ? { ...refreshed, activity: { ...refreshed.activity, [countKey]: confirmed.activity[countKey] } } : refreshed);
          if (!aggregatePending) break;
        }
      } catch (error) {
        outcome = accessWasLost(error) ? "access_denied" : "readback_error";
        if (request === generation.current) {
          if (accessWasLost(error)) { revokeAccess(); }
          else setMutationError(true);
        }
      }
    } catch (error) {
      outcome = accessWasLost(error) ? "access_denied" : "error";
      if (request === generation.current) {
        if (accessWasLost(error)) {
          revokeAccess();
        } else setMutationError(true);
      }
    } finally {
      finish(request === generation.current ? outcome : "cancelled");
      if (request === generation.current) { inFlight.current = false; setBusy(false); }
    }
  }, [activityId, client, detail, text, user, embedded, services, setDetail, setText, revokeAccess]);

  const remove = (action: "hide" | "block") => {
    forgetPublicActivityDetail(services, activityId, true);
    setAccepted(null);
    revokeCachedNativeActivityPhoto(services, activityId);
    generation.current += 1; inFlight.current = false; commentRequest.current = null;
    socialMeasurement.current?.("cancelled"); setDetail(null); setText(""); setBusy(false); setRemoved({ scope: safetyScope, action });
  };
  return { user, client, detail, receipt, setDetail, loading, failed, accessDenied, removed, safetyScope, mapFresh, mapCheckNeeded, verifiedMap,
    text, setText, busy, mutationError, posted, mutate, revokeAccess, remove, detailMeasurement: detailMeasurement.current ?? undefined, retry: () => {
      // A route-owned retry unmounts this controller. Keep a known session local
      // through transient failures so its draft and uncertain-write ID survive.
      if (acceptedSession.current === session && !accessDenied) setAttempt(value => value + 1);
      else if (onDetailRetry) onDetailRetry();
      else setAttempt(value => value + 1);
    } };
}
