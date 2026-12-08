import { resolveProfilePhotoUrl } from "@shared/profileAvatar";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  collection, doc, getDoc, onSnapshot, deleteDoc, setDoc,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { Firestore } from "firebase/firestore";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { callApprovedEmbeddedMutation } from "../embedded/callApprovedActivityRead";
import { useAuth } from "../contexts/AuthContext";
import { track, trackEmbedded } from "../services/analytics";
import { logClientError } from "../services/errorLogger";
import type { FriendRelation, FriendRequest } from "@shared/types";

/**
 * `firestore` 는 호출부의 useFirebaseServices() 인스턴스 — 임베드는 별도 Firebase app 이다(#847).
 * [services] 를 주면 실패 기록도 그 인스턴스로 보낸다(앱 임베드에는 일반 웹 싱글턴이 없다, #2076).
 */
export async function cancelFriendRequest(uid: string, targetId: string, firestore: Firestore, services?: FirebaseServices): Promise<void> {
  try { await deleteDoc(doc(firestore, "friend_requests", targetId, "items", uid)); }
  catch (error) { logClientError("useFriends.cancelRequest", error, { targetId }, services); throw error; }
}

/**
 * 친구 쓰기 분석 이벤트. 앱 임베드에서는 일반 웹 analytics 가 초기화되지 않아 `track()` 이 보내지 않는 큐에만 쌓인다 —
 * 임베드 전용 앱의 analytics(`trackEmbedded`)로 보낸다. 경로(내 uid 포함)는 남기지 않는다(#2076).
 */
function trackFriendEvent(services: FirebaseServices, eventName: string, params?: Record<string, unknown>): void {
  if (services.scope !== "embedded") { track(eventName, params); return; }
  const origin = globalThis.location.origin;
  void trackEmbedded(services.functions.app, eventName, { ...params, page_location: origin, page_referrer: origin, page_title: "ORider" }).catch(() => {});
}

async function callFriendMutation<T>(
  services: FirebaseServices,
  user: FirebaseServices["auth"]["currentUser"],
  route: "addFriendByCode" | "acceptFriendRequest" | "removeFriend",
  data: Record<string, string>,
): Promise<T> {
  if (services.scope === "embedded") return callApprovedEmbeddedMutation<T>(services, user, route, data);
  return (await httpsCallable<typeof data, T>(services.functions, route)(data)).data;
}

export interface FriendRequester {
  uid: string;
  nickname: string;
  profileImage: string | null;
}

/** friend_requests/{target}/items/{me} 쓰기 — 프로필 페이지·사람 검색이 같은 경로를 쓴다. 로깅은 호출부 책임. */
export async function sendFriendRequest(requester: FriendRequester, targetId: string, firestore: Firestore): Promise<void> {
  await setDoc(doc(firestore, "friend_requests", targetId, "items", requester.uid), {
    requesterId: requester.uid,
    nickname: requester.nickname,
    profileImage: requester.profileImage,
    createdAt: Date.now(),
  });
}

function toMillis(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date || typeof value === "string") {
    const millis = value instanceof Date ? value.getTime() : Date.parse(value);
    return Number.isFinite(millis) ? millis : 0;
  }
  if (value && typeof value === "object") {
    const timestamp = value as { toMillis?: () => number; _seconds?: number; seconds?: number; _nanoseconds?: number; nanoseconds?: number };
    if (typeof timestamp.toMillis === "function") {
      const millis = timestamp.toMillis();
      return Number.isFinite(millis) ? millis : 0;
    }
    const seconds = timestamp._seconds ?? timestamp.seconds;
    const nanoseconds = timestamp._nanoseconds ?? timestamp.nanoseconds ?? 0;
    if (typeof seconds === "number" && Number.isFinite(seconds) && Number.isFinite(nanoseconds)) return seconds * 1000 + Math.floor(nanoseconds / 1_000_000);
  }
  return 0;
}

