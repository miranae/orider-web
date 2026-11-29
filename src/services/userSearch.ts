import { httpsCallable } from "firebase/functions";
import { logClientError } from "./errorLogger";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";

/** 공개 프로필일 때만 서버가 채우는 상세 정보 */
export interface SearchUserDetails {
  bio?: string;
  primaryDiscipline?: "tri" | "bike" | "run" | "swim";
  /** users_public stats.totalDistance 와 같은 단위(미터) */
  totalDistance?: number;
  activityCount?: number;
  subscriptionCount?: number;
  subscriberCount?: number;
  friendCount?: number;
  /** startTime 은 epoch ms */
  /** title 이 비면 type 의 종목 라벨로 대체한다 (ActivityCard 와 같은 규칙) */
  lastActivity?: { id: string; title: string; type?: string | null; startTime: number } | null;
}

/** 서버 `searchUsers` 호출 계약 — 자기 자신·차단 사용자는 서버가 제외한다. 비공개 프로필도 기본 정보로 포함된다. */
export interface SearchUserItem {
  id: string;
  nickname: string;
  photoURL: string | null;
  friendCode: string | null;
  friendRequestsAllowed: boolean;
  matchedBy: "email" | "friendCode" | "nickname";
  profilePublic: boolean;
  /** profilePublic 이 true 일 때만 존재 */
  details?: SearchUserDetails;
}

export interface SearchUsersResult {
  items: SearchUserItem[];
  nextCursor: string | null;
}

export const USER_SEARCH_MAX_LENGTH = 100;

export type UserSearchErrorKind = "unauthenticated" | "invalid" | "rateLimited" | "failed";

export function userSearchErrorKind(error: unknown): UserSearchErrorKind {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  if (code.endsWith("unauthenticated")) return "unauthenticated";
  if (code.endsWith("invalid-argument")) return "invalid";
  if (code.endsWith("resource-exhausted")) return "rateLimited";
  return "failed";
}

type SearchServices = Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady"> & Partial<Pick<FirebaseServices, "isSessionApproved">>;

/**
 * 화면의 `useFirebaseServices()` 를 받아 호출한다 — 임베드(앱 탐색 탭)는 기본 Firebase 를 초기화하지
 * 않으므로 싱글턴 functions 로 부르면 실패한다(#1485). 서버가 App Check 를 강제하므로 먼저 준비한다.
 */
export async function searchUsers(query: string, cursor: string | null, services: SearchServices): Promise<SearchUsersResult> {
  try {
    const viewer = services.auth.currentUser;
    // 임베드에서는 호스트가 세션 승인을 철회할 수 있다 — 승인이 내려간 WebView 는 이전 계정으로 요청하지 않는다.
    const assertCurrent = () => {
      if (services.auth.currentUser !== viewer || services.isSessionApproved?.(viewer) === false) throw new Error("account_changed");
    };
    assertCurrent();
    await services.ensureAppCheckReady();
    assertCurrent();
    const call = httpsCallable<{ query: string; cursor: string | null }, Partial<SearchUsersResult> | null>(services.functions, "searchUsers");
    const { data } = await call({ query, cursor });
    assertCurrent();
    return {
      items: Array.isArray(data?.items) ? data.items : [],
      nextCursor: typeof data?.nextCursor === "string" && data.nextCursor ? data.nextCursor : null,
    };
  } catch (error) {
    // 검색어(이메일일 수 있음)는 남기지 않고 길이·페이지 여부만 기록한다.
    logClientError("userSearch.searchUsers", error, { queryLength: query.length, hasCursor: cursor !== null, kind: userSearchErrorKind(error) });
    throw error;
  }
}
