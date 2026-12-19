import { useEffect, useMemo, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadPublicActivityMap, type PublicActivityMap } from "../services/publicActivityMaps";
import { isPermissionDeniedError } from "../utils/firebaseErrors";
import { revokeCachedNativeActivityPhoto } from "../services/nativeActivityPhotoCache";
import { logClientError } from "../services/errorLogger";
import { activityMapWorldEndpoint, subscribeActivityMapSignals } from "../features/ride-world/activityMapSignalPool";
const RETRY_DELAYS_MS = [5_000, 20_000, 60_000];
const WORLD_BASELINE_WAIT_MS = 250;
/** deniedIds: 신호가 접근을 명시적으로 거부한 활동. 지도가 없을 뿐인 null 과 구분한다. */
type MapState = { maps: Record<string, PublicActivityMap | null>; failed: boolean; deniedIds?: readonly string[] };
const EMPTY: MapState = { maps: {}, failed: false };
/**
 * 공개 지도는 신호가 바뀔 때만 다시 조회한다.
 * - activity_map_signals/{activityId}: 활동 공개 상태 변경
 * - activity_map_viewer_signals/{uid}: 로그인한 뷰어의 접근 관계(차단·구독·친구) 변경. 익명 요청은 관계와 무관하다.
 * 신호 구독이 모두 기준값을 받은 뒤 첫 조회를 해서, 그 사이의 변경을 놓치지 않는다.
 * enabled 동안 데이터와 구독을 유지하고 비활성화되면 대기 중인 조회를 취소한다.
 */
