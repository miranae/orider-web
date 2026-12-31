import { useEffect, useState } from "react";
import type { User } from "firebase/auth";

export const VOICE_ROOM_POLL_MS = 5_000;
const REQUEST_TIMEOUT_MS = 10_000;

export interface VoiceRoomRider {
  name: string;
  self: boolean;
  voice: { muted: boolean; deafened: boolean; joinedAt: number | null } | null;
}

export interface VoiceRoom {
  linked: boolean;
  channel: { name: string } | null;
  self: { inVoice: boolean; muted: boolean; deafened: boolean };
  riders: VoiceRoomRider[];
  otherVoiceCount: number;
  joinUrl: string | null;
}

export function voiceApiUrl(): string {
  return (import.meta.env.VITE_VOICE_API_URL ?? "").trim().replace(/\/+$/, "");
}

async function fetchVoiceRoom(baseUrl: string, user: User, course: string | null, signal: AbortSignal): Promise<VoiceRoom> {
  const token = await user.getIdToken();
  const query = course === null ? "" : `?course=${encodeURIComponent(course)}`;
  const response = await fetch(`${baseUrl}/v1/room${query}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`voice-room/http-${response.status}`);
  const body = await response.json() as Partial<VoiceRoom> | null;
  if (typeof body?.linked !== "boolean" || !Array.isArray(body.riders) || !body.self) {
    throw new Error("voice-room/invalid-response");
  }
  return {
    linked: body.linked, channel: body.channel ?? null, self: body.self, riders: body.riders,
    otherVoiceCount: body.otherVoiceCount ?? 0, joinUrl: body.joinUrl ?? null,
  };
}

/** course 가 있으면 주행 전에 그 코스의 라이더를 조회한다. 화면이 보이는 동안에만 조회한다. 앞 요청이 끝난 뒤 다음 조회를 예약해 겹치지 않는다. */
export function useVoiceRoom(user: User | null, course: string | null = null) {
  const [state, setState] = useState<{ uid: string; course: string | null; room: VoiceRoom | null; failed: boolean } | null>(null);
  const baseUrl = voiceApiUrl();

  useEffect(() => {
    if (!baseUrl || !user) return undefined;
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
        const room = await fetchVoiceRoom(baseUrl, user, course, current.signal);
        if (controller !== current) return;
        setState({ uid: user.uid, course, room, failed: false });
      } catch {
        if (controller !== current) return;
        setState(previous => ({
          uid: user.uid, course, failed: true,
          room: previous?.uid === user.uid && previous.course === course ? previous.room : null,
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
  }, [baseUrl, user, course]);

  const own = state && state.uid === user?.uid && state.course === course ? state : null;
  return { available: baseUrl !== "", room: own?.room ?? null, failed: own?.failed ?? false };
}
