import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useRetainedPageVisible } from "../../contexts/RetainedPageContext";
import { logClientError } from "../../services/errorLogger";
import { isEmulatorRuntime } from "../../services/runtimeConfig";

/** 앱의 음성방 행과 같은 주기. */
export const VOICE_ROOM_POLL_MS = 10_000;
export const VOICE_OVERVIEW_POLL_MS = 30_000;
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

/** 월드 서버는 운영 프로젝트에만 있다. */
export function worldHttpOrigin(projectId: string | undefined): string | undefined {
  if (projectId === "miranae-orider-g1" && !isEmulatorRuntime()) return "https://world.orider.co.kr";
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
  const during = <R>(step: FailedStep, work: Promise<R>) => work.catch(() => {
    throw new CourseRidersError(signal.aborted ? "timeout" : step);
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
 * 화면이 보이는 동안에만 조회한다. 앞 요청이 끝난 뒤 다음 조회를 예약해 겹치지 않는다.
 */
export function useVoiceRoom(user: User | null, query = "") {
  const services = useFirebaseServices();
  const origin = worldHttpOrigin(services.auth?.app?.options.projectId);
  // 다른 탭으로 가 살려 둔 화면은 값을 둔 채 조회를 멈춘다.
  const shown = useRetainedPageVisible();
  const [state, setState] = useState<{
    services: FirebaseServices; uid: string; query: string;
    room: VoiceRoom | null; overview: CourseOverview | null; failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!origin || !user || !shown) return undefined;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let overview: CourseOverview | null = null;
    let overviewAt = 0;
    /** 이어지는 실패는 처음 한 번만 남긴다. */
    let failing = false;
    const scope = { services, uid: user.uid, query };

    const stop = () => {
      window.clearTimeout(timer);
      controller?.abort();
      controller = null;
    };
    const poll = async () => {
      const current = new AbortController();
      controller = current;
      const timeout = window.setTimeout(() => current.abort(), REQUEST_TIMEOUT_MS);
      const url = `${origin}/course-riders`;
      let room: VoiceRoom | null = null;
      let route: "room" | "overview" = "room";
      const lastOf = (previous: typeof state) =>
        previous?.services === services && previous.uid === user.uid && previous.query === query ? previous : null;
      try {
        room = await fetchCourseRiders(query ? `${url}?${query}` : url, user, services, current.signal, parseVoiceRoom);
        if (room && (query || room.riders.length > 0)) {
          overview = null;
        } else if (room && (!overview || Date.now() - overviewAt >= VOICE_OVERVIEW_POLL_MS)) {
          route = "overview";
          const next = await fetchCourseRiders(`${url}/overview`, user, services, current.signal, parseOverview);
          if (next) { overview = next; overviewAt = Date.now(); } else room = null;
        }
        if (controller !== current) return;
        if (room && sessionCurrent(services, user)) {
          failing = false;
          setState({ ...scope, room, overview, failed: false });
        }
      } catch (error) {
        if (controller !== current) return;
        if (sessionCurrent(services, user)) {
          const { step, status } = error instanceof CourseRidersError ? error : { step: "response", status: undefined };
          if (!failing) logClientError("voiceRoom.poll", error, { route, step, status }, services, services.auth.currentUser);
          failing = true;
          // 권한이 거절되면 이전에 받은 라이더·음성·Discord 링크를 버린다.
          const rejected = status === 401 || status === 403;
          if (rejected) overview = null;
          setState(previous => {
            const last = lastOf(previous);
            if (rejected) return { ...scope, room: null, overview: null, failed: true };
            // 방 응답을 받았으면 그 값이 정본이다. 비었다고 한 방을 이전 방으로 되돌리지 않는다.
            if (room) return { ...scope, room, overview: room.riders.length === 0 && !query ? last?.overview ?? null : null, failed: true };
            return { ...scope, room: last?.room ?? null, overview: last?.overview ?? null, failed: true };
          });
        }
      } finally {
        window.clearTimeout(timeout);
      }
      timer = window.setTimeout(() => void poll(), VOICE_ROOM_POLL_MS);
    };
    const sync = () => {
      stop();
      if (document.visibilityState === "visible") void poll();
    };

    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      stop();
    };
  }, [origin, user, services, query, shown]);

  const own = state && state.services === services && state.uid === user?.uid && state.query === query ? state : null;
  return { available: origin !== undefined, room: own?.room ?? null, overview: own?.overview ?? null, failed: own?.failed ?? false };
}
