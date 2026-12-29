import { useEffect, useRef, useState } from "react";
import type { WorldEventFrame } from "../../ride-world/useWorldEvent";
import type { EventObserverLocation } from "./eventObserver";
import { worldSensors } from "./worldSamples";

/** 월드 프레임의 센서 값. 프레임이 끊겨도 만료되면 지우도록 1초마다 다시 본다. */
export function useWorldSensors(frame: WorldEventFrame | null, locations: readonly EventObserverLocation[], byBib: boolean) {
  const received = useRef<{frame: WorldEventFrame; at: number} | null>(null);
  if (frame && received.current?.frame !== frame) received.current = { frame, at: Date.now() };
  const [, setTick] = useState(0);
  const active = frame !== null;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick(v => v + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const serverNowMs = frame ? frame.updatedAt + Math.max(0, Date.now() - received.current!.at) : 0;
  return worldSensors(frame?.markers ?? [], locations, byBib, serverNowMs);
}
