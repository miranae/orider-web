import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CommentItem } from "../../../components/activity/KudosCommentsCard";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import {
  clearPublicActivityCommentPages, getCachedPublicActivityComments, isPublicActivityReceiptCurrent,
  PublicActivitySubreadSuperseded, readPublicActivityCommentPage,
} from "../../../services/publicActivityDetailCache";
import type { ActivityPublicAccessState } from "./ActivityPublicAccess";

const EMPTY_COMMENTS: CommentItem[] = [];
type CommentList = { comments: CommentItem[]; nextCursor: string | null; started: boolean };

function classifyError(error: unknown) {
  const value = error as { code?: unknown; details?: { reason?: unknown }; message?: unknown } | null;
  const code = typeof value?.code === "string" ? value.code.replace(/^functions\//, "") : "";
  return {
    code,
    accountLost: code === "unauthenticated" || value?.details?.reason === "account-deleting",
    commentMissing: code === "not-found" && value?.message === "Comment not found",
    commentDenied: code === "permission-denied" && value?.message === "Comment owner required",
  };
}

/** The shared comments card reads the same activity through its authorized API. */
export function useAuthorizedActivityComments(access?: ActivityPublicAccessState) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const client = access?.session.client;
  const receipt = access?.session.receipt;
  const id = access?.model.activity?.id;
  const revoke = access?.session.revokeAccess;
  const commentCount = access?.session.detail?.activity?.commentCount;
  const initial = access?.session.detail?.content.comments ?? EMPTY_COMMENTS;
  const reusable = !receipt || commentCount === receipt.detail.activity.commentCount;
  const scope = useMemo(() => ({ client, receipt, id, services, viewer, signedInAt, commentCount, deleted: new Set<string>() }),
    [client, receipt, id, services, viewer, signedInAt, commentCount]);
  const active = useRef<typeof scope | null>(scope);
  active.current = scope;
  const pending = useRef<typeof scope | null>(null);
  const [state, setState] = useState<{ scope: typeof scope; list?: CommentList; busy?: boolean; failed?: boolean }>();
  const current = state?.scope === scope ? state : undefined;
  const cached = reusable && !current?.list ? getCachedPublicActivityComments(services, receipt) : undefined;
  const list = current?.list ?? (cached ? { ...cached, started: true } : undefined);
  const source = list?.comments ?? initial;
  const rows = scope.deleted.size ? source.filter(row => !scope.deleted.has(row.id)) : source;

  useLayoutEffect(() => {
    active.current = scope;
    if (!reusable) clearPublicActivityCommentPages(services, receipt);
    return () => { if (active.current === scope) active.current = null; };
  }, [scope, receipt, reusable, services]);

  const isCurrent = () => active.current === scope && services.auth.currentUser === viewer
    && viewer?.metadata?.lastSignInTime === signedInAt && services.isSessionApproved?.(viewer) !== false
    && (!receipt || isPublicActivityReceiptCurrent(services, receipt));
  const finish = () => {
    if (pending.current === scope) pending.current = null;
    if (active.current !== scope) return;
    setState(previous => previous?.scope === scope ? { ...previous, busy: false } : previous);
  };

  const load = async (restart = false) => {
    const atEnd = list?.started && list.nextCursor === null;
    const fromStart = restart || !!(atEnd && current?.failed);
    if (!client || !id || !isCurrent() || pending.current === scope || (!fromStart && atEnd)) return;
    pending.current = scope;
    let cursor = fromStart ? null : list?.nextCursor ?? null;
    if (fromStart) clearPublicActivityCommentPages(services, receipt);
    setState({ scope, list, busy: true });
    const read = (after: string | null) => readPublicActivityCommentPage(services, receipt, after, () => client.comments(id, after), reusable);
    try {
      let page;
      try {
        page = await read(cursor);
      } catch (error) {
        const { code, accountLost } = classifyError(error);
        // The comments endpoint checks ACL before resolving its cursor document. A
        // missing/deleted cursor is a retryable failed-precondition, not access loss.
        if (!cursor || code !== "failed-precondition" || accountLost || !isCurrent()) throw error;
        scope.deleted.add(cursor);
        clearPublicActivityCommentPages(services, receipt, true);
        cursor = null;
        setState({ scope, list: { comments: initial, nextCursor: null, started: false }, busy: true });
        page = await read(null);
      }
      if (!isCurrent()) return;
      const merged = new Map([...(cursor === null ? [] : rows), ...page.comments].map(row => [row.id, row]));
      setState({ scope, list: { comments: [...merged.values()], nextCursor: page.nextCursor, started: true } });
    } catch (error) {
      if (!isCurrent() || error instanceof PublicActivitySubreadSuperseded) return;
      const { code, accountLost } = classifyError(error);
      if (accountLost || code === "permission-denied" || code === "not-found") revoke?.();
      else setState(previous => previous?.scope === scope ? { ...previous, failed: true } : previous);
    } finally { finish(); }
  };

  const mutate = async (action: "delete" | "edit", commentId: string, text = "") => {
    if (!client || !id || !isCurrent() || pending.current === scope) return;
    pending.current = scope;
    setState({ scope, list, busy: true });
    const update = (remove: boolean, newText = text) => {
      clearPublicActivityCommentPages(services, receipt);
      if (remove) scope.deleted.add(commentId);
      const comments = remove ? rows.filter(row => row.id !== commentId)
        : rows.map(row => row.id === commentId ? { ...row, text: newText } : row);
      const lostCursor = remove && list?.nextCursor === commentId;
      setState({ scope, list: { comments, nextCursor: lostCursor ? null : list?.nextCursor ?? null,
        started: !lostCursor && (list?.started ?? false) } });
    };
    try {
      if (action === "delete") {
        await client.deleteComment(id, commentId);
        if (isCurrent()) update(true);
      } else {
        const result = await client.editComment(id, commentId, text);
        if (isCurrent()) update(false, result?.text ?? text);
      }
    } catch (error) {
      if (!isCurrent()) return;
      const { code, accountLost, commentMissing, commentDenied } = classifyError(error);
      if (commentMissing) update(true);
      else if (accountLost || (code === "permission-denied" && !commentDenied) || code === "not-found") revoke?.();
      else setState({ scope, list, failed: true });
    } finally { finish(); }
  };

  return { rows, canLoad: !list?.started || list.nextCursor !== null, busy: !!current?.busy, failed: !!current?.failed, load, mutate };
}
