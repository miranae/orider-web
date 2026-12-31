import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { isEmulatorRuntime } from "../../services/runtimeConfig";

export const VOICE_ROOM_POLL_MS = 5_000;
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

async function fetchCourseRiders(
  url: string, user: User, getAppCheckToken: FirebaseServices["getAppCheckToken"], signal: AbortSignal,
): Promise<unknown> {
  const [token, appCheck] = await Promise.all([user.getIdToken(), getAppCheckToken()]);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, ...(appCheck ? { "X-Firebase-AppCheck": appCheck } : {}) },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`voice-room/http-${response.status}`);
  return response.json();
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

/** query 에 course 가 있으면 주행 전에 그 코스의 라이더를, 비면 지금 달리는 방을, 달리는 방이 없으면 전체 코스 현황까지 조회한다. 화면이 보이는 동안에만 조회한다. 앞 요청이 끝난 뒤 다음 조회를 예약해 겹치지 않는다. */
export function useVoiceRoom(user: User | null, query = "") {
  const { auth, getAppCheckToken } = useFirebaseServices();
  const origin = worldHttpOrigin(auth?.app?.options.projectId);
  const [state, setState] = useState<{ uid: string; query: string; room: VoiceRoom | null; overview: CourseOverview | null; failed: boolean } | null>(null);

  useEffect(() => {
    if (!origin || !user) return undefined;
    let timer: number | undefined;
    let controller: AbortController | null = null;

    const stop = () => {
      window.clearTimeout(timer);
      controller?.abort();
      controller = null;
    };
    const poll = async () => {
      const current = new AbortController();
      controller = current;
      const timeout = window.setTimeout(() => current.abort(), REQUEST_TIMEOUT_MS);
      try {
        const url = `${origin}/course-riders`;
        const room = parseVoiceRoom(await fetchCourseRiders(query ? `${url}?${query}` : url, user, getAppCheckToken, current.signal));
        const overview = !query && room.riders.length === 0
          ? parseOverview(await fetchCourseRiders(`${url}/overview`, user, getAppCheckToken, current.signal))
          : null;
        if (controller !== current) return;
        setState({ uid: user.uid, query, room, overview, failed: false });
      } catch {
        if (controller !== current) return;
        setState(previous => {
          const last = previous?.uid === user.uid && previous.query === query ? previous : null;
          return { uid: user.uid, query, failed: true, room: last?.room ?? null, overview: last?.overview ?? null };
        });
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
  }, [origin, user, getAppCheckToken, query]);

  const own = state && state.uid === user?.uid && state.query === query ? state : null;
  return { available: origin !== undefined, room: own?.room ?? null, overview: own?.overview ?? null, failed: own?.failed ?? false };
}
