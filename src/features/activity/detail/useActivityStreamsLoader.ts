import { isPublicActivityAccessError, createPublicActivityClient } from "../../../services/publicActivityDetail";
import { PublicActivitySubreadSuperseded, readPublicActivitySubread, type PublicActivityReceipt } from "../../../services/publicActivityDetailCache";
import { activitySensorOrigin } from "./activitySensorOrigin";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { doc, getDoc } from "firebase/firestore";

import { disciplineOfType } from "@shared/sport/discipline";
import type { Activity, ActivityStreams } from "@shared/types";
// 훅이 아니라
// 순수 async 함수라 컨텍스트를 못 쓴다. 임베드 경로의 유일한 호출부
// (useActivityAnalysisModel)는 항상 services 를 넘기므로 이 기본값은 임베드에서 쓰이지
// 않는다. services 유무가 익명/인증 fetch 분기도 결정하므로 필수화하면 동작이 바뀐다.
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed
import { auth as defaultAuth, firestore as defaultFirestore, functions as defaultFunctions, ensureAppCheckReady as defaultEnsureAppCheckReady } from "../../../services/firebase";
import { getRuntimeConfig } from "../../../services/runtimeConfig";
import type { Functions } from "firebase/functions";
import { debugLog, logClientError } from "../../../services/errorLogger";
import {
  getActivityStreams,
  getActivityStreamsWithAuth,
} from "../../../services/personalDataApi";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import type { Auth } from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import { getStravaActivityId } from "../../../utils/stravaActivity";
import { isStreamNotCachedError } from "./activityDetailUtils";
import { isPermissionDeniedError } from "../../../utils/firebaseErrors";

interface UseActivityStreamsLoaderArgs {
  activityId: string | undefined;
  activity: Activity | null;
  userId: string | undefined;
  getStreams: (stravaId: number) => Promise<unknown>;
  t: (key: string) => string;
  enabled?: boolean;
  publicAccess?: boolean;
  accessRevision?: unknown;
  accessReceipt?: PublicActivityReceipt | null;
  onAccessRevoked?: () => void;
}

export function usesCanonicalActivityStreams(
  activityId: string,
  source: Activity["source"],
): boolean {
  return source === "orider"
    || source === "apple_health"
    || source === "health_connect"
    || activityId.startsWith("orider_")
    || activityId.startsWith("hs_");
}

export async function loadCanonicalActivityStreams(
  activityId: string,
  fallbackUserId?: string,
  services?: { auth: Auth; firestore: Firestore; functions?: Functions; ensureAppCheckReady?: (forceRefresh?: boolean) => Promise<void> },
  options?: { includeRunEffortFacts?: boolean; useCanonicalApi?: boolean },
): Promise<ActivityStreams> {
  const { auth, firestore } = services ?? { auth: defaultAuth, firestore: defaultFirestore };
  if (getRuntimeConfig().appEnvironment === "stage") {
    const provider = services
      ? (services.functions && services.ensureAppCheckReady ? { functions: services.functions, ensureAppCheckReady: services.ensureAppCheckReady } : undefined)
      : { functions: defaultFunctions, ensureAppCheckReady: defaultEnsureAppCheckReady };
    if (!provider) throw new Error("stage/callable-context-missing");
    return getActivityStreamsWithAuth(auth, activityId, provider, options ? { includeRunEffortFacts: options.includeRunEffortFacts } : undefined);
  }
  const loadFromApi = async () => {
    const streams = services
      ? await getActivityStreamsWithAuth(auth, activityId)
      : await getActivityStreams(activityId);
    if (fallbackUserId) streams.userId = fallbackUserId;
    return streams;
  };
  if (options?.useCanonicalApi) return loadFromApi();
  let snap;
  try {
    snap = await getDoc(doc(firestore, "activity_streams", activityId));
  } catch (err) {
    // 주인이 심박·파워를 숨긴 남의 활동은 rules 가 직접 읽기를 막는다. 이때는 숨긴 채널을
    // 빼 주는 스트림 API 로 받는다. 권한 거부가 아닌 오류는 그대로 올린다.
    if (!isPermissionDeniedError(err)) throw err;
    debugLog("streams.direct_read_denied_api_fallback", { activityId });
    return loadFromApi();
  }
  if (!snap.exists()) throw new Error("STREAMS_MISSING");

  const data = snap.data();
  if (data.storage === "gcs" && typeof data.gcsPath === "string") {
    const streams = services
      ? await getActivityStreamsWithAuth(auth, activityId)
      : await getActivityStreams(activityId);
    const ownerId = typeof data.userId === "string" ? data.userId : fallbackUserId;
    if (ownerId) streams.userId = ownerId;
    return streams;
  }

  const jsonStr = data.json as string | undefined;
  if (!jsonStr) throw new Error("STREAMS_MISSING");
  const streams = JSON.parse(jsonStr) as ActivityStreams;
  const ownerId = typeof data.userId === "string" ? data.userId : fallbackUserId;
  if (ownerId) streams.userId = ownerId;
  return streams;
}

