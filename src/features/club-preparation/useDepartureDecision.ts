import { useEffect, useRef, useState } from "react";
import {
  isDepartureDecision, isDepartureVersion,
  type DepartureChange, type DepartureDecision, type DepartureRequest,
} from "../../services/clubMeetingDecision";
import type { ClubMeetingSnapshot } from "../../services/clubMeetings";
import { useClubMeetingsApi } from "./useClubMeetingsApi";
import { decisionErrorCode } from "./departureDecision";

type Read = { snapshot: ClubMeetingSnapshot; decision: DepartureDecision };
type Problem = "readFailed" | "savedRefreshFailed" | "conflict" | "invalid" | "uncertain" | "accessChanged";

export function useDepartureDecision(
  snapshot: ClubMeetingSnapshot,
  enabled: boolean,
  start: number,
  reloadSnapshot: () => Promise<ClubMeetingSnapshot | undefined>,
) {
  const api = useClubMeetingsApi();
  const [read, setRead] = useState<Read>();
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  const [retryRequest, setRetryRequest] = useState<DepartureRequest>();
  const [cancelVersion, setCancelVersion] = useState<number>();
  const [refresh, setRefresh] = useState(0);
  const floor = useRef(0);
  const savedSinceRead = useRef(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  const active = enabled && isDepartureDecision(snapshot.departureDecision);
  const decision = active && read?.snapshot === snapshot && !reading ? read.decision : undefined;
  const cancelUnconfirmed = cancelVersion !== undefined && (!isDepartureDecision(snapshot.departureDecision)
    || snapshot.departureDecision.version <= cancelVersion);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setReading(true);
    void api.getClubMeetingDecision(snapshot.eventId).then(next => {
      if (!current) return;
      if (!isDepartureDecision(next) || next.version < Math.max(floor.current, snapshot.departureDecision!.version)) {
        throw new Error("Invalid or stale departure decision");
      }
      floor.current = next.version;
      setRead({ snapshot, decision: next });
      savedSinceRead.current = false;
      setProblem(previous => previous === "readFailed" ||
        (previous === "savedRefreshFailed" && snapshot.departureDecision!.version >= next.version) ? undefined : previous);
    }).catch(() => {
      if (!current) return;
      setRead(undefined);
      const failure = savedSinceRead.current ? "savedRefreshFailed" : "readFailed";
      setProblem(previous => previous ?? failure);
    }).finally(() => { if (current) setReading(false); });
    return () => { current = false; };
  }, [api, active, snapshot, refresh]);

  const nextDecisionAt = decision?.nextDecisionAtMs;
  const delegateExpiry = decision?.delegate?.expiresAtMs;
  useEffect(() => {
    if (!active) return;
    const refreshDecision = () => {
      setRead(undefined);
      setRefresh(value => value + 1);
    };
    const wake = () => { if (!document.hidden) refreshDecision(); };
    const now = Date.now();
    const future = [start, nextDecisionAt ?? 0, delegateExpiry ?? 0].filter(time => time > now);
    const timer = future.length
      ? window.setTimeout(refreshDecision, Math.min(2_147_483_647, Math.min(...future) - now))
      : undefined;
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [active, start, nextDecisionAt, delegateExpiry]);

  const refreshLatest = async (saved = false, discardUncertain = false) => {
    setRead(undefined);
    try {
      const latest = await reloadSnapshot();
      if (!latest || !isDepartureDecision(latest.departureDecision) || latest.departureDecision.version < floor.current) {
        throw new Error("Departure snapshot has not caught up");
      }
      if (discardUncertain && mounted.current) {
        setRetryRequest(undefined);
        setCancelVersion(undefined);
        setProblem(undefined);
      }
    } catch {
      if (mounted.current) setProblem(previous => saved ? "savedRefreshFailed" : previous ?? "readFailed");
    } finally {
      if (mounted.current) setRefresh(value => value + 1);
    }
  };

  const send = async (request: DepartureRequest) => {
    if (busy.current || !active) return;
    busy.current = true;
    setSaving(true);
    setProblem(undefined);
    setRetryRequest(undefined);
    if (request.action === "cancel") setCancelVersion(request.expectedVersion);
    let saved = false;
    try {
      const mutate = request.action === "set" || request.action === "clear"
        ? api.setClubMeetingDelegate : api.decideClubMeetingDeparture;
      const receipt = await mutate(request);
      if (!mounted.current) return;
      if (receipt?.eventId !== request.eventId || !isDepartureVersion(receipt.version)
          || receipt.version <= request.expectedVersion) throw new Error("Invalid departure receipt");
      floor.current = Math.max(floor.current, receipt.version);
      savedSinceRead.current = true;
      saved = true;
    } catch (error) {
      if (!mounted.current) return;
      const code = decisionErrorCode(error);
      if (request.action === "cancel" && ["aborted", "permission-denied", "unauthenticated", "not-found", "failed-precondition", "invalid-argument"].includes(code)) {
        setCancelVersion(undefined);
      }
      switch (code) {
        case "aborted": setProblem("conflict"); break;
        case "permission-denied":
        case "unauthenticated":
        case "not-found":
        case "failed-precondition": setProblem("accessChanged"); break;
        case "invalid-argument": setProblem("invalid"); break;
        default:
          setProblem("uncertain");
          setRetryRequest(request);
      }
    } finally {
      if (mounted.current) {
        await refreshLatest(saved);
        if (mounted.current) setSaving(false);
      }
      busy.current = false;
    }
  };

  const isAllowed = (action: DepartureChange["action"]) => !!decision
    && snapshot.rideStatus !== "CANCELLED" && snapshot.rideStatus !== "LIVE" && snapshot.rideStatus !== "FINISHED"
    && Date.now() < start && decision.allowedActions.includes(action);

  function submit(change: DepartureChange) {
    if (!decision || retryRequest || saving || problem === "savedRefreshFailed" || !isAllowed(change.action)) return;
    void send({ ...change, eventId: snapshot.eventId, expectedVersion: decision.version, requestId: crypto.randomUUID() });
  }

  return {
    decision, reading, saving, problem, cancelUnconfirmed, submit,
    reload: () => { if (!busy.current) void refreshLatest(false, true); },
    retry: retryRequest && isAllowed(retryRequest.action)
      ? () => { if (isAllowed(retryRequest.action)) void send(retryRequest); } : undefined,
    awaitingResolution: !!retryRequest || problem === "savedRefreshFailed",
  };
}

export type DepartureController = ReturnType<typeof useDepartureDecision>;
