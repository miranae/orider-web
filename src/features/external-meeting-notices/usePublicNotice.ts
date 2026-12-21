import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { callExternalNotice, noticeErrorCode } from "../../services/externalMeetingNotices";
import type { PublicNotice } from "./contract";
import { observeNoticeLifecycle } from "./noticeLifecycle";

type Result =
  | { status: "loading" | "unavailable" | "offline" | "rate" | "error" }
  | { status: "available"; notice: PublicNotice };

export function usePublicNotice(noticeId: string) {
  const services = useFirebaseServices();
  const [state, setState] = useState<Result>({ status: "loading" });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let generation = 0;
    let scheduled: ReturnType<typeof setTimeout>;
    let limitedUntil = 0;
    const clear = (): Result => ({ status: navigator.onLine ? "loading" : "offline" });
    function invalidate() {
      generation += 1;
      clearTimeout(scheduled);
      // Clear before a pagehide snapshot can enter the back/forward cache.
      flushSync(() => setState(clear()));
    }
    function refresh() {
      const request = ++generation;
      clearTimeout(scheduled);
      setState(clear());
      if (document.hidden || !navigator.onLine) return;
      if (Date.now() < limitedUntil) {
        setState({ status: "rate" });
        return;
      }
      // Visibility, focus and pageshow may all describe the same return.
      scheduled = setTimeout(async () => {
        try {
          const notice = await callExternalNotice(services, "getPublicExternalNotice", { noticeId });
          if (request === generation) setState({ status: "available", notice });
        } catch (error) {
          if (request !== generation) return;
          const code = noticeErrorCode(error);
          if (code === "functions/resource-exhausted") limitedUntil = Date.now() + 60_000;
          setState({ status: code === "functions/not-found" ? "unavailable"
            : code === "functions/resource-exhausted" ? "rate" : "error" });
        }
      }, 50);
    }
    refresh();
    const stop = observeNoticeLifecycle(invalidate, refresh);
    const poll = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) refresh();
    }, 60_000);
    return () => {
      stop();
      window.clearInterval(poll);
      clearTimeout(scheduled);
      generation += 1;
    };
  }, [services, noticeId, revision]);

  return { state, retry: () => {
    setState({ status: "loading" });
    setRevision(value => value + 1);
  } };
}
