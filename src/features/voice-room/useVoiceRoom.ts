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

/** 월드 서버는 운영 프로젝트에만 있다. */
function worldHttpOrigin(projectId: string | undefined): string | undefined {
  if (projectId === "miranae-orider-g1" && !isEmulatorRuntime()) return "https://world.orider.co.kr";
}

async function fetchVoiceRoom(
  origin: string, user: User, getAppCheckToken: FirebaseServices["getAppCheckToken"], query: string, signal: AbortSignal,
): Promise<VoiceRoom> {
  const [token, appCheck] = await Promise.all([user.getIdToken(), getAppCheckToken()]);
  const response = await fetch(`${origin}/course-riders${query ? `?${query}` : ""}`, {
    headers: { Authorization: `Bearer ${token}`, ...(appCheck ? { "X-Firebase-AppCheck": appCheck } : {}) },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`voice-room/http-${response.status}`);
  const body = await response.json() as Partial<VoiceRoom> | null;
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

/** query 에 course 가 있으면 주행 전에 그 코스의 라이더를, 비면 지금 달리는 방을 조회한다. 화면이 보이는 동안에만 조회한다. 앞 요청이 끝난 뒤 다음 조회를 예약해 겹치지 않는다. */
export function useVoiceRoom(user: User | null, query = "") {
  const { auth, getAppCheckToken } = useFirebaseServices();
  const origin = worldHttpOrigin(auth?.app?.options.projectId);
  const [state, setState] = useState<{ uid: string; query: string; room: VoiceRoom | null; failed: boolean } | null>(null);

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
        const room = await fetchVoiceRoom(origin, user, getAppCheckToken, query, current.signal);
        if (controller !== current) return;
        setState({ uid: user.uid, query, room, failed: false });
      } catch {
        if (controller !== current) return;
        setState(previous => ({
          uid: user.uid, query, failed: true,
          room: previous?.uid === user.uid && previous.query === query ? previous.room : null,
        }));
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
  return { available: origin !== undefined, room: own?.room ?? null, failed: own?.failed ?? false };
}
