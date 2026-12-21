import { useLayoutEffect, useRef, useState } from "react";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { applyClubMeetingSource, compareClubMeetingSource } from "../../services/clubMeetingSource";
import {
  sourceApplyRequest, type SourceApplyRequest, type SourceApplyResult, type SourceComparison, type SourceReviewTarget,
} from "../../services/clubMeetingSourceReview";

type ReviewMessage = "lookupFailed" | "recheck" | "accessLost" | "invalidSave" | "recovery";

function restore(key: string, target: SourceReviewTarget): SourceApplyRequest | undefined {
  try {
    const parsed = sourceApplyRequest.safeParse(JSON.parse(sessionStorage.getItem(key) ?? "null"));
    if (parsed.success && Object.entries(target).every(([name, value]) =>
      parsed.data[name as keyof SourceReviewTarget] === value)) return parsed.data;
  } catch {
    return undefined;
  }
}

export function sourceSaveError(error: unknown): ReviewMessage {
  const { code, details } = (error ?? {}) as { code?: string; details?: { reason?: string } };
  switch (code?.replace(/^functions\//, "")) {
    case "aborted": return "recheck";
    case "permission-denied":
    case "unauthenticated":
    case "not-found": return "accessLost";
    case "invalid-argument": return "invalidSave";
    case "failed-precondition":
      switch (details?.reason) {
        case "SOURCE_REQUEST_ID_CONFLICT":
          return "recovery";
        case "SOURCE_LINK_CONFLICT":
          return "accessLost";
        default:
          return "recheck";
      }
    default: return "recovery";
  }
}

export function useMeetingSourceReview(
  target: SourceReviewTarget, uid: string, onBusy: (busy: boolean) => void, reload: () => Promise<unknown>,
) {
  const services = useFirebaseServices();
  const key = `meeting-source-v2:${JSON.stringify([uid, target.groupId, target.eventId, target.sourceKey])}`;
  const [pending, setPending] = useState(() => restore(key, target));
  const [reportedCancellation, setReportedCancellation] = useState(false);
  const [comparison, setComparison] = useState<SourceComparison>();
  const [result, setResult] = useState<SourceApplyResult>();
  const [message, setMessage] = useState<ReviewMessage>();
  const [phase, setPhase] = useState<"compare" | "apply">();
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [reloadFailed, setReloadFailed] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (inFlight.current) onBusy(false);
    };
  }, [onBusy]);

  async function run(next: NonNullable<typeof phase>, task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPhase(next);
    onBusy(true);
    setMessage(undefined);
    try {
      await task();
    } finally {
      inFlight.current = false;
      if (active.current) {
        setPhase(undefined);
        onBusy(false);
      }
    }
  }

  async function compare(revision: number) {
    if (pending) return;
    await run("compare", async () => {
      setComparison(undefined);
      setResult(undefined);
      setReportedCancellation(false);
      try {
        const response = await compareClubMeetingSource(target, services);
        if (!active.current) return;
        setComparison(response);
        const candidate = response.items.scheduleStatus.candidate;
        setReportedCancellation(candidate.confirmed && candidate.value === "cancellation_reported");
        if (response.meetingRevision !== revision) await refresh();
      } catch (error) {
        if (active.current) setMessage(sourceSaveError(error) === "accessLost" ? "accessLost" : "lookupFailed");
      }
    });
  }

  async function refresh() {
    try {
      const latest = await reload();
      if (active.current) setReloadFailed(!latest);
    } catch {
      if (active.current) setReloadFailed(true);
    }
  }

  async function save(request: SourceApplyRequest) {
    await run("apply", async () => {
      setPending(request);
      try {
        sessionStorage.setItem(key, JSON.stringify(request));
      } catch {
        setMemoryOnly(true);
      }
      let response: SourceApplyResult;
      try {
        response = await applyClubMeetingSource(request, services);
      } catch (error) {
        const failure = sourceSaveError(error);
        if (active.current) setMessage(failure);
        if (failure !== "recovery") {
          if (active.current) setReportedCancellation(false);
          clearPending();
        }
        return;
      }
      clearPending();
      if (active.current) {
        setResult(response);
        await refresh();
      }
    });
  }

  function clearPending() {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage can be disabled in the embedded browser.
    }
    if (active.current) {
      setPending(undefined);
      setComparison(undefined);
      setMemoryOnly(false);
    }
  }

  return { comparison, reportedCancellation, result, pending, message, phase, memoryOnly, reloadFailed, compare, save, refresh };
}
