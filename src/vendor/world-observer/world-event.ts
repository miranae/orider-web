/**
 * 월드 서버 `/events` 메시지를 옵저버 입력으로 바꾼다. 접속과 인증은 호스트가 하고 받은 메시지만 넘긴다.
 * 회원·운영자·공개 관전 프레임을 모두 받는다. 모르는 메시지와 이름은 읽지 않는다.
 */
import type { ObserverRider } from "./types";

type Marker = Record<string, unknown> & { id: string };
/** `updated`: 주행자가 바뀌었을 수 있다. `resync`: 순서가 끊겼으니 다시 구독한다. `ignored`: 그 밖. */
export type WorldEventResult = "updated" | "resync" | "ignored";

export interface WorldEventFeedOptions {
  /** 프레임에는 이름이 없다. 호스트가 아는 이름을 붙인다. */
  name?: (uid: string) => string | undefined;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isMarker = (value: unknown): value is Marker => typeof value === "object" && value !== null && typeof (value as Marker).id === "string";
const markersIn = (value: unknown) => Array.isArray(value) ? value.filter(isMarker) : [];

export function createWorldEventFeed({name}: WorldEventFeedOptions = {}) {
  const markers = new Map<string, Marker>();
  let order: string[] = [];
  let revision: number | null = null;
  let eventId: unknown;
  let serverNowMs = 0;

  function reset() {
    markers.clear();
    order = [];
    revision = null;
  }

  function toRider(marker: Marker, nowMs: number): ObserverRider | null {
    const {lat, lon, capturedAt, speedMps, heading, progressM, rank, gapToLeaderM, leaderGapExpiresAtMs} = marker;
    if (!finite(lat) || Math.abs(lat) > 90 || !finite(lon) || Math.abs(lon) > 180 || !finite(capturedAt) || capturedAt > nowMs + 2000) return null;
    const uid = typeof marker.uid === "string" ? marker.uid : marker.id;
    const gapLive = !finite(leaderGapExpiresAtMs) || nowMs < leaderGapExpiresAtMs;
    return {
      uid,
      name: name?.(uid),
      sampledAtMs: capturedAt,
      lat,
      lng: lon,
      courseM: finite(progressM) && progressM >= 0 ? progressM : null,
      speedMps: finite(speedMps) && speedMps >= 0 && speedMps <= 100 ? speedMps : null,
      headingDeg: finite(heading) && heading >= 0 && heading < 360 ? heading : null,
      rank: Number.isInteger(rank) && (rank as number) >= 1 ? rank as number : null,
      gapToLeaderM: gapLive && finite(gapToLeaderM) && gapToLeaderM >= 0 ? gapToLeaderM : null,
      status: marker.eventStatus === "lost_signal" ? "LOST_SIGNAL" : marker.status === "paused" ? "STOPPED" : "RIDING",
    };
  }

  return {
    apply(message: unknown): WorldEventResult {
      const frame = message as Record<string, unknown> | null;
      if (frame?.type !== "event_snapshot" && frame?.type !== "event_delta") return "ignored";
      if (frame.type === "event_snapshot") {
        reset();
        eventId = frame.eventId;
        for (const marker of markersIn(frame.markers)) markers.set(marker.id, marker);
        order = [...markers.keys()];
      } else {
        if (revision === null || frame.eventId !== eventId || frame.revision !== revision + 1) {
          reset();
          return "resync";
        }
        for (const id of Array.isArray(frame.remove) ? frame.remove : []) markers.delete(id as string);
        for (const marker of markersIn(frame.add)) markers.set(marker.id, marker);
        if (Array.isArray(frame.order)) order = frame.order as string[];
      }
      revision = finite(frame.revision) ? frame.revision : null;
      if (finite(frame.updatedAt)) serverNowMs = frame.updatedAt;
      return "updated";
    },
    /** 서버 순서의 주행자. 지난 격차는 비운다. */
    riders(nowMs = serverNowMs): ObserverRider[] {
      return order.flatMap(id => {
        const marker = markers.get(id);
        const rider = marker && toRider(marker, nowMs);
        return rider ? [rider] : [];
      });
    },
    /** 마지막 프레임의 서버 시각 */
    get serverNowMs() { return serverNowMs; },
    reset,
  };
}
export type WorldEventFeed = ReturnType<typeof createWorldEventFeed>;
