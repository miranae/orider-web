import { useEffect, useMemo, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadPublicActivityMap, type PublicActivityMap } from "../services/publicActivityMaps";
import { logClientError } from "../services/errorLogger";
import { activityMapWorldEndpoint, subscribeActivityMapSignals } from "../features/ride-world/activityMapSignalPool";
const RETRY_DELAYS_MS = [5_000, 20_000, 60_000];
const EMPTY = { maps: {} as Record<string, PublicActivityMap | null>, failed: false };
/**
 * 공개 지도는 신호가 바뀔 때만 다시 조회한다.
 * - activity_map_signals/{activityId}: 활동 공개 상태 변경
 * - activity_map_viewer_signals/{uid}: 로그인한 뷰어의 접근 관계(차단·구독·친구) 변경. 익명 요청은 관계와 무관하다.
 * 신호 구독이 모두 기준값을 받은 뒤 첫 조회를 해서, 그 사이의 변경을 놓치지 않는다.
 * enabled 동안 데이터와 구독을 유지하고 화면을 떠나면 대기 중인 조회를 취소한다.
 */
export function usePublicActivityMaps(activityIds: string[], enabled = true, options?: {
  deferInitialLoad?: boolean;
  previewRequestedAt?: number;
  onInvalidated?: () => void;
}) {
  const { deferInitialLoad = false, previewRequestedAt, onInvalidated } = options ?? {};
  const { user } = useAuth(), services = useFirebaseServices();
  const sdkUser = services.auth.currentUser;
  const key = [...new Set(activityIds)].sort().join("|");
  const context = useMemo(() => ({ user, sdkUser, services, key }), [user, sdkUser, services, key]);
  const generation = useRef(0);
  const latestSignals = useRef<{ context: typeof context; versions: Map<string, number>; needsVerification: boolean } | null>(null);
  const [state, setState] = useState<{ context: typeof context; maps: Record<string, PublicActivityMap | null>; failed: boolean } | null>(null);
  useEffect(() => {
    if (!enabled || !key) { generation.current++; setState(null); return; }
    let stopped = false;
    const lifetime = new AbortController();
    // 계정·대상이 바뀐 결과만 즉시 비운다. 같은 대상의 재조회는 응답이 올 때까지 기존 지도를 유지한다.
    setState(previous => previous?.context === context ? previous : null);
    const ids = key.split("|");
    if (latestSignals.current?.context !== context) {
      latestSignals.current = { context, versions: new Map(), needsVerification: false };
    }
    const history = latestSignals.current;
    // 조회 중에 신호가 오면 서비스가 진행 중인 같은 요청을 돌려주므로, 끝난 뒤 한 번 더 조회한다.
    let loading = false, again = false, failures = 0, retryTimer: ReturnType<typeof setTimeout> | undefined;
    let signalEpoch = 0;
    const refresh = () => {
      if (loading) { again = true; return; }
      clearTimeout(retryTimer); loading = true; again = false;
      const request = ++generation.current;
      const activeSignal = signalEpoch;
      void Promise.all(ids.map(async id => [id, await loadPublicActivityMap(services, id, lifetime.signal)] as const)).then(entries => {
        if (stopped || request !== generation.current || signalEpoch !== activeSignal || services.auth.currentUser !== sdkUser) return;
        failures = 0;
        history.needsVerification = false;
        const maps = Object.fromEntries(entries);
        // revision 은 공개 범위·지도·콘텐츠 버전 해시라 같으면 표시할 내용도 같다. 같은 객체를 유지해 썸네일을 다시 그리지 않는다.
        setState(previous => previous?.context === context && !previous.failed && sameMapRevisions(previous.maps, maps) ? previous : { context, maps, failed: false });
      }).catch(error => {
        if (stopped || request !== generation.current || signalEpoch !== activeSignal) return;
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
    const invalidate = () => {
      signalEpoch++;
      history.needsVerification = true;
      if (onInvalidated) {
        setState({ context, maps: {}, failed: false });
        onInvalidated();
      }
    };
    const observe = (signalKey: string, seq: number, changedAt?: number) => {
      const baselineReady = seen.size === signals.length;
      const previous = seen.get(signalKey) ?? (deferInitialLoad ? history.versions.get(signalKey) : undefined);
      const changed = previous !== undefined ? previous !== seq
        : previewRequestedAt !== undefined && changedAt !== undefined && changedAt > previewRequestedAt;
      seen.set(signalKey, seq);
      history.versions.set(signalKey, seq);
      if (changed) invalidate();
      if ((baselineReady && changed) || (!baselineReady && seen.size === signals.length && (!deferInitialLoad || history.needsVerification))) refresh();
    };
    let unsubscribeSource: (() => void) | undefined;
    const startSource = () => {
      if (unsubscribeSource) return;
      seen.clear();
      const unsubscribes = signals.map(signal => onSnapshot(doc(services.firestore, ...signal.path), snapshot => {
        const data = snapshot.data();
        const seq = data?.seq;
        const changedAt = data?.changedAt;
        observe(signal.key, typeof seq === "number" ? seq : 0, typeof changedAt?.toMillis === "function" ? changedAt.toMillis() : undefined);
      }, error => {
        logClientError("usePublicActivityMaps.signal", error, { signal: signal.path[0], activityId: signal.activityId }, services, sdkUser);
        if (onInvalidated) {
          invalidate();
          if (seen.size === signals.length) refresh();
        }
        if (!seen.has(signal.key)) observe(signal.key, -1);
      }));
      unsubscribeSource = () => unsubscribes.forEach(unsubscribe => unsubscribe());
    };
    startSource();
    let worldActive = false;
    const worldEndpoint = activityMapWorldEndpoint(services.firestore?.app?.options?.projectId, sdkUser);
    // 월드 신호가 붙어도 Firestore 신호는 계속 듣는다(g1-web#4214). Redis 전용 쓰기에서도 발행 실패 시 서버가 문서에 대신 쓴다.
    const stopWorld = worldEndpoint
      ? subscribeActivityMapSignals(services, sdkUser, worldEndpoint, ids, (ready, failed, denied) => {
          // 처음 붙을 때는 Firestore 로 받은 지도를 유지한 채 다시 조회한다. 붙은 뒤의 변경·끊김은 지도를 비우고 다시 조회한다
          // (끊긴 동안은 계속 듣는 Firestore 신호가 이어 받는다).
          // 월드가 이 활동들을 모두 거부하면(접근 철회 등) 한 번도 활성화된 적이 없어도 Firestore 로 받은 지도를 비우고
          // 다시 조회해 권한을 확인한다 — Redis 정상 경로에서는 Firestore 신호가 오지 않을 수 있다(#1961).
          const wasActive = worldActive || Boolean(denied);
          if (wasActive) {
            invalidate();
            clearTimeout(retryTimer);
            again = false;
            setState({ context, maps: {}, failed });
          }
          worldActive = ready;
          if (wasActive || (ready && !deferInitialLoad)) refresh();
        })
      : undefined;
    return () => {
      stopped = true; lifetime.abort(); generation.current++; clearTimeout(retryTimer);
      stopWorld?.(); unsubscribeSource?.();
    };
  }, [context, key, enabled, services, sdkUser, deferInitialLoad, previewRequestedAt, onInvalidated]);
  return enabled && state?.context === context ? state : EMPTY;
}

function sameMapRevisions(a: Record<string, PublicActivityMap | null>, b: Record<string, PublicActivityMap | null>) {
  const ids = Object.keys(b);
  return Object.keys(a).length === ids.length && ids.every(id => Object.prototype.hasOwnProperty.call(a, id) && (a[id]?.revision ?? null) === (b[id]?.revision ?? null));
}
