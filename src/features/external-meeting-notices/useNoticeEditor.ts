import { useCallback, useEffect, useRef, useState } from "react";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { callExternalNotice, noticeErrorCode } from "../../services/externalMeetingNotices";
import type { NoticeContent, NoticeDetail, NoticeReceipt, PublicNotice } from "./contract";
import { draftFromContent, sameNoticeContent } from "./draft";
import { observeNoticeLifecycle } from "./noticeLifecycle";
import type { NoticeText } from "./text";

export type NoticeWrite =
  | { kind: "publish"; groupId: string; requestId: string; content: NoticeContent }
  | { kind: "update"; noticeId: string; expectedVersion: number; requestId: string; content: NoticeContent | { decision: "cancelled" } }
  | { kind: "revoke"; noticeId: string; expectedVersion: number; requestId: string };

export async function writeNotice(services: ReturnType<typeof useFirebaseServices>, request: NoticeWrite): Promise<NoticeReceipt> {
  if (request.kind === "publish") {
    const { groupId, requestId, content } = request;
    return callExternalNotice(services, "publishExternalNotice", { groupId, requestId, content, publishConfirmed: true });
  }
  const { noticeId, expectedVersion, requestId } = request;
  if (request.kind === "revoke") return callExternalNotice(services, "revokeExternalNotice", { noticeId, expectedVersion, requestId });
  return callExternalNotice(services, "updateExternalNotice", {
    noticeId, expectedVersion, requestId, content: request.content, publishConfirmed: true,
  });
}

function matchesPublication(detail: NoticeDetail, notice: PublicNotice) {
  if (notice.decision === "cancelled") return detail.lifecycle === "cancelled" && detail.cancelledAtMs === notice.cancelledAtMs;
  return detail.lifecycle === "published" && detail.updatedAtMs === notice.updatedAtMs && sameNoticeContent(detail.content, notice);
}

function denied(code: unknown) {
  return code === "functions/not-found" || code === "functions/permission-denied" || code === "functions/unauthenticated";
}

