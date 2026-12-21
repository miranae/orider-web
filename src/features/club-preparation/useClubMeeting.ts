import { doc, onSnapshot } from "firebase/firestore";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ClubMeetingSnapshot } from "../../services/clubMeetings";
import { logClientError } from "../../services/errorLogger";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useWorldEvent } from "../ride-world/useWorldEvent";
import { useClubMeetingsApi } from "./useClubMeetingsApi";

const RETRY_DELAYS = [1000, 5000, 15_000];
const COMPLETION_RECOVERY_MS = 5 * 60_000;

export function useClubMeeting(
  eventId: string | undefined,
  uid: string | undefined,
  groupId: string | undefined,
  watchDepartureDecision = false,
) {
  const { getClubMeetingSnapshot } = useClubMeetingsApi();
  const services = useFirebaseServices();
  const scope = `${uid ?? ""}/${groupId ?? ""}/${eventId ?? ""}`;
  const current = useRef({ scope, generation: 0 });
  if (current.current.scope !== scope) {
    current.current = { scope, generation: current.current.generation + 1 };
  }
  const worldChange = useRef<(version: string | null) => void>(() => {});
  const worldDisconnect = useRef<(code: number) => void>(() => {});
  const worldPhase = useRef<(phase: string) => void>(() => {});
  const viewer = services.auth?.currentUser;
  useWorldEvent(groupId && uid && uid === viewer?.uid ? eventId : undefined, viewer, undefined, undefined, {
    changed: version => worldChange.current(version),
    disconnected: code => worldDisconnect.current(code),
    phaseChanged: phase => worldPhase.current(phase),
  }, undefined, false, true);
  const refreshInPlace = useRef<(() => void) | null>(null);
  const refreshCurrentPage = useCallback(() => refreshInPlace.current?.(), []);
  const controller = useRef<((cursor?: string) => Promise<ClubMeetingSnapshot | undefined>) | null>(null);
  const [state, setState] = useState<{
    scope: string;
    data: ClubMeetingSnapshot | null;
    loading: boolean;
    error: unknown;
  }>({ scope, data: null, loading: true, error: null });
  const reload = useCallback(async () => controller.current?.(), []);
  const loadOlderNotices = useCallback(async () => {
    if (state.scope === scope && state.data?.noticeNextCursor) await controller.current?.(state.data.noticeNextCursor);
  }, [scope, state]);

  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    let refreshAfterRequest = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wakeTimer: ReturnType<typeof setTimeout> | undefined;
    let completionExpiry: ReturnType<typeof setTimeout> | undefined;
    let completionRecoveryUntil: number | null = null;
    let completionRecoveryStarted = false;
    let lastWakeAt = -Infinity;
    let data: ClubMeetingSnapshot | null = null;
    let denied = false;
    let dirty = false;
    let signalVersion: string | null | undefined;
    let consumedSignalVersion: string | null | undefined;
    let failures = 0;
    let signalFailures = 0;
    let subscription = 0;
    let signalFailed = false;
    let retrySignalTimer: ReturnType<typeof setTimeout> | undefined;
    let stops: (() => void)[] = [];
    let stopLocationSignal: (() => void) | undefined;
    let attachFallback: (() => void) | undefined;
    let worldActive = false;
    const stopSignal = () => { stopLocationSignal?.(); stopLocationSignal = undefined; };
    const newerSignal = (candidate: string | null | undefined, previous: string | null | undefined) => {
      if (!candidate) return false;
      if (!previous) return true;
      const [seconds, nanos] = candidate.split(":").map(Number);
      const [readSeconds, readNanos] = previous.split(":").map(Number);
      return seconds! > readSeconds! || seconds === readSeconds && nanos! > readNanos!;
    };
    const hasNewerSignal = () => newerSignal(signalVersion, consumedSignalVersion);
    const completionProcessing = () => data?.rideStatus === "FINISHED" && data.completion?.state === "processing";
    const stopCompletionRecovery = () => { clearTimeout(completionExpiry); completionRecoveryUntil = null; };
    // Decision changes can arrive before the ride's snapshot refresh window opens.
    const watchesDeparture = () => watchDepartureDecision && data?.departureDecision !== undefined && data.rideStatus === "OPEN";
    const automatic = () => {
      if (document.hidden || denied || data?.rideStatus === "CANCELLED") return false;
      if (watchesDeparture()) return true;
      const window = data?.runtimeWindow;
      if (window === null) return false;
      const now = Date.now();
      return !window || (completionProcessing() && completionRecoveryUntil !== null && now < completionRecoveryUntil)
        || (now >= window.opensAtMs && now < window.closesAtMs);
    };
    const identity = current.current;
    const valid = () => !disposed && current.current === identity;
    const clearTimer = () => { clearTimeout(timer); };
    const schedule = () => {
      clearTimer();
      if (!watchesDeparture() && valid() && !document.hidden && !denied && !inFlight && data?.runtimeWindow &&
        Date.now() < data.runtimeWindow.opensAtMs && data.rideStatus !== "CANCELLED") {
        timer = setTimeout(() => {
          dirty = true;
          if (automatic()) void request(false).catch(error => {
          // request() logs the sanitized failure before rejecting.
          if (valid()) setState({ scope, data, loading: false, error });
        });
          else schedule();
        }, Math.min(2_147_483_647, data.runtimeWindow.opensAtMs - Date.now()));
        return;
      }
      if (!valid() || !automatic() || inFlight) return;
      const delay = failures ? RETRY_DELAYS[failures - 1] : dirty ? 0 : undefined;
      if (delay === undefined) return;
      timer = setTimeout(() => {
        if (automatic()) void request(false).catch(error => {
          // request() logs the sanitized failure before rejecting.
          if (valid()) setState({ scope, data, loading: false, error });
        });
      }, delay);
    };
    // 유효한 요청 실패는 여기서 기록하고 다시 던진다. 자동 호출부는 이미 기록된 거부만 흡수한다.
    const request = async (manual: boolean, cursor?: string) => {
      if (!valid() || (!manual && (document.hidden || inFlight || denied))) return;
      clearTimer();
      const generation = ++identity.generation;
      const dispatchedSignalVersion = signalVersion;
      inFlight = true;
      dirty = false;
      try {
        const next = await getClubMeetingSnapshot(eventId!, cursor);
        if (!valid() || generation !== identity.generation) return;
        if (next.groupId !== groupId) throw Object.assign(new Error("Wrong club"), { code: "permission-denied" });
        data = next;
        denied = false;
        failures = 0;
        if (!completionRecoveryStarted && completionProcessing()) {
          completionRecoveryStarted = true;
          // scope 최초 processing 응답의 기한만 둔다. 만료 시 조회하지 않으며
          // 성공 응답·수동 재조회·나중 processing 전환도 기한을 연장하지 않는다.
          completionRecoveryUntil = Date.now() + COMPLETION_RECOVERY_MS;
          completionExpiry = setTimeout(() => {
            completionRecoveryUntil = null;
            if (valid() && !automatic()) clearTimer();
          }, COMPLETION_RECOVERY_MS);
        }
        if (!completionProcessing()) stopCompletionRecovery();
        // 성공한 현재 요청의 시작 신호까지만 소비한다. 응답에 버전이 없거나
        // 오래된 버전이 반복돼도 같은 신호를 무한 재조회하지 않는다.
        if (newerSignal(dispatchedSignalVersion, consumedSignalVersion)) consumedSignalVersion = dispatchedSignalVersion;
        if (newerSignal(next.snapshotSignalVersion, consumedSignalVersion)) consumedSignalVersion = next.snapshotSignalVersion;
        if (hasNewerSignal()) dirty = true;
        setState({ scope, data, loading: false, error: null });
        return next;
      } catch (error) {
        if (valid() && generation === identity.generation) {
          const code = String((error as { code?: unknown })?.code ?? "");
          const reason = (error as { details?: { reason?: unknown } })?.details?.reason;
          denied = /(?:permission-denied|unauthenticated|not-found)/.test(code) ||
            (code === "functions/failed-precondition" && reason === "account-deleting");
          if (denied) { data = null; stopCompletionRecovery(); }
          failures++;
          const diagnosticCode = /^(?:functions\/)?(?:cancelled|unknown|invalid-argument|deadline-exceeded|not-found|already-exists|permission-denied|resource-exhausted|failed-precondition|aborted|out-of-range|unimplemented|internal|unavailable|data-loss|unauthenticated)$/.test(code)
            ? code.replace(/^functions\//, "") : "unknown";
          logClientError("ClubMeetingSnapshot.read", new Error("모임 스냅샷 읽기 실패"),
            { code: diagnosticCode, terminal: denied }, services);
          setState({ scope, data, loading: false, error });
        }
        throw error;
      } finally {
        if (valid() && generation === identity.generation) {
          inFlight = false;
          if (refreshAfterRequest) {
            refreshAfterRequest = false;
            refreshVisiblePage();
          } else schedule();
        }
      }
    };
    setState({ scope, data: null, loading: Boolean(uid && groupId && eventId), error: null });
    if (!uid || !groupId || !eventId) return;
    controller.current = async cursor => {
      const next = await request(true, cursor);
      if (!stops.length) { signalFailures = 0; subscribe(); }
      return next;
    };
    function refreshVisiblePage() {
      if (!valid() || document.hidden || denied) return;
      if (inFlight) {
        refreshAfterRequest = true;
        return;
      }
      // Read the currently visible notice page. request() records a sanitized read failure.
      void request(false, data?.noticePageCursor ?? undefined).catch(() => {});
    }
    refreshInPlace.current = refreshVisiblePage;
    const changed = () => {
      if (!valid()) return;
      dirty = true;
      schedule();
    };
    worldChange.current = version => {
      if (!valid()) return;
      const reconnected = !worldActive;
      worldActive = true;
      if (reconnected) consumedSignalVersion = undefined;
      signalVersion = version;
      if (signalFailed) { signalFailed = false; changed(); }
      else if (reconnected && (data || inFlight)) changed();
      else if (data && hasNewerSignal()) changed();
    };
    worldPhase.current = phase => {
      if (data && phase !== data.rideStatus) changed();
    };
    worldDisconnect.current = code => {
      if (!valid()) return;
      worldActive = false;
      if (code === 4003) {
        // The server has revoked the socket scope. Drop the old roster before the callable reauthorizes.
        identity.generation++;
        inFlight = false;
        data = null;
        setState({ scope, data: null, loading: true, error: null });
        if (!document.hidden && !denied) void request(false).catch(error => {
          // request() logs the sanitized failure before rejecting.
          if (valid()) setState({ scope, data, loading: false, error });
        });
      }
      attachFallback?.();
    };
    const subscribe = () => {
      clearTimeout(retrySignalTimer);
      const attempt = ++subscription;
      const subscribed = () => valid() && attempt === subscription;
      stops.forEach(stop => stop());
      stops = [];
      stopSignal();
      attachFallback = undefined;
      if (!valid() || document.hidden || denied) return;
      const failed = (error: unknown) => {
        if (!subscribed()) return;
        subscription++;
        stops.forEach(stop => stop());
        stops = [];
        stopSignal();
        const code = String((error as {code?: unknown})?.code ?? "");
        const terminal = /^(?:permission-denied|unauthenticated|not-found)$/.test(code);
        logClientError("ClubMeetingSnapshot.signal", new Error("모임 변경 신호 읽기 실패"),
          { code: terminal ? code : "unknown", terminal }, services);
        if (terminal) {
          denied = true;
          data = null;
          stopCompletionRecovery();
          identity.generation++;
          inFlight = false;
          clearTimer();
          setState({ scope, data: null, loading: false, error });
          return;
        }
        signalFailed = true;
        setState({ scope, data, loading: false, error });
        const delay = RETRY_DELAYS[signalFailures++];
        if (delay !== undefined) retrySignalTimer = setTimeout(subscribe, delay);
      };
      try {
        // 신호 문서는 월드가 붙어 있어도 계속 듣는다(g1-web#4214). 서버는 Redis 발행이 성공하면 문서를 쓰지 않고,
        // 발행이 실패했을 때만 문서에 대신 쓰므로 월드가 받지 못한 신호를 여기서 받는다.
        attachFallback = () => {
          if (stopLocationSignal || !subscribed() || document.hidden || denied) return;
          try {
            stopLocationSignal = onSnapshot(doc(services.firestore, `events/${eventId}/meeting_snapshot_signals/latest`), { includeMetadataChanges: true }, snapshot => {
          if (!subscribed() || snapshot.metadata.fromCache) return;
          signalFailures = 0;
          const stamp = snapshot.data()?.updatedAt;
          const version = stamp ? `${stamp.seconds}:${stamp.nanoseconds}` : null;
          // 월드 신호와 같은 버전 축을 쓰므로 더 새 값만 반영한다.
          if (signalVersion === undefined || newerSignal(version, signalVersion)) signalVersion = version;
          if (signalFailed) { signalFailed = false; changed(); }
          else if (data && !inFlight && hasNewerSignal()) changed();
            }, failed);
          } catch (error) { failed(error); }
        };
        attachFallback();
        for (const path of [`events/${eventId}`, `groups/${groupId}`, `groups/${groupId}/members/${uid}`]) {
          let previous: string | undefined;
          let previousContext: string | undefined;
          stops.push(onSnapshot(doc(services.firestore, path), { includeMetadataChanges: true }, snapshot => {
            if (!subscribed() || snapshot.metadata.fromCache || denied) return;
            const value = snapshot.data();
            // 카운터·heartbeat와 위치 갱신은 준비 화면을 다시 읽지 않는다.
            const signature = JSON.stringify(path.startsWith("events/") ?
              [snapshot.exists(), value?.deletedAt, value?.info?.deletedAt, value?.info?.status,
                value?.info?.kind, value?.info?.groupId, value?.info?.creatorId,
                value?.info?.startTime, value?.info?.endTime, value?.info?.resultRevision] :
              path === `groups/${groupId}` ?
                [snapshot.exists(), value?.isActive !== false, value?.membershipVersion ?? 0, value?.memberCount ?? 0] :
                [snapshot.exists(), ["active", "approved"].includes(value?.status)]);
            if (path.startsWith("events/")) {
              const context = JSON.stringify([snapshot.exists(), value?.deletedAt, value?.info?.deletedAt,
                value?.info?.kind, value?.info?.groupId, value?.info?.creatorId]);
              const unavailable = !snapshot.exists() || value?.deletedAt || value?.info?.deletedAt ||
                value?.info?.kind !== "CLUB_MEETING" || value?.info?.groupId !== groupId;
              if (previousContext === undefined && unavailable || previousContext !== undefined && previousContext !== context) {
                // 문맥 변경 전 요청이 예전 명단·주최 권한을 복원하지 못하게 한다.
                identity.generation++;
                inFlight = false;
                data = null;
                setState({scope, data: null, loading: true, error: null});
                void request(false).catch(error => {
          // request() logs the sanitized failure before rejecting.
          if (valid()) setState({ scope, data, loading: false, error });
        });
                previous = signature;
                previousContext = context;
                return;
              }
              previousContext = context;
            }
            if (previous !== undefined && previous !== signature) {
              if (inFlight) changed();
              else void request(false).catch(error => {
          // request() logs the sanitized failure before rejecting.
          if (valid()) setState({ scope, data, loading: false, error });
        });
            }
            previous = signature;
          }, failed));
        }
      } catch (error) { failed(error); }
    };
    subscribe();
    if (!document.hidden) void request(false).catch(error => {
          // request() logs the sanitized failure before rejecting.
          if (valid()) setState({ scope, data, loading: false, error });
        });
    // 같은 복귀 전환의 visibility/focus 이벤트를 한 요청으로 합친다.
    const wake = () => {
      if (document.hidden) {
        clearTimer();
        clearTimeout(wakeTimer);
        wakeTimer = undefined;
        lastWakeAt = -Infinity;
        subscription++;
        stops.forEach(stop => stop());
        stops = [];
        stopSignal();
        clearTimeout(retrySignalTimer);
        return;
      }
      if (wakeTimer !== undefined || Date.now() - lastWakeAt < 1000) return;
      wakeTimer = setTimeout(() => {
        wakeTimer = undefined;
        lastWakeAt = Date.now();
        signalFailures = 0;
        subscribe();
        refreshVisiblePage();
      }, 0);
    };
    const reconnect = () => {
      lastWakeAt = -Infinity;
      wake();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", reconnect);
    return () => {
      disposed = true;
      worldChange.current = () => {};
      worldDisconnect.current = () => {};
      worldPhase.current = () => {};
      stopSignal();
      controller.current = null;
      refreshInPlace.current = null;
      clearTimer();
      clearTimeout(wakeTimer);
      clearTimeout(retrySignalTimer);
      clearTimeout(completionExpiry);
      stops.forEach(stop => stop());
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", reconnect);
    };
  }, [scope, uid, groupId, eventId, getClubMeetingSnapshot, services, watchDepartureDecision]);
  return {
    data: state.scope === scope ? state.data : null,
    loading: state.scope !== scope || state.loading,
    error: state.scope === scope ? state.error : null,
    reload,
    refreshCurrentPage,
    loadOlderNotices,
  };
}
