import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useRetainedPageVisible } from "../../contexts/RetainedPageContext";
import { logClientError } from "../../services/errorLogger";
import { getRuntimeConfig, isEmulatorRuntime } from "../../services/runtimeConfig";

const REQUEST_TIMEOUT_MS = 10_000;

export interface VoiceRoomRider {
  name: string;
  self: boolean;
  voice: { muted: boolean; deafened: boolean; joinedAt: number | null } | null;
}

export interface VoiceRoom {
  voiceStatus: "ok" | "unlinked" | "unavailable";
  linked: boolean;
  channel: { name: string } | null;
  self: { inVoice: boolean; muted: boolean; deafened: boolean };
  riders: VoiceRoomRider[];
  riderCount: number;
  /** voiceStatus 가 ok 가 아니면 null. */
  voiceCount: number | null;
  otherVoiceCount: number;
  joinUrl: string | null;
}

export interface CourseOverviewItem {
  courseId: string;
  geometry: string;
  length: number;
  loop: boolean;
  riderCount: number;
  voiceCount: number | null;
}

export interface CourseOverview {
  voiceStatus: VoiceRoom["voiceStatus"];
  courses: CourseOverviewItem[];
}

/** 월드 서버는 운영 프로젝트에만 있다. 운영 프로젝트를 함께 쓰는 스테이지는 관전 구독처럼 운영 월드에 묻지 않는다. */
export function worldHttpOrigin(projectId: string | undefined): string | undefined {
  const { appEnvironment, deploymentProfile } = getRuntimeConfig();
  const stage = appEnvironment === "stage" || deploymentProfile === "production-parity-stage" || deploymentProfile === "bundled-development";
  if (projectId === "miranae-orider-g1" && !isEmulatorRuntime() && !stage) return "https://world.orider.co.kr";
}

type FailedStep = "token" | "app-check" | "request" | "timeout" | "http" | "response";

class CourseRidersError extends Error {
  constructor(readonly step: FailedStep, readonly status?: number) {
    super(`voice-room/${step}${status === undefined ? "" : `-${status}`}`);
  }
}

/** 호스트가 승인을 거뒀거나 계정이 바뀌면 그 요청의 결과는 쓰지 않는다. */
function sessionCurrent(services: FirebaseServices, user: User) {
  const viewer = services.auth.currentUser;
  return viewer?.uid === user.uid && services.isSessionApproved?.(viewer) !== false;
}

/** 토큰을 받는 동안 세션이 바뀌면 요청하지 않고 null 을 돌려준다. */
async function fetchCourseRiders<T>(
  url: string, user: User, services: FirebaseServices, signal: AbortSignal, parse: (value: unknown) => T,
): Promise<T | null> {
  // 토큰 발급처럼 signal 을 받지 않는 작업도 제한 시간에 함께 끝낸다.
  const during = <R>(step: FailedStep, work: Promise<R>) => new Promise<R>((resolve, reject) => {
    const fail = () => reject(new CourseRidersError(signal.aborted ? "timeout" : step));
    signal.addEventListener("abort", fail, { once: true });
    work.then(resolve, fail);
    if (signal.aborted) fail();
  });
  const [token, appCheck] = await Promise.all([
    during("token", user.getIdToken()), during("app-check", services.getAppCheckToken()),
  ]);
  if (!sessionCurrent(services, user)) return null;
  const response = await during("request", fetch(url, {
    headers: { Authorization: `Bearer ${token}`, ...(appCheck ? { "X-Firebase-AppCheck": appCheck } : {}) },
    cache: "no-store",
    signal,
  }));
  if (!response.ok) throw new CourseRidersError("http", response.status);
  return during("response", response.json().then(parse));
}

function parseVoiceRoom(value: unknown): VoiceRoom {
  const body = value as Partial<VoiceRoom> | null;
  if (typeof body?.voiceStatus !== "string" || typeof body.linked !== "boolean" || !Array.isArray(body.riders)
    || typeof body.riderCount !== "number" || !body.self) {
    throw new Error("voice-room/invalid-response");
  }
  return {
    voiceStatus: body.voiceStatus, linked: body.linked, riderCount: body.riderCount, voiceCount: body.voiceCount ?? null,
    channel: body.channel ?? null, self: body.self, riders: body.riders,
    otherVoiceCount: body.otherVoiceCount ?? 0, joinUrl: body.joinUrl ?? null,
  };
}

