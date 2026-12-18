import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { SEARCH_PAGE_SIZE } from "../constants/pagination";
import { collection, doc, getDoc, getDocs, limit, query, where, orderBy, startAfter, type QueryDocumentSnapshot, type DocumentData, type Firestore } from "firebase/firestore";
import type { UserStats } from "@shared/types";
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 프로필 조회 기본값. 임베드 avatar/profile 조회는 database와 authScope를 주입한다.
import { firestore } from "./firebase";
import { isPermissionDeniedError } from "../utils/firebaseErrors";
import { logClientError } from "./errorLogger";
import { captureError } from "./sentry";

type AppCheckReason = "timeout" | "network" | "provider" | "throttled" | "configuration" | "empty-token" | "unknown";

export class PublicProfileAppCheckError extends Error {
  readonly code = "public-profile/app-check";
  readonly retryable: boolean;

  constructor(readonly reason: AppCheckReason) {
    super("Public profile App Check verification failed");
    this.name = "PublicProfileAppCheckError";
    this.retryable = reason === "timeout" || reason === "network" || reason === "provider" || reason === "throttled";
  }
}

export function isPublicProfileAppCheckError(error: unknown): error is PublicProfileAppCheckError {
  return error instanceof PublicProfileAppCheckError;
}

function classifyAppCheckError(error: unknown): AppCheckReason {
  const message = error instanceof Error ? error.message : "";
  if (["app-check/token-timeout", "embedded-app-check/token-timeout"].includes(message)) return "timeout";
  if (["app-check/empty-token", "embedded-app-check/empty-token"].includes(message)) return "empty-token";
  if (["app-check/firebase-not-initialized", "app-check/not-initialized", "app-check/missing-site-key",
    "app-check/invalid-local-debug-token", "embedded-app-check/not-initialized"].includes(message)) return "configuration";
  const { code, customData } = (error ?? {}) as { code?: string; customData?: { httpStatus?: number } };
  switch (code) {
    case "appCheck/fetch-network-error": return "network";
    case "appCheck/recaptcha-error": return "provider";
    case "appCheck/initial-throttle":
    case "appCheck/throttled":
    case "appCheck/fetch-status-error": {
      const status = customData?.httpStatus;
      if (status === 429 || (typeof status === "number" && status >= 500 && status < 600)) return "throttled";
      return "configuration";
    }
    default: return "unknown";
  }
}

async function verifyPublicProfileAppCheck(services: FirebaseServices, assertCurrent: () => void) {
  assertCurrent();
  try {
    await services.ensurePublicProfileAppCheckReady();
  } catch (error) {
    assertCurrent();
    const failure = new PublicProfileAppCheckError(classifyAppCheckError(error));
    captureError(failure, {
      tags: {
        source: "publicProfiles.appCheck",
        reason: failure.reason,
        retryable: String(failure.retryable),
        surface: services.scope ?? "web",
      },
    });
    throw failure;
  }
  assertCurrent();
}

export interface PublicUserProfile {
  id: string;
  nickname: string;
  photoURL: string | null;
  bio?: string;
  profilePublic?: boolean;
  athleteTotalsSignal?: string;
  friendRequestsAllowed?: boolean;
  primaryDiscipline?: "tri" | "bike" | "run" | "swim";
  stats?: UserStats;
  team?: string | null;
}

function readString(data: DocumentData, field: string): string | undefined {
  const value = data[field];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function readBoolean(data: DocumentData, field: string): boolean | undefined {
  return typeof data[field] === "boolean" ? data[field] : undefined;
}

function toPublicUserProfile(id: string, data: DocumentData): PublicUserProfile {
  const nickname = readString(data, "nickname") ?? readString(data, "displayName") ?? id.slice(0, 8);
  const photoURL = readString(data, "photoURL") ?? null;
  const bio = readString(data, "bio");
  const primaryDiscipline = data.primaryDiscipline;
  return {
    id,
    nickname,
    photoURL,
    ...(bio ? { bio } : {}),
    ...(readBoolean(data, "profilePublic") != null ? { profilePublic: readBoolean(data, "profilePublic") } : {}),
    ...(readBoolean(data, "friendRequestsAllowed") != null ? { friendRequestsAllowed: readBoolean(data, "friendRequestsAllowed") } : {}),
    ...(primaryDiscipline === "tri" || primaryDiscipline === "bike" || primaryDiscipline === "run" || primaryDiscipline === "swim"
      ? { primaryDiscipline }
      : {}),
    ...(data.stats && typeof data.stats === "object" ? { stats: data.stats as UserStats } : {}),
    ...("team" in data ? { team: readString(data, "team") ?? null } : {}),
  };
}

export async function getPublicUserProfile(userId: string, database = firestore): Promise<PublicUserProfile | null> {
  const snap = await getDoc(doc(database, "users_public", userId));
  return snap.exists() ? toPublicUserProfile(snap.id, snap.data()) : null;
}

const batchUnavailableUntil = new WeakMap<object, number>();
export async function getPublicUserProfiles(userIds: readonly string[], database = firestore, services?: FirebaseServices, options: { onReadError?: (userId: string, error: unknown) => void } = {}): Promise<Map<string, PublicUserProfile>> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map();
  const viewer = services?.auth.currentUser;
  // callable과 Firestore 폴백 모두 요청을 시작한 표면의 승인을 사용한다.
  const assertCurrent = () => {
    if (services && (services.auth.currentUser !== viewer || services.isSessionApproved?.(viewer ?? null) === false)) throw new Error("account_changed");
  };
  assertCurrent();
  if (services && services.firestore === database && (batchUnavailableUntil.get(services.functions) ?? 0) <= Date.now()) {
    try {
      const profiles = new Map<string, PublicUserProfile>();
      for (let offset = 0; offset < ids.length; offset += 50) {
        const chunk = ids.slice(offset, offset + 50);
        await verifyPublicProfileAppCheck(services, assertCurrent);
        assertCurrent();
        const response = (await httpsCallable<{ ids: string[] }, { profiles: Array<DocumentData & { id: string }> }>(services.functions, "getPublicUserProfiles")({ ids: chunk })).data;
        assertCurrent();
        if (!Array.isArray(response.profiles)) throw new Error("Invalid public profile batch response");
        for (const profile of response.profiles) if (chunk.includes(profile.id)) profiles.set(profile.id, toPublicUserProfile(profile.id, profile));
      }
      return profiles;
    } catch (error) {
      assertCurrent();
      if (isPublicProfileAppCheckError(error)) throw error;
      logClientError("getPublicUserProfiles.batch", error, { count: ids.length }, services);
      if (!["functions/not-found", "functions/unimplemented"].includes((error as { code?: string })?.code ?? "")) throw error;
      batchUnavailableUntil.set(services.functions, Date.now() + 60_000);
    }
  }
  assertCurrent();
  const pairs = await Promise.allSettled(
    ids.map(async (userId) => [userId, await getPublicUserProfile(userId, database)] as const),
  );
  assertCurrent();
  return new Map(pairs.flatMap((result, index) => {
    if (result.status === "fulfilled") {
      const [userId, profile] = result.value;
      return profile ? [[userId, profile] as const] : [];
    }
    if (options.onReadError) { options.onReadError(ids[index]!, result.reason); return []; }
    if (isPermissionDeniedError(result.reason)) return [];
    throw result.reason;
  }));
}