export function usePublicActivityMaps(activityIds: string[], enabled = true, holdDuringRefresh = true): MapState {
  const { user } = useAuth(), services = useFirebaseServices();
  // 화면 밖에서 유지한 지도는 변경 신호를 받는 즉시 비워, 재조회 응답 전에 다시 보이지 않게 한다.
  const hold = useRef(holdDuringRefresh); hold.current = holdDuringRefresh;
  const sdkUser = services.auth.currentUser;
  const signedInAt = sdkUser?.metadata?.lastSignInTime;
  const active = enabled && services.isSessionApproved?.(sdkUser) !== false;
  const key = [...new Set(activityIds)].sort().join("|");
  const context = useMemo(() => ({ user, sdkUser, signedInAt, services, key }), [user, sdkUser, signedInAt, services, key]);
  const generation = useRef(0);
  const [state, setState] = useState<(MapState & { context: typeof context }) | null>(null);
  useEffect(() => {
    if (!active || !key) { generation.current++; setState(null); return; }
    let stopped = false;
    const lifetime = new AbortController();
    // 계정·대상이 바뀐 결과만 즉시 비운다. 같은 대상의 재조회는 응답이 올 때까지 기존 지도를 유지한다.
    setState(previous => previous?.context === context ? previous : null);
    const ids = key.split("|");
    const firestoreDenied = new Set<string>();
    // 조회 중에 신호가 오면 서비스가 진행 중인 같은 요청을 돌려주므로, 끝난 뒤 한 번 더 조회한다.
    let loading = false, again = false, failures = 0, retryTimer: ReturnType<typeof setTimeout> | undefined;
    let signalEpoch = 0;
    const currentSession = () => services.auth.currentUser === sdkUser
      && sdkUser?.metadata?.lastSignInTime === signedInAt && services.isSessionApproved?.(sdkUser) !== false;
    const refresh = () => {
      if (stopped || worldDenied || !currentSession()) return;
      if (loading) { again = true; return; }
      clearTimeout(retryTimer); loading = true; again = false;
      const request = ++generation.current;
      const activeSignal = signalEpoch;
      void Promise.all(ids.map(async id => [id, firestoreDenied.has(id) ? null : await loadPublicActivityMap(services, id, lifetime.signal)] as const)).then(entries => {
        if (stopped || request !== generation.current || signalEpoch !== activeSignal || !currentSession()) return;
        failures = 0;
        const maps = Object.fromEntries(entries.map(([id, map]) => [id, firestoreDenied.has(id) ? null : map]));
        // revision 은 공개 범위·지도·콘텐츠 버전 해시라 같으면 표시할 내용도 같다. 같은 객체를 유지해 썸네일을 다시 그리지 않는다.
        setState(previous => previous?.context === context && !previous.failed && sameMapRevisions(previous.maps, maps) ? previous : { context, maps, failed: false });
      }).catch(error => {
        if (stopped || request !== generation.current || signalEpoch !== activeSignal || !currentSession()) return;
        logClientError("usePublicActivityMaps.load", error, { activityIds: key }, services, sdkUser);
        setState({ context, maps: {}, failed: true });
        // 일시 실패는 신호가 다시 오지 않으면 복구되지 않으므로 몇 번만 늦춰 다시 시도한다.
        if (failures < RETRY_DELAYS_MS.length) retryTimer = setTimeout(refresh, RETRY_DELAYS_MS[failures++]);
      }).finally(() => { if (request !== generation.current) return; loading = false; if (again && !stopped) refresh(); });
    };
    const signals: { key: string; path: readonly [string, string]; activityId?: string }[] = ids.map(id => ({ key: `activity:${id}`, path: ["activity_map_signals", id], activityId: id }));
    const viewerUid = sdkUser && !sdkUser.isAnonymous ? sdkUser.uid : null;
    if (viewerUid) signals.push({ key: "viewer", path: ["activity_map_viewer_signals", viewerUid] });
    const seen = new Map<string, number>();
    const worldEndpoint = activityMapWorldEndpoint(services.firestore?.app?.options?.projectId, sdkUser);
    let worldActive = false, worldDenied = false, initialReadStarted = false;
    let baselineTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshNow = () => {
      clearTimeout(baselineTimer);
      initialReadStarted = true;
      refresh();
    };
    const refreshFromBaseline = () => {
      if (initialReadStarted) return;
      if (!worldEndpoint || (worldActive && seen.size === signals.length)) refreshNow();
      // Close baselines share one initial read. A slow source keeps the existing progress and recheck behavior.
      else baselineTimer ??= setTimeout(refreshNow, WORLD_BASELINE_WAIT_MS);
    };
    const observe = (signalKey: string, seq: number) => {
      const baselineReady = seen.size === signals.length;
      const changed = seen.has(signalKey) && seen.get(signalKey) !== seq;
      seen.set(signalKey, seq);
      if (changed) {
        worldDenied = false;
        signalEpoch++;
        if (!hold.current) setState(previous => previous?.context === context ? { context, maps: {}, failed: false } : previous);
        refreshNow();
      }
      else if (!baselineReady && seen.size === signals.length) refreshFromBaseline();
    };
    let unsubscribeSource: (() => void) | undefined;
    const startSource = () => {
      if (unsubscribeSource) return;
      seen.clear();
      const unsubscribes = signals.map(signal => onSnapshot(doc(services.firestore, ...signal.path), snapshot => {
        const seq = snapshot.data()?.seq;
        observe(signal.key, typeof seq === "number" ? seq : 0);
      }, error => {
        logClientError("usePublicActivityMaps.signal", error, { signal: signal.path[0], activityId: signal.activityId }, services, sdkUser);
        if (isPermissionDeniedError(error)) {
          const denied = signal.activityId ? [signal.activityId] : ids;
          denied.forEach(id => {
            firestoreDenied.add(id);
            revokeCachedNativeActivityPhoto(services, id);
          });
          setState(previous => ({
            context,
            maps: { ...(previous?.context === context ? previous.maps : {}), ...Object.fromEntries(denied.map(id => [id, null])) },
            failed: false,
            deniedIds: [...firestoreDenied],
          }));
        }
        if (!seen.has(signal.key)) observe(signal.key, -1);
      }));
      unsubscribeSource = () => unsubscribes.forEach(unsubscribe => unsubscribe());
    };
    startSource();
    // 월드 신호가 붙어도 Firestore 신호는 계속 듣는다(g1-web#4214). Redis 전용 쓰기에서도 발행 실패 시 서버가 문서에 대신 쓴다.
    const stopWorld = worldEndpoint
      ? subscribeActivityMapSignals(services, sdkUser, worldEndpoint, ids, (ready, _failed, denied, changed) => {
          const accessChanged = (Boolean(denied) && !worldDenied) || (ready && worldDenied);
          worldActive = ready;
          if (denied || ready) worldDenied = Boolean(denied);
          if (accessChanged || changed) {
            signalEpoch++;
            clearTimeout(retryTimer);
            again = false;
            if (denied) {
              ids.forEach(id => revokeCachedNativeActivityPhoto(services, id));
              clearTimeout(baselineTimer);
              setState({ context, maps: Object.fromEntries(ids.map(id => [id, null])), failed: false, deniedIds: ids });
            } else {
              setState({ context, maps: {}, failed: false });
              refreshNow();
            }
          } else if (ready) refreshFromBaseline();
        })
      : undefined;
    return () => {
      stopped = true; lifetime.abort(); generation.current++; clearTimeout(retryTimer); clearTimeout(baselineTimer);
      stopWorld?.(); unsubscribeSource?.();
    };
  }, [context, key, active, services, sdkUser, signedInAt]);
  return active && state?.context === context ? state : EMPTY;
}

function sameMapRevisions(a: Record<string, PublicActivityMap | null>, b: Record<string, PublicActivityMap | null>) {
  const ids = Object.keys(b);
  return Object.keys(a).length === ids.length && ids.every(id => Object.prototype.hasOwnProperty.call(a, id) && (a[id]?.revision ?? null) === (b[id]?.revision ?? null));
}