function parseOverview(value: unknown): CourseOverview {
  const body = value as Partial<CourseOverview> | null;
  if (typeof body?.voiceStatus !== "string" || !Array.isArray(body.courses)) throw new Error("voice-room/invalid-response");
  return { voiceStatus: body.voiceStatus, courses: body.courses };
}

/**
 * query 에 course 가 있으면 주행 전에 그 코스의 라이더를, 비면 지금 달리는 방을, 달리는 방이 없으면 전체 코스 현황까지 조회한다.
 * `alwaysOverview` 는 코스 현황을 보겠다고 밝힌 화면이다. query 가 비면 달리는 방이 있어도 전체 현황을 함께 조회한다.
 * 화면에 들어올 때, query 가 바뀔 때, 다시 보일 때, `refresh` 를 부를 때만 조회한다. 주기 조회와 자동 재시도는 없다.
 * 조회에 실패하면 이전에 받은 값은 버리고 이번에 받은 것만 둔다.
 */
export function useVoiceRoom(user: User | null, query = "", alwaysOverview = false) {
  const services = useFirebaseServices();
  const origin = worldHttpOrigin(services.auth?.app?.options.projectId);
  // 다른 탭으로 가 살려 둔 화면은 보일 때 다시 조회한다.
  const shown = useRetainedPageVisible();
  const [state, setState] = useState<{
    services: FirebaseServices; uid: string; query: string; alwaysOverview: boolean;
    room: VoiceRoom | null; overview: CourseOverview | null; failed: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = useRef(() => {});
  /** 이어지는 실패는 처음 한 번만 남긴다. 계정·세션·조회 대상이 바뀌면 새로 센다. */
  const failing = useRef(false);
  useEffect(() => { failing.current = false; }, [user?.uid, services, query, alwaysOverview]);

  useEffect(() => {
    if (!origin || !user || !shown) return undefined;
    let controller: AbortController | null = null;
    const scope = { services, uid: user.uid, query, alwaysOverview };

    const stop = () => {
      controller?.abort();
      controller = null;
      setBusy(false);
    };
    const load = async () => {
      stop();
      const current = new AbortController();
      controller = current;
      setBusy(true);
      const timeout = window.setTimeout(() => current.abort(), REQUEST_TIMEOUT_MS);
      const url = `${origin}/course-riders`;
      let room: VoiceRoom | null = null;
      let overview: CourseOverview | null = null;
      let route: "room" | "overview" = "room";
      try {
        room = await fetchCourseRiders(query ? `${url}?${query}` : url, user, services, current.signal, parseVoiceRoom);
        if (room && !query && (alwaysOverview || room.riders.length === 0)) {
          route = "overview";
          overview = await fetchCourseRiders(`${url}/overview`, user, services, current.signal, parseOverview);
          if (!overview) room = null;
        }
        if (controller !== current) return;
        if (room && sessionCurrent(services, user)) {
          failing.current = false;
          setState({ ...scope, room, overview, failed: false });
        }
      } catch (error) {
        if (controller !== current) return;
        if (sessionCurrent(services, user)) {
          const { step, status } = error instanceof CourseRidersError ? error : { step: "response", status: undefined };
          if (!failing.current) {
            logClientError("voiceRoom.poll", error, { route, step, status }, services, services.auth.currentUser);
          }
          failing.current = true;
          // 권한이 거절되면 방금 받은 방의 라이더·음성·Discord 링크도 버린다.
          const rejected = status === 401 || status === 403;
          // 코스 현황 주소는 현황을 못 받았을 때 본인 방으로 대신하지 않는다.
          setState({ ...scope, room: rejected || alwaysOverview ? null : room, overview: null, failed: true });
        }
      } finally {
        window.clearTimeout(timeout);
        if (controller === current) setBusy(false);
      }
    };
    const sync = () => {
      if (document.visibilityState === "visible") void load();
      else stop();
    };

    reload.current = () => void load();
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      reload.current = () => {};
      stop();
    };
  }, [origin, user, services, query, alwaysOverview, shown]);

  const refresh = useCallback(() => reload.current(), []);
  const own = state && state.services === services && state.uid === user?.uid && state.query === query
    && state.alwaysOverview === alwaysOverview ? state : null;
  return {
    available: origin !== undefined, room: own?.room ?? null, overview: own?.overview ?? null, failed: own?.failed ?? false,
    busy, refresh,
  };
}