export function useNoticeEditor(groupId: string, routeId?: string) {
  const services = useFirebaseServices();
  const [detail, setDetail] = useState<NoticeDetail>();
  const [draft, setDraft] = useState(draftFromContent);
  const [confirmed, setConfirmed] = useState(false);
  const [comparison, setComparison] = useState<{ noticeId: string; version: number; content: NoticeContent }>();
  const [noticeId, setNoticeId] = useState(routeId);
  const [pending, setPending] = useState<NoticeWrite>();
  const [trusted, setTrusted] = useState<PublicNotice>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<keyof NoticeText>();
  const [blocked, setBlocked] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [shareBlocked, setShareBlocked] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(false);
  const shareEpoch = useRef(0);
  const minimumVersion = useRef(0);
  const retryConflict = useRef(false);

  const clearShare = useCallback(() => {
    shareEpoch.current += 1;
    setTrusted(undefined);
  }, []);

  const accessLost = useCallback(() => {
    clearShare();
    setDetail(undefined);
    setDraft(draftFromContent());
    setComparison(undefined);
    setPending(undefined);
    setBlocked(true);
    setMessage("unavailable");
  }, [clearShare]);

  const readDetail = useCallback(async (id: string) => {
    const result = await callExternalNotice(services, "getMyExternalNotice", { noticeId: id });
    if (result.groupId !== groupId || result.noticeId !== id) throw { code: "functions/not-found" };
    if (result.version < minimumVersion.current) throw new Error("stale_notice_detail");
    return result;
  }, [groupId, services]);

  const adopt = useCallback((result: NoticeDetail) => {
    minimumVersion.current = result.version;
    setDetail(result);
    setComparison(current => current?.noticeId === result.noticeId && current.version === result.version ? current : undefined);
    setDraft(draftFromContent(result.lifecycle === "published" ? result.content : undefined));
    setDirty(false);
    setShareBlocked(false);
    setConfirmed(false);
    setBlocked(false);
  }, []);

  const verifyPublic = useCallback(async (result: NoticeDetail) => {
    if (result.lifecycle === "revoked") return undefined;
    const publication = await callExternalNotice(services, "getPublicExternalNotice", { noticeId: result.noticeId });
    if (!matchesPublication(result, publication)) throw new Error("notice_changed_during_read");
    return publication;
  }, [services]);

  useEffect(() => {
    mounted.current = true;
    const stop = observeNoticeLifecycle(clearShare, clearShare);
    return () => {
      mounted.current = false;
      shareEpoch.current += 1;
      stop();
    };
  }, [clearShare]);

  const reload = useCallback(async (id: string, keepDraft = false, expectedMinimumVersion = 0) => {
    if (lock.current) return;
    lock.current = true;
    minimumVersion.current = Math.max(minimumVersion.current, expectedMinimumVersion);
    setBusy(true);
    retryConflict.current = keepDraft;
    clearShare();
    const epoch = shareEpoch.current;
    try {
      const result = await readDetail(id);
      if (!mounted.current) return;
      if (keepDraft) {
        minimumVersion.current = result.version;
        setDetail(result);
        setComparison(undefined);
        setConfirmed(false);
        setBlocked(false);
      } else {
        adopt(result);
      }
      setMessage(keepDraft ? "conflict" : undefined);
      if (keepDraft) return;
      try {
        const publication = await verifyPublic(result);
        if (mounted.current && shareEpoch.current === epoch) setTrusted(publication);
      } catch {
        if (mounted.current) setMessage("error");
      }
    } catch (error) {
      if (!mounted.current) return;
      if (denied(noticeErrorCode(error))) accessLost();
      else {
        setBlocked(true);
        setMessage(current => current === "savedUnverified" ? current : "error");
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [accessLost, adopt, clearShare, readDetail, verifyPublic]);

  useEffect(() => {
    if (routeId) void reload(routeId);
  }, [routeId, reload]);

  async function save(request: NoticeWrite) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    clearShare();
    setShareBlocked(true);
    setMessage(undefined);
    const epoch = shareEpoch.current;
    retryConflict.current = false;
    const before = detail?.lifecycle === "published" ? detail.content : undefined;
    let refresh: { id: string; keepDraft: boolean } | undefined;
    try {
      const receipt = await writeNotice(services, request);
      if (!mounted.current) return;
      if (request.kind !== "publish" && receipt.noticeId !== request.noticeId) throw new Error("unexpected_notice_id");
      setPending(undefined);
      setNoticeId(receipt.noticeId);
      minimumVersion.current = Math.max(minimumVersion.current, receipt.version);
      setConfirmed(false);
      let notice: NoticeDetail;
      try {
        notice = await readDetail(receipt.noticeId);
      } catch (error) {
        if (!mounted.current) return;
        if (denied(noticeErrorCode(error))) accessLost();
        else {
          setBlocked(true);
          setMessage("savedUnverified");
        }
        return;
      }
      if (!mounted.current) return;
      adopt(notice);
      setComparison(notice.version === receipt.version && before ? { noticeId: notice.noticeId, version: notice.version, content: before } : undefined);
      try {
        const publication = await verifyPublic(notice);
        if (!mounted.current) return;
        const changed = notice.version > receipt.version;
        if (shareEpoch.current === epoch) setTrusted(publication);
        setMessage(changed ? "latestChanged" : "saved");
      } catch {
        if (mounted.current) setMessage("savedUnverified");
      }
    } catch (error) {
      if (!mounted.current) return;
      setConfirmed(false);
      const code = noticeErrorCode(error);
      if (denied(code)) {
        accessLost();
      } else if (code === "functions/aborted" || code === "functions/failed-precondition") {
        setPending(undefined);
        if (request.kind !== "publish") refresh = { id: request.noticeId, keepDraft: true };
        setMessage(code === "functions/aborted" ? "conflict" : "precondition");
      } else if (code === "functions/invalid-argument") {
        setPending(undefined);
        setMessage("invalid");
      } else if (code === "functions/already-exists") {
        setPending(undefined);
        setBlocked(true);
        setMessage("already");
      } else {
        setPending(request);
        setMessage("uncertain");
      }
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        if (refresh) void reload(refresh.id, refresh.keepDraft);
      }
    }
  }

  async function withLatestPublication(
    applyPublication: (publication: PublicNotice, isCurrent: () => boolean) => Promise<void>,
  ) {
    if (!noticeId || !detail || lock.current || !navigator.onLine || document.hidden) return;
    lock.current = true;
    setBusy(true);
    clearShare();
    const epoch = shareEpoch.current;
    const viewer = services.auth.currentUser;
    const isCurrent = () => mounted.current && shareEpoch.current === epoch &&
      viewer === services.auth.currentUser && !document.hidden && navigator.onLine;
    try {
      const latest = await readDetail(noticeId);
      if (!isCurrent()) return;
      minimumVersion.current = latest.version;
      const publication = await verifyPublic(latest);
      if (!isCurrent()) return;
      if (latest.version > detail.version) {
        adopt(latest);
        setComparison(undefined);
        setTrusted(publication);
        setMessage("latestChanged");
      } else if (publication) {
        setTrusted(publication);
        await applyPublication(publication, isCurrent);
      } else {
        setMessage("unavailable");
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (denied(noticeErrorCode(error))) accessLost();
      else setMessage("error");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return {
    detail, draft, confirmed, previous: comparison?.content, noticeId, pending, trusted, busy, message, blocked, dirty, shareBlocked,
    save, reload, setConfirmed, withLatestPublication,
    retryRead() {
      if (noticeId) void reload(noticeId, retryConflict.current);
    },
    changeDraft(value: typeof draft) {
      clearShare();
      setDraft(value);
      setConfirmed(false);
      setDirty(true);
      setMessage(undefined);
    },
  };
}
