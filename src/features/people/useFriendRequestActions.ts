import { resolveProfilePhotoUrl } from "@shared/profileAvatar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, documentId, getDocsFromServer, limit, query, where } from "firebase/firestore";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { useDialog } from "../../contexts/DialogContext";
import { useFriends, sendFriendRequest } from "../../hooks/useFriends";
import { track } from "../../services/analytics";
import { logClientError } from "../../services/errorLogger";
import { useFriendListSignal } from "../ride-world/useFriendListSignal";
import { FRIEND_LIST_PAGE_SIZE } from "../../hooks/useFriendList";

export type FriendState = "friend" | "sent" | "received" | "none";
/** 변경 신호 때 다시 읽을 사람 수 상한("더 보기"로 늘린 페이지들). 넘치면 먼저 불러온 사람부터 뺀다. */
export const FRIEND_STATE_REFRESH_LIMIT = FRIEND_LIST_PAGE_SIZE * 5;
export type PendingAction = "send" | "accept" | "cancel";

/** 친구 요청 대상 — 사람 검색 결과와 친구 추천 카드가 같이 쓴다. */
export interface FriendRequestTarget {
  id: string;
  nickname: string;
}

export interface FriendRequestActions {
  friendState: (id: string) => FriendState | undefined;
  /** `more` 는 "더 보기"로 붙인 페이지 — 앞 페이지와 함께 변경 신호 때 다시 읽는다. 없으면 새 목록으로 본다. */
  readPage: (targets: readonly string[], more?: boolean) => Promise<ReadonlyMap<string, FriendState> | undefined>;
  pending: ReadonlyMap<string, PendingAction>;
  /** `analytics` 는 friend_request_send 이벤트에 그대로 붙는다(via 등). */
  send: (target: FriendRequestTarget, analytics: Record<string, unknown>) => Promise<void>;
  accept: (target: FriendRequestTarget) => Promise<void>;
  cancel: (target: FriendRequestTarget) => Promise<void>;
}

/**
 * 친구 요청 보내기·수락·취소와 낙관적 상태. 탐색 > 사람(ExploreAthletesPage)에서 뽑아
 * 커뮤니티 화면의 라이더 검색·친구 추천 줄이 같은 상태를 공유한다.
 */
