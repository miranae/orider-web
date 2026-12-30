import type { WorldEventFrame } from "./useWorldEvent";

export const SPECTATOR_DIAGNOSTIC_INTERVAL_MS = 30_000;
export const spectatorDiagnosticNow = () => Math.round(performance.now());

type Stage = "first_frame" | "first_applied" | "summary" | "final";
type PositionSample = { uid: string; sampledAtMs: number };

export function spectatorViewDiagnostics(
  eventId: string, socket: WebSocket, connectedAt: number, disconnectedAt: number | null,
  mapDisconnectedAt: number | null, onMapRecovered: () => void,
) {
  const frames = new WeakSet<WorldEventFrame>();
  const receivedSamples = new Map<string, number>();
  const renderedSamples = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let revision = 0;
  let appliedRevision: number | null = null;
  let firstPositionMs: number | null = null;
  let firstAppliedMs: number | null = null;
  let reconnectMs: number | null = null;
  let mapRecoveryMs: number | null = null;
  let receivedFrames = 0, receivedBytes = 0, appliedUpdates = 0;
  let lastReceiveAt: number | null = null, lastApplyAt: number | null = null;
  let maxReceiveGapMs = 0, maxApplyGapMs = 0;
  let windowStartedAt = connectedAt;

  function report(stage: Stage, now: number) {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({
        v: 1, type: "event_view_diagnostic", eventId, stage, revision, receivedFrames, receivedBytes,
        appliedUpdates, appliedRevision, firstPositionMs, firstAppliedMs, reconnectMs, mapRecoveryMs, windowMs: now - windowStartedAt,
        maxReceiveGapMs: Math.max(maxReceiveGapMs, now - Math.max(windowStartedAt, lastReceiveAt ?? connectedAt)),
        maxApplyGapMs: Math.max(maxApplyGapMs, now - Math.max(windowStartedAt, lastApplyAt ?? connectedAt)),
      }));
    } catch {
      // 진단 프레임 전송 실패는 관전 연결에 영향을 주지 않는다.
    }
    if (stage === "summary") {
      receivedFrames = receivedBytes = appliedUpdates = 0;
      maxReceiveGapMs = maxApplyGapMs = 0;
      windowStartedAt = now;
    }
  }

  return {
    receive(frame: WorldEventFrame, bytes: number) {
      if (frame.spectatorDiagnostics !== true) return;
      const firstFrame = revision === 0;
      const now = spectatorDiagnosticNow();
      revision = frame.revision;
      frames.add(frame);
      receivedBytes += bytes;
      let hasNewPosition = false;
      for (const marker of frame.markers) {
        // 실내 마커는 GPS 좌표 없이 코스 위치만 있다.
        const located = Number.isFinite(marker?.courseRatio) || Number.isFinite(marker?.lat) && Number.isFinite(marker?.lon);
        if (!marker?.uid || !located || !Number.isFinite(marker.capturedAt) || marker.capturedAt <= (receivedSamples.get(marker.uid) ?? 0)) continue;
        receivedSamples.set(marker.uid, marker.capturedAt);
        hasNewPosition = true;
      }
      if (hasNewPosition) {
        receivedFrames++;
        if (firstPositionMs === null) firstPositionMs = now - connectedAt;
        maxReceiveGapMs = Math.max(maxReceiveGapMs, now - (lastReceiveAt ?? connectedAt));
        lastReceiveAt = now;
      }
      if (firstFrame) {
        reconnectMs = disconnectedAt === null ? null : now - disconnectedAt;
        report("first_frame", now);
        timer = setInterval(() => report("summary", spectatorDiagnosticNow()), SPECTATOR_DIAGNOSTIC_INTERVAL_MS);
      }
    },

    mapRendered(frame: WorldEventFrame, samples: PositionSample[]) {
      if (!frames.has(frame)) return;
      const matching = new Map(frame.markers.map(marker => [marker?.uid, marker?.capturedAt]));
      let hasNewPosition = false;
      for (const {uid, sampledAtMs} of samples) {
        if (matching.get(uid) !== sampledAtMs || sampledAtMs <= (renderedSamples.get(uid) ?? 0)) continue;
        renderedSamples.set(uid, sampledAtMs);
        hasNewPosition = true;
      }
      if (!hasNewPosition) return;
      const now = spectatorDiagnosticNow();
      appliedUpdates++;
      appliedRevision = Math.max(appliedRevision ?? 0, frame.revision);
      maxApplyGapMs = Math.max(maxApplyGapMs, now - (lastApplyAt ?? connectedAt));
      lastApplyAt = now;
      if (firstAppliedMs === null) {
        firstAppliedMs = now - connectedAt;
        mapRecoveryMs = mapDisconnectedAt === null ? null : now - mapDisconnectedAt;
        onMapRecovered();
        report("first_applied", now);
      }
    },

    stop(flush: boolean) {
      clearInterval(timer);
      if (flush && revision > 0 && (receivedBytes > 0 || appliedUpdates > 0)) report("final", spectatorDiagnosticNow());
    },
  };
}