const AVATAR_CACHE_LIMIT = 256;
const AVATAR_MISSING_MAX_AGE_MS = 60_000;
type AvatarSession = {
  viewer: object | null;
  missing: Map<string, number>;
  pending: Map<string, Promise<PublicUserProfile | null>>;
};
const avatarSessions = new WeakMap<Firestore, WeakMap<object, AvatarSession>>();

/** 공유하는 것은 진행 중 조회와 아바타 부재뿐이다. 정상 프로필 결과는 전역 캐시하지 않는다. */
export async function getPublicUserAvatarProfiles(
  userIds: readonly string[], database: Firestore, authScope: object, viewer: object | null,
  services?: Parameters<typeof logClientError>[3],
): Promise<Map<string, PublicUserProfile>> {
  let scopes = avatarSessions.get(database);
  if (!scopes) { scopes = new WeakMap(); avatarSessions.set(database, scopes); }
  let session = scopes.get(authScope);
  if (!session || session.viewer !== viewer) {
    session = { viewer, missing: new Map(), pending: new Map() };
    scopes.set(authScope, session);
  }
  const current = session;
  const pairs = await Promise.all(Array.from(new Set(userIds)).map(async userId => {
    if ((current.missing.get(userId) ?? 0) > Date.now()) return [userId, null] as const;
    current.missing.delete(userId);
    let pending = current.pending.get(userId);
    if (!pending) {
      const request = getPublicUserProfile(userId, database).then(profile => {
        if (!profile?.photoURL) {
          current.missing.set(userId, Date.now() + AVATAR_MISSING_MAX_AGE_MS);
          if (current.missing.size > AVATAR_CACHE_LIMIT) current.missing.delete(current.missing.keys().next().value!);
        }
        return profile;
      }).catch(error => {
        // 권한/네트워크 실패는 부재의 증거가 아니므로 세션 부재 캐시에 남기지 않는다.
        if (isPermissionDeniedError(error)) {
          logClientError("getPublicUserAvatarProfiles", error, { userId }, services);
          return null;
        }
        throw error;
      });
      pending = request.finally(() => { if (current.pending.get(userId) === pending) current.pending.delete(userId); });
      current.pending.set(userId, pending);
      if (current.pending.size > AVATAR_CACHE_LIMIT) current.pending.delete(current.pending.keys().next().value!);
    }
    return [userId, await pending] as const;
  }));
  return new Map(pairs.flatMap(([uid, profile]) => profile?.photoURL ? [[uid, profile] as const] : []));
}

export async function searchPublicUserProfilesPage(searchText: string, cursor: QueryDocumentSnapshot<DocumentData> | null = null, maxResults = SEARCH_PAGE_SIZE, match: "prefix" | "exact" = "prefix", database = firestore) {
  const text = searchText.trim();
  if (!text) return { items: [], cursor: null, hasMore: false };
  const snap = await getDocs(query(
    collection(database, "users_public"),
    ...(match === "exact" ? [where("nickname", "==", text)] : [
      where("nickname", ">=", text),
      where("nickname", "<=", `${text}\uf8ff`),
    ]),
    orderBy("nickname"),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(Math.min(maxResults, SEARCH_PAGE_SIZE)),
  ));
  return { items: snap.docs.map((item) => toPublicUserProfile(item.id, item.data())), cursor: snap.docs[snap.docs.length - 1] ?? null, hasMore: snap.docs.length === Math.min(maxResults, SEARCH_PAGE_SIZE) };
}

export async function searchPublicUserProfilesByNickname(searchText: string, maxResults = SEARCH_PAGE_SIZE): Promise<PublicUserProfile[]> {
  return (await searchPublicUserProfilesPage(searchText, null, maxResults)).items;
}