export function useFriends() {
  const { user, profile } = useAuth();
  // 앱 임베드(내 프로필 「친구」 탭, #2076)에서도 오류 기록이 주입된 서비스로 가게 한다.
  const services = useFirebaseServices();
  const { firestore, functions } = services;
  const [friends, setFriends] = useState<FriendRelation[]>([]);
  const [sentRequests, setSentRequests] = useState<{ targetId: string; nickname: string; profileImage: string | null; createdAt: number }[]>([]);
  const [readError, setReadError] = useState<unknown>(null);
  // 「친구 정보를 읽지 못했어요」를 누르면 세 구독을 다시 연다(세 번째 구독이 오류 표시를 먼저 내린다).
  const [readAttempt, setReadAttempt] = useState(0);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [friendCodeState, setFriendCodeState] = useState<{ uid: string; code: string | null } | null>(null);
  const [friendCodeLoadingUid, setFriendCodeLoadingUid] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [sentRequestsLoading, setSentRequestsLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const pendingAcceptsRef = useRef<Set<string>>(new Set());

  // Real-time friends subscription
  useEffect(() => {
    if (!user) {
      setFriends([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    return onSnapshot(
      collection(firestore, "friends", user.uid, "users"),
      (snap) => {
        setFriends(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              userId: d.id,
              nickname: data.nickname || "",
              profileImage: data.profileImage || null,
              friendCode: data.friendCode || null,
              createdAt: toMillis(data.createdAt),
            };
          }),
        );
        setLoading(false);
      },
      (error) => { setReadError(error); setLoading(false); logClientError("useFriends.friends", error, { readAttempt }, services); },
    );
  }, [user, firestore, functions, readAttempt]);

  // Real-time friend requests subscription
  useEffect(() => {
    if (!user) {
      setRequests([]);
      setRequestsLoading(false);
      return;
    }
    setRequestsLoading(true);
    return onSnapshot(
      collection(firestore, "friend_requests", user.uid, "items"),
      (snap) => {
        setRequests(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              requesterId: d.id,
              nickname: data.nickname || "",
              profileImage: data.profileImage || null,
              createdAt: toMillis(data.createdAt),
            };
          }),
        );
        setRequestsLoading(false);
      },
      (error) => { setReadError(error); setRequestsLoading(false); logClientError("useFriends.requests", error, { readAttempt }, services); },
    );
  }, [user, firestore, functions, readAttempt]);

  useEffect(() => {
    setSentRequests([]); setReadError(null);
    setSentRequestsLoading(Boolean(user));
    if (!user) return;
    return onSnapshot(collection(firestore, "users", user.uid, "sent_friend_requests"), snapshot => {
      setSentRequests(snapshot.docs.map(doc => {
        const data = doc.data();
        return { targetId: doc.id, nickname: data.targetNickname ?? "", profileImage: data.targetPhotoURL ?? null, createdAt: toMillis(data.createdAt) };
      }));
      setSentRequestsLoading(false);
    }, error => { setSentRequests([]); setReadError(error); setSentRequestsLoading(false); logClientError("useFriends.sentRequests", error, {}, services); });
  }, [user?.uid, firestore, functions, readAttempt]);

  const cancelRequest = useCallback(async (targetId: string) => {
    if (!user) return;
    await cancelFriendRequest(user.uid, targetId, firestore, services);
  }, [user?.uid, firestore, functions, services]);

  // Fetch friend code from Firestore
  useEffect(() => {
    if (!user) { setFriendCodeState(null); setFriendCodeLoadingUid(null); return; }
    let cancelled = false;
    const uid = user.uid;
    setFriendCodeLoadingUid(uid);
    getDoc(doc(firestore, "users", user.uid)).then((snap) => {
      if (!cancelled && snap.exists()) {
        const code = snap.data()?.friendCode;
        setFriendCodeState({ uid, code: typeof code === "string" && code ? code : null });
      } else if (!cancelled) {
        setFriendCodeState({ uid, code: null });
      }
    }).catch((error) => {
      logClientError("useFriends.friendCode", error, { uid }, services);
      if (!cancelled) setFriendCodeState({ uid, code: null });
    })
      .finally(() => { if (!cancelled) setFriendCodeLoadingUid((current) => current === uid ? null : current); });
    return () => { cancelled = true; };
  }, [user?.uid, firestore, functions]);

  const currentUid = user?.uid ?? null;
  const friendCode = currentUid && friendCodeState?.uid === currentUid ? friendCodeState.code : null;
  const friendCodeLoading = currentUid !== null && (friendCodeState?.uid !== currentUid || friendCodeLoadingUid === currentUid);

  // via 출처: "invite_link" = /friend/:code 딥링크, "manual" = 친구 페이지 수동 입력.
  // 기본값 "manual" — 호출 사이트에서 override 가능. funnel 분석 시 어떤 경로가 효과적인지 비교.
  const addByCode = useCallback(async (code: string, via: "invite_link" | "manual" = "manual") => {
    if (!user || actionLoading) return null;
    setActionLoading(true);
    try {
      const result = await callFriendMutation<{ success?: boolean; alreadyFriends?: boolean; friendId: string; friendNickname?: string }>(
        services, user, "addFriendByCode", { friendCode: code },
      );
      trackFriendEvent(services, "friend_add_by_code", {
        via,
        already_friends: result.alreadyFriends ? "true" : "false",
      });
      return result;
    } finally {
      setActionLoading(false);
    }
  }, [user, actionLoading, firestore, functions, services]);

  const acceptRequest = useCallback(async (requesterId: string) => {
    if (!user || pendingAcceptsRef.current.has(requesterId)) return;
    pendingAcceptsRef.current.add(requesterId);
    try {
      await callFriendMutation(services, user, "acceptFriendRequest", { requesterId });
      trackFriendEvent(services, "friend_request_accept");
    } finally {
      pendingAcceptsRef.current.delete(requesterId);
    }
  }, [user, firestore, functions, services]);

  const declineRequest = useCallback(async (requesterId: string) => {
    if (!user) return;
    await deleteDoc(doc(firestore, "friend_requests", user.uid, "items", requesterId));
    trackFriendEvent(services, "friend_request_decline");
  }, [user, firestore, functions, services]);

  const removeFriend = useCallback(async (friendId: string) => {
    if (!user) return;
    await callFriendMutation(services, user, "removeFriend", { friendId });
    trackFriendEvent(services, "friend_remove");
  }, [user, firestore, functions, services]);

  const sendRequest = useCallback(async (targetUserId: string) => {
    if (!user || actionLoading) return;
    setActionLoading(true);
    try {
      await sendFriendRequest({
        uid: user.uid,
        nickname: profile?.nickname || user.displayName || "",
        profileImage: resolveProfilePhotoUrl(profile?.photoURL, user.photoURL),
      }, targetUserId, firestore);
      trackFriendEvent(services, "friend_request_send");
    } finally {
      setActionLoading(false);
    }
  }, [user, profile, actionLoading, firestore, functions, services]);

  const retryRead = useCallback(() => setReadAttempt(value => value + 1), []);

  return {
    friends,
    requests,
    sentRequests,
    readError,
    retryRead,
    cancelRequest,
    friendCode,
    friendCodeLoading,
    loading,
    requestsLoading,
    sentRequestsLoading,
    actionLoading,
    addByCode,
    acceptRequest,
    declineRequest,
    removeFriend,
    sendRequest,
  };
}