export function useFriendRequestActions(): FriendRequestActions {
  const { user, profile } = useAuth();
  const services = useFirebaseServices();
  const { firestore } = services;
  const { t } = useTranslation("friends");
  const { showToast } = useToast();
  const dialog = useDialog();
  const { acceptRequest, cancelRequest } = useFriends("actions");
  const scope = useMemo(() => ({ viewer: user, services }), [user, services]);
  // 지금 목록에 불러온 모든 페이지. 마지막 페이지만 기억하면 앞 페이지 버튼이 옛 관계로 남는다(#2335).
  const shown = useRef<{ scope: typeof scope; ids: string[] }>(null);
  const [pending, setPending] = useState<ReadonlyMap<string, PendingAction>>(() => new Map());
  const [resolved, setResolved] = useState<{ scope: typeof scope; states: ReadonlyMap<string, FriendState> }>();
  const [localStatus, setLocalStatus] = useState<ReadonlyMap<string, { state: FriendState; base: FriendState | undefined }>>(() => new Map());

  useEffect(() => { setLocalStatus(new Map()); setPending(new Map()); }, [scope]);

  const readIds = useCallback(async (targets: readonly string[], remember: "new" | "more" | false) => {
    const { viewer } = scope;
    if (!viewer || viewer.isAnonymous || !targets.length) return;
    const ids = [...new Set(targets)].filter(id => id && id !== viewer.uid).slice(0, FRIEND_LIST_PAGE_SIZE);
    if (!ids.length) return;
    const authViewer = services.auth.currentUser;
    if (!authViewer || authViewer.uid !== viewer.uid) return;
    const current = () => services.auth.currentUser === authViewer && services.isSessionApproved?.(authViewer) !== false;
    if (!current()) return;
    if (remember) {
      const kept = remember === "more" && shown.current?.scope === scope ? shown.current.ids.filter(id => !ids.includes(id)) : [];
      shown.current = { scope, ids: [...kept, ...ids].slice(-FRIEND_STATE_REFRESH_LIMIT) };
    }
    const read = async (...path: [string, string, string]) => {
      const page = await getDocsFromServer(query(collection(firestore, ...path),
        where(documentId(), "in", ids), limit(ids.length)));
      return new Set(page.docs.map(row => row.id));
    };
    try {
      // Relationship admission is scoped to this result page, independent of the management list cursor.
      const [friends, received, sent] = await Promise.all([
        read("friends", viewer.uid, "users"),
        read("friend_requests", viewer.uid, "items"),
        read("users", viewer.uid, "sent_friend_requests"),
      ]);
      if (!current()) return;
      const next = new Map(ids.map(id => [id,
        (friends.has(id) ? "friend" : received.has(id) ? "received" : sent.has(id) ? "sent" : "none") as FriendState]));
      setResolved(previous => ({ scope, states: new Map([
        ...(previous?.scope === scope ? previous.states : []), ...next,
      ]) }));
      setLocalStatus(previous => new Map([...previous].filter(([id, local]) => !next.has(id) || next.get(id) === local.base)));
      return next;
    } catch (error) {
      if (!current()) return;
      logClientError("friendRequestActions.relationships", error, { count: ids.length }, services, viewer);
      setResolved(previous => {
        if (previous?.scope !== scope) return previous;
        return { scope, states: new Map([...previous.states].filter(([id]) => !ids.includes(id))) };
      });
    }
  }, [firestore, scope, services]);
  const readPage = useCallback((targets: readonly string[], more = false) => {
    if (!more) shown.current = null; // 새 검색이나 추천 목록 — 앞 목록은 더 이상 화면에 없다.
    return readIds(targets, more ? "more" : "new");
  }, [readIds]);
  const refreshRelationships = useCallback(() => {
    if (shown.current?.scope !== scope) return;
    const { ids } = shown.current;
    for (let start = 0; start < ids.length; start += FRIEND_LIST_PAGE_SIZE) {
      void readIds(ids.slice(start, start + FRIEND_LIST_PAGE_SIZE), false);
    }
  }, [readIds, scope]);
  useFriendListSignal(services, user, refreshRelationships, false);

  const subscribedState = (id: string) => resolved?.scope === scope ? resolved.states.get(id) : undefined;
  const friendState = (id: string): FriendState | undefined => {
    const subscribed = subscribedState(id);
    const local = localStatus.get(id);
    return subscribed !== undefined && local?.base === subscribed ? local.state : subscribed;
  };

  const withPending = async (id: string, action: PendingAction, work: () => Promise<void>) => {
    if (pending.has(id)) return;
    setPending(previous => new Map(previous).set(id, action));
    try { await work(); }
    finally { setPending(previous => { const next = new Map(previous); next.delete(id); return next; }); }
  };
  const setLocal = (id: string, state: FriendState | null) => setLocalStatus(previous => {
    const next = new Map(previous);
    if (state) next.set(id, { state, base: subscribedState(id) }); else next.delete(id);
    return next;
  });

  const send = (target: FriendRequestTarget, analytics: Record<string, unknown>) => withPending(target.id, "send", async () => {
    if (!user || friendState(target.id) !== "none") return;
    const relationships = await readIds([target.id], false);
    if (relationships?.get(target.id) !== "none") return;
    setLocal(target.id, "sent");
    try {
      await sendFriendRequest({
        uid: user.uid,
        nickname: profile?.nickname || user.displayName || "",
        profileImage: resolveProfilePhotoUrl(profile?.photoURL, user.photoURL),
      }, target.id, firestore);
      track("friend_request_send", analytics);
      showToast(t("search.toast.sent", { nickname: target.nickname || t("defaultNickname") }));
    } catch (error) {
      setLocal(target.id, null);
      logClientError("friendRequestActions.send", error, { targetUserId: target.id });
      showToast(t("search.toast.sendFailed"), "error");
    }
  });
  const accept = (target: FriendRequestTarget) => withPending(target.id, "accept", async () => {
    try {
      await acceptRequest(target.id);
      setLocal(target.id, "friend");
      showToast(t("toast.acceptSuccess"));
    } catch (error) {
      logClientError("friendRequestActions.accept", error, { requesterId: target.id });
      showToast(t("toast.acceptFailed"), "error");
    }
  });
  const cancel = (target: FriendRequestTarget) => withPending(target.id, "cancel", async () => {
    if (!await dialog.confirm(t("cancelConfirm"))) return;
    try {
      await cancelRequest(target.id);
      setLocal(target.id, "none");
      showToast(t("cancelSuccess"));
    } catch {
      // cancelFriendRequest 가 실패를 기록한다.
      showToast(t("cancelFailed"), "error");
    }
  });

  return { friendState, readPage, pending, send, accept, cancel };
}
