import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { collection, getCountFromServer, getDocs, limit, orderBy, query, startAfter } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 관계 관리 API 기본값. 임베드에서 쓰는 요약/구독 API는 services 인자를 받는다.
import { auth, firestore, ensureAppCheckReady } from "./firebase";
import { getActivitySocialFunctions } from "./activitySocialFunctions";
import { getPublicUserProfiles, type PublicUserProfile } from "./publicProfiles";
import { activitySubscriptionsBackendReady } from "../config/activitySubscriptions";

export type SubscriptionKind = "subscriptions" | "subscribers";
export interface ActivitySubscriptionRelation { userId: string; nickname: string | null; profileImage: string | null }
export interface ActivitySubscriptionSummary { targetUid: string; subscribed: boolean; subscriberCount: number; subscriptionCount: number }
export const ACTIVITY_SUBSCRIPTIONS_CHANGED_EVENT = "orider:activity-subscriptions-changed";
function assertOwner(uid: string, expectedUser = auth.currentUser, currentAuth = auth) {
  if (!uid || !expectedUser || currentAuth.currentUser !== expectedUser || expectedUser.uid !== uid || expectedUser.isAnonymous) throw new Error("activity-subscriptions-owner-required");
  return expectedUser;
}
function assertReady(): void {
  if (!activitySubscriptionsBackendReady()) throw Object.assign(new Error("activity-subscriptions-not-deployed"), { code: "subscriptions/not-deployed" });
}
export function isSubscriptionsNotDeployed(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "subscriptions/not-deployed");
}
export async function readOwnFriendCount(uid: string, services?: FirebaseServices): Promise<number> {
  const currentAuth = services?.auth ?? auth;
  const expectedUser = assertOwner(uid, currentAuth.currentUser, currentAuth);
  const snapshot = await getCountFromServer(collection(services?.firestore ?? firestore, "friends", uid, "users"));
  assertOwner(uid, expectedUser, currentAuth);
  return snapshot.data().count;
}
export async function readOwnSubscriptionPage(uid: string, kind: SubscriptionKind, cursor: string | null = null, options: { hydrateProfiles?: boolean; services?: FirebaseServices } = {}) {
  return readOwnRelationshipPage(uid, kind, cursor, options);
}
export async function readOwnBlockedPage(uid: string, cursor: string | null = null, services?: FirebaseServices) {
  return readOwnRelationshipPage(uid, "blocked", cursor, { services });
}
async function readOwnRelationshipPage(uid: string, kind: SubscriptionKind | "blocked", cursor: string | null, options: { hydrateProfiles?: boolean; services?: FirebaseServices }) {
  const currentAuth = options.services?.auth ?? auth;
  const database = options.services?.firestore ?? firestore;
  const expectedUser = assertOwner(uid, currentAuth.currentUser, currentAuth); assertReady();
  const source = kind === "blocked" ? collection(database, "users", uid, "blocks") : collection(database, kind, uid, "users");
  const snapshot = await getDocs(query(source, orderBy("__name__"),
    ...(cursor ? [startAfter(cursor)] : []), limit(21)));
  assertOwner(uid, expectedUser, currentAuth);
  if (snapshot.metadata?.fromCache) throw new Error("activity-subscriptions-server-confirmation-required");
  const page = snapshot.docs.slice(0, 20);
  const profiles = options.hydrateProfiles === false ? new Map<string, PublicUserProfile>() : await getPublicUserProfiles(page.map(row => row.id), database, options.services);
  assertOwner(uid, expectedUser, currentAuth);
  return {
    items: page.map(row => {
      const profile = profiles.get(row.id);
      return { userId: row.id, nickname: profile?.nickname ?? null, profileImage: profile?.photoURL ?? null } satisfies ActivitySubscriptionRelation;
    }),
    cursor: page[page.length - 1]?.id ?? null,
    hasMore: snapshot.docs.length > 20,
  };
}
export async function getActivitySubscriptionSummary(uid: string, targetUid: string, services?: FirebaseServices): Promise<ActivitySubscriptionSummary> {
  const currentAuth = services?.auth ?? auth;
  const expectedUser = assertOwner(uid, currentAuth.currentUser, currentAuth); assertReady();
  await (services?.ensureAppCheckReady ?? ensureAppCheckReady)(); assertOwner(uid, expectedUser, currentAuth);
  const { data } = await httpsCallable<{ targetUid: string }, ActivitySubscriptionSummary>(getActivitySocialFunctions(services?.functions), "getActivitySubscriptionSummary")({ targetUid });
  assertOwner(uid, expectedUser, currentAuth);
  if (data.targetUid !== targetUid || typeof data.subscribed !== "boolean" || !Number.isSafeInteger(data.subscriberCount)
    || data.subscriberCount < 0 || !Number.isSafeInteger(data.subscriptionCount) || data.subscriptionCount < 0) throw new Error("activity-subscriptions-invalid-response");
  return data;
}
export async function setActivitySubscription(uid: string, targetUid: string, subscribed: boolean, services?: FirebaseServices) {
  const currentAuth = services?.auth ?? auth;
  const expectedUser = assertOwner(uid, currentAuth.currentUser, currentAuth); assertReady();
  if (!targetUid || targetUid === uid || targetUid.includes("/")) throw new Error("activity-subscriptions-invalid-target");
  await (services?.ensureAppCheckReady ?? ensureAppCheckReady)(); assertOwner(uid, expectedUser, currentAuth);
  const { data } = await httpsCallable<{ targetUid: string; subscribed: boolean }, { targetUid: string; subscribed: boolean }>(getActivitySocialFunctions(services?.functions), "setActivitySubscription")({ targetUid, subscribed });
  assertOwner(uid, expectedUser, currentAuth);
  if (data.targetUid !== targetUid || data.subscribed !== subscribed) throw new Error("activity-subscriptions-invalid-response");
  window.dispatchEvent(new CustomEvent(ACTIVITY_SUBSCRIPTIONS_CHANGED_EVENT, { detail: { uid } }));
  return data;
}

export async function unblockActivitySubscriptionTarget(uid: string, targetUid: string, services?: FirebaseServices): Promise<void> {
  const currentAuth = services?.auth ?? auth;
  const expectedUser = currentAuth.currentUser;
  const assertCurrent = () => {
    assertOwner(uid, expectedUser, currentAuth);
    if (services?.scope === "embedded" && services.isSessionApproved?.(expectedUser) !== true) {
      throw new Error("activity-subscriptions-owner-required");
    }
  };
  assertCurrent();
  assertReady();
  await (services?.ensureAppCheckReady ?? ensureAppCheckReady)();
  assertCurrent();
  const { data } = await httpsCallable<{ targetUid: string; blocked: boolean }, { targetUid: string; blocked: boolean }>(getActivitySocialFunctions(services?.functions), "setActivitySocialBlock")({ targetUid, blocked: false });
  if (data.targetUid !== targetUid || data.blocked !== false) throw new Error("activity-subscriptions-invalid-response");
  assertCurrent();
  window.dispatchEvent(new CustomEvent(ACTIVITY_SUBSCRIPTIONS_CHANGED_EVENT, { detail: { uid } }));
}
