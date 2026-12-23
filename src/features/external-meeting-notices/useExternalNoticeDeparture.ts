import { useCallback, useEffect, useRef, useState } from "react";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { callExternalNotice, noticeErrorCode, type DepartureRequest } from "../../services/externalMeetingNotices";
import type { DepartureDecisionInput, DepartureDetail, DepartureReceipt } from "./contract";
import { observeNoticeLifecycle } from "./noticeLifecycle";
import type { NoticeText } from "./text";

export type DepartureIntent = DepartureDecisionInput
  | { delegateUid: string; allowCancel: boolean }
  | { clear: true };

function requestFor(detail: DepartureDetail, intent: DepartureIntent): DepartureRequest {
  const input = {
    noticeId: detail.noticeId,
    requestId: crypto.randomUUID(),
    expectedVersion: detail.version,
    expectedDecisionVersion: detail.decisionVersion,
    expectedDelegationVersion: detail.delegationVersion,
  };
  if ("clear" in intent) return { route: "clearExternalNoticeDelegate", input };
  if ("delegateUid" in intent) return { route: "setExternalNoticeDelegate", input: { ...input, ...intent } };
  return { route: "decideExternalNoticeDeparture", input: { ...input, ...intent } };
}

const errors = new Map<unknown, keyof NoticeText>([
  ["functions/aborted", "conflict"],
  ["functions/already-exists", "already"],
  ["functions/failed-precondition", "precondition"],
  ["functions/invalid-argument", "invalid"],
  ["functions/not-found", "unavailable"],
  ["functions/permission-denied", "unavailable"],
  ["functions/unauthenticated", "unavailable"],
]);

export function isMyDelegation(detail: DepartureDetail) {
  return !!detail.delegation && "assignedToMe" in detail.delegation;
}

export function useExternalNoticeDeparture(
  groupId: string, noticeId: string | undefined, delegated: boolean, revision?: number,
  onRetrySettled?: (version?: number) => Promise<void>,
) {
  const services = useFirebaseServices();
  const [detail, setDetail] = useState<DepartureDetail>();
  const [receipt, setReceipt] = useState<DepartureReceipt>();
  const [readError, setReadError] = useState<keyof NoticeText>();
  const [message, setMessage] = useState<keyof NoticeText>();
  const [recovery, setRecovery] = useState<{
    request: DepartureRequest;
    viewer: typeof services.auth.currentUser;
  }>();
  const [writing, setWriting] = useState(false);
  const [reading, setReading] = useState(true);
  const mounted = useRef(false);
  const generation = useRef(0);
  const writeLock = useRef(false);
  const current = useRef<DepartureDetail | undefined>(undefined);
  const minimum = useRef<DepartureReceipt | undefined>(undefined);
  const viewer = services.auth.currentUser;
  const pending = recovery && recovery.viewer === viewer && recovery.request.input.noticeId === noticeId
    ? recovery.request : undefined;

  const invalidate = useCallback(() => {
    generation.current += 1;
    current.current = undefined;
    setDetail(undefined);
    setReading(false);
  }, []);

  const refresh = useCallback(async () => {
    invalidate();
    if (!noticeId || !navigator.onLine || document.hidden || writeLock.current) return;
    const epoch = generation.current;
    const isCurrent = () => mounted.current && epoch === generation.current && viewer === services.auth.currentUser;
    setReading(true);
    setReadError(undefined);
    try {
      const result = await callExternalNotice(services, "getExternalNoticeDeparture", { noticeId });
      const delegation = result.delegation;
      if (result.noticeId !== noticeId || result.groupId !== groupId ||
          (delegated ? !isMyDelegation(result) || !delegation || delegation.expiresAtMs <= Date.now() : isMyDelegation(result))) {
        throw { code: "functions/not-found" };
      }
      if (!isCurrent()) return;
      const previous = minimum.current;
      if (previous && (result.version < previous.version || result.decisionVersion < previous.decisionVersion ||
        result.delegationVersion < previous.delegationVersion)) throw new Error("stale_departure_detail");
      minimum.current = result;
      current.current = result;
      setDetail(result);
    } catch (error) {
      if (isCurrent()) setReadError(errors.get(noticeErrorCode(error)) ?? "error");
    } finally {
      if (isCurrent()) setReading(false);
    }
  }, [delegated, groupId, invalidate, noticeId, services, viewer]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const stop = observeNoticeLifecycle(invalidate, () => { void refresh(); });
    return () => {
      mounted.current = false;
      current.current = undefined;
      generation.current += 1;
      stop();
    };
  }, [invalidate, refresh, revision]);

  useEffect(() => {
    if (!detail) return;
    const now = Date.now();
    const deadlines = [detail.startsAtMs, detail.nextDecisionAtMs, detail.delegation?.expiresAtMs];
    const next = Math.min(...deadlines.filter((time): time is number => time != null && time > now));
    if (!Number.isFinite(next)) return;
    const id = window.setTimeout(() => void refresh(), Math.min(next - now, 2_147_483_647));
    return () => window.clearTimeout(id);
  }, [detail, refresh]);

  async function write(request: DepartureRequest, retrying = false) {
    if (writeLock.current || !mounted.current || viewer !== services.auth.currentUser || document.hidden || !navigator.onLine) return;
    writeLock.current = true;
    invalidate();
    setWriting(true);
    setMessage(undefined);
    let settled = false;
    try {
      const result = await callExternalNotice(services, request.route, request.input);
      if (result.noticeId !== noticeId) throw new Error("unexpected_notice_id");
      if (!mounted.current || viewer !== services.auth.currentUser) return;
      if (!minimum.current || result.decisionVersion >= minimum.current.decisionVersion) minimum.current = result;
      setReceipt(result);
      setRecovery(undefined);
      settled = true;
      setMessage("saved");
    } catch (error) {
      if (!mounted.current || viewer !== services.auth.currentUser) return;
      const message = errors.get(noticeErrorCode(error));
      setRecovery(message ? undefined : { request, viewer });
      settled = !!message;
      setMessage(message ?? "uncertain");
    } finally {
      try {
        if (retrying && settled && mounted.current && viewer === services.auth.currentUser) {
          await onRetrySettled?.(minimum.current?.version);
        }
      } finally {
        writeLock.current = false;
        if (mounted.current && viewer === services.auth.currentUser) {
          setWriting(false);
          void refresh();
        }
      }
    }
  }

  function submit(intent: DepartureIntent) {
    if (!detail || current.current !== detail || pending) return;
    const action = "clear" in intent ? "clearDelegate" : "delegateUid" in intent ? "setDelegate"
      : intent.decision === "cancelled" ? "cancel" : intent.decision;
    if (!detail.allowedActions.includes(action)) return;
    if (action !== "clearDelegate" && (detail.startsAtMs === null || detail.startsAtMs <= Date.now())) {
      void refresh();
      return;
    }
    void write(requestFor(detail, intent));
  }

  return { detail, receipt, reading, writing, pending, message, readError, refresh, submit,
    retry() { if (pending) void write(pending, true); },
  };
}

export type DepartureController = ReturnType<typeof useExternalNoticeDeparture>;