export function useActivityStreamsLoader({
  activityId,
  activity,
  userId,
  getStreams,
  t,
  enabled = true,
  publicAccess = false,
  accessRevision,
  accessReceipt,
  onAccessRevoked,
}: UseActivityStreamsLoaderArgs) {
  const firebaseServices = useFirebaseServices();
  const { auth, firestore, functions, ensureAppCheckReady } = firebaseServices;
  const sdkUser = auth.currentUser;
  const signedInAt = sdkUser?.metadata?.lastSignInTime;
  const services = useMemo(() => ({ auth, firestore, functions, ensureAppCheckReady }), [auth, firestore, functions, ensureAppCheckReady]);
  const [streams, setStreams] = useState<ActivityStreams | null>(null);
  const [showStreamSpinner, setShowStreamSpinner] = useState(false);
  const [streamsError, setStreamsError] = useState<string | null>(null);
  const [loadingStreams, setLoadingStreams] = useState(false);

  const scope = useMemo(() => ({ activityId, userId, auth, firestore, sdkUser, signedInAt, publicAccess, accessRevision, accessReceipt }), [activityId, userId, auth, firestore, sdkUser, signedInAt, publicAccess, accessRevision, accessReceipt]);
  const [loadedScope, setLoadedScope] = useState(scope);
  const [requestedScope, setRequestedScope] = useState<typeof scope | null>(null);
  const requestStreams = useCallback(() => { setRequestedScope(scope); }, [scope]);
  const shouldLoad = enabled || requestedScope === scope;
  // stage reader는 인증이 필수다. 공개 요약을 결측 스트림으로 오해하지 않도록 별도 상태를 보존한다.
  const streamsSignInRequired = !publicAccess && !userId && (getRuntimeConfig().appEnvironment === "stage"
    || !!activity?.activityPresentationV1);
  const [retryKey, setRetryKey] = useState(0);
  const retryStreams = useCallback(async () => { setRequestedScope(scope); setRetryKey(key => key + 1); }, [scope]);
  const completedRetryIntent = useRef(retryKey);

  const lastLoad = useRef<unknown[]>([]);
  const retainedStreams = useRef(streams);
  retainedStreams.current = streams;
  useEffect(() => {
    const inputs = [publicAccess ? null : activity, activityId, auth, firestore, getStreams, retryKey, scope, services, shouldLoad, streamsSignInRequired, t, userId, publicAccess, firebaseServices, sdkUser];
    const unchanged = inputs.every((value, index) => value === lastLoad.current[index]);
    lastLoad.current = inputs;
    if (unchanged && retainedStreams.current) return;
    let active = true;
    setLoadedScope(scope);
    setStreams(null);
    setStreamsError(null);
    setLoadingStreams(false);
    setShowStreamSpinner(false);
    if (!shouldLoad || !activity || activity.id !== activityId || streamsSignInRequired || (publicAccess && accessReceipt === null)) return;
    const force = completedRetryIntent.current !== retryKey;
    completedRetryIntent.current = retryKey;

    if (publicAccess) {
      setLoadingStreams(true);
      const timer = setTimeout(() => { if (active) setShowStreamSpinner(true); }, 500);
      const current = () => active && auth.currentUser === sdkUser && sdkUser?.metadata?.lastSignInTime === signedInAt
        && firebaseServices.isSessionApproved?.(sdkUser) !== false;
      void readPublicActivitySubread(firebaseServices, accessReceipt ?? undefined, "streams", async () => {
        const result = await createPublicActivityClient(firebaseServices).streams(activityId!);
        if (result.activityId !== activityId || result.state !== "available" || !result.streams) throw Error("STREAMS_MISSING");
        return result.streams;
      }, force).then(data => { if (current()) setStreams(data); }).catch(error => {
        if (error instanceof PublicActivitySubreadSuperseded || !current()) return;
        logClientError("ActivityStreams.public", error, { retryKey });
        if (isPublicActivityAccessError(error)) onAccessRevoked?.();
        setStreamsError(t("page.streamsMissing"));
      })
        .finally(() => { clearTimeout(timer); if (active) { setLoadingStreams(false); setShowStreamSpinner(false); } });
      return () => { active = false; clearTimeout(timer); };
    }

    const source = (activity as Activity & { source?: string }).source;
    const stravaId = getStravaActivityId(activity);

    const sensorOriginId = activitySensorOrigin(activity);
    if (activityId && (getRuntimeConfig().appEnvironment === "stage" || usesCanonicalActivityStreams(activityId, source) || sensorOriginId != null)) {
      setLoadingStreams(true);
      setStreamsError(null);
      const timer = setTimeout(() => { if (active) setShowStreamSpinner(true); }, 500);
      loadCanonicalActivityStreams(activityId, activity.userId, services, { includeRunEffortFacts: !!userId && userId === activity.userId && disciplineOfType(activity.type) === "run", ...(sensorOriginId ? { useCanonicalApi: true } : {}) }).then((parsed) => {
        if (active) setStreams(parsed);
      }).catch((err) => {
        if (!active) return;
        logClientError("ActivityPage.streams", err, {
          activityId,
          source: source ?? "unknown",
          visibility: (activity as Activity & { visibility?: string }).visibility ?? null,
          isOwn: !!userId && activity.userId === userId,
        });
        setStreamsError(err instanceof Error && err.message !== "STREAMS_MISSING"
          ? err.message
          : t("page.streamsMissing"));
      }).finally(() => {
        clearTimeout(timer);
        if (!active) return;
        setShowStreamSpinner(false);
        setLoadingStreams(false);
      });
      return () => { active = false; clearTimeout(timer); };
    }

    if (!stravaId) return;

    setLoadingStreams(true);
    setStreamsError(null);
    const timer = setTimeout(() => { if (active) setShowStreamSpinner(true); }, 500);
    getStreams(stravaId).then((data) => {
      if (active) setStreams(data as unknown as ActivityStreams);
    }).catch((err) => {
      if (!active) return;
      if (isStreamNotCachedError(err)) {
        setStreamsError(t("page.streamsNotCached"));
      } else {
        logClientError("ActivityPage.streams", err, {
          activityId,
          source: "strava",
          stravaId,
          visibility: (activity as Activity & { visibility?: string }).visibility ?? null,
          isOwn: !!userId && activity.userId === userId,
        });
        const message = err instanceof Error ? err.message : "";
        setStreamsError(message === "STREAMS_INVALID" ? t("page.streamsErrorFallback") : message || t("page.streamsErrorFallback"));
      }
    }).finally(() => {
      clearTimeout(timer);
      if (!active) return;
      setShowStreamSpinner(false);
      setLoadingStreams(false);
    });
    return () => { active = false; clearTimeout(timer); };
  }, [publicAccess ? null : activity, activityId, auth, firestore, getStreams, retryKey, scope, services, shouldLoad, streamsSignInRequired, t, userId, publicAccess, firebaseServices, sdkUser, signedInAt, accessReceipt]);

  return {
    streams: loadedScope === scope ? streams : null,
    retryStreams,
    requestStreams,
    setStreams,
    showStreamSpinner: loadedScope === scope && showStreamSpinner,
    setShowStreamSpinner,
    streamsError: loadedScope === scope && streamsError !== "SIGN_IN_REQUIRED" ? streamsError : null,
    streamsSignInRequired: streamsSignInRequired || loadedScope === scope && streamsError === "SIGN_IN_REQUIRED",
    setStreamsError,
    loadingStreams: loadedScope === scope && loadingStreams,
    setLoadingStreams,
  };
}
