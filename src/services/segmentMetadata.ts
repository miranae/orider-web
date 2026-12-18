import { httpsCallable } from "firebase/functions";
import { callApprovedActivityRead } from "../embedded/callApprovedActivityRead";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
// Non-embedded callers retain the ordinary web defaults; embedded callers pass their isolated services.
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 metadata 기본값. 임베드 선수 프로필은 첫 조회와 추가 조회 모두 isolated services를 주입한다.
import { ensureAppCheckReady, functions, auth } from "./firebase";
export type SegmentMetadata = { id: string; name?: string; distance?: number; [key: string]: unknown };
type SegmentMetadataServices = Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady" | "isSessionApproved" | "scope">
  & Partial<Pick<FirebaseServices, "getAppCheckToken" | "firestore">>;
type SegmentMetadataPage = { items: SegmentMetadata[]; cursor: string | null; hasMore: boolean };
type SegmentMetadataRequest = { cursor?: string; publicOnly?: boolean } & (
  | { mode?: "popular" | "creator"; ids?: string[]; creatorUid?: string; keyword?: never }
  | { mode: "search"; keyword: string; ids?: never; creatorUid?: never }
);
type SegmentMetadataReuse = { revision: string };
type Receipt = { value: SegmentMetadataPage; expiresAt: number };
type Viewer = SegmentMetadataServices["auth"]["currentUser"];
const cache = new WeakMap<SegmentMetadataServices, { viewer: Viewer; signedInAt?: string; pages: Map<string, Receipt> }>();
const RECEIPT_MS = 30_000;
const MAX_CACHED_PAGES = 24;

export async function loadSegmentMetadataPage(request: SegmentMetadataRequest, injected?: SegmentMetadataServices, reuse?: SegmentMetadataReuse) {
  const services: SegmentMetadataServices = injected ?? { auth, functions, ensureAppCheckReady };
  const user = services.auth.currentUser;
  const uid = user?.uid ?? null;
  const signedInAt = user?.metadata?.lastSignInTime;
  const assertAccount = () => {
    if (services.auth.currentUser !== user || (services.auth.currentUser?.uid ?? null) !== uid
      || user?.metadata?.lastSignInTime !== signedInAt || services.isSessionApproved?.(user) === false) {
      if (cache.get(services)?.viewer === user) cache.delete(services);
      throw new Error("account_changed");
    }
  };
  assertAccount();
  const canReuse = injected && reuse && request.mode === "creator" && request.creatorUid !== uid && !request.ids
    && (!request.publicOnly || services.scope !== "embedded" || services.isSessionApproved?.(user) === true);
  const key = JSON.stringify([request.ids, request.mode, request.creatorUid, request.cursor, request.publicOnly, reuse?.revision]);
  let scope = canReuse ? cache.get(services) : undefined;
  if (canReuse && (!scope || scope.viewer !== user || scope.signedInAt !== signedInAt)) {
    scope = { viewer: user, signedInAt, pages: new Map() };
    cache.set(services, scope);
  }
  const previous = scope?.pages.get(key);
  if (previous) {
    scope?.pages.delete(key);
    const age = Date.now() - (previous.expiresAt - RECEIPT_MS);
    if (age >= 0 && age < RECEIPT_MS) {
      scope?.pages.set(key, previous);
      return previous.value;
    }
  }
  const requestedAt = Date.now();
  const accepted = (page: SegmentMetadataPage) => {
    assertAccount();
    // Only the public athlete sidebar fields are retained. Route geometry and owner reads stay live.
    if (scope && cache.get(services) === scope && page.items.every(item => !uid || item.createdByUid !== uid)) {
      const items = page.items.map(({ id, name, distance, status, createdAt }) => ({ id, name, distance, status, createdAt }));
      scope.pages.set(key, { value: { items, cursor: page.cursor, hasMore: page.hasMore }, expiresAt: requestedAt + RECEIPT_MS });
      while (scope.pages.size > MAX_CACHED_PAGES) scope.pages.delete(scope.pages.keys().next().value!);
    }
    return page;
  };
  if (request.publicOnly && injected?.scope === "embedded") {
    if (!injected.getAppCheckToken || !injected.firestore) throw new Error("embedded_segment_services_missing");
    const signal = AbortSignal.timeout(5000);
    const result = await callApprovedActivityRead<SegmentMetadataPage>(injected as FirebaseServices, user, "getPublicSegmentMetadata", "asia-northeast3", request, () => {
      signal.throwIfAborted();
      assertAccount();
    }, signal);
    return accepted(result);
  }
  await services.ensureAppCheckReady();
  assertAccount();
  const callable = request.publicOnly
    ? httpsCallable<typeof request, SegmentMetadataPage>(services.functions, "getPublicSegmentMetadata", { timeout: 5000 })
    : httpsCallable<typeof request, SegmentMetadataPage>(services.functions, "getPublicSegmentMetadata");
  const result = await callable(request);
  return accepted(result.data);
}
export async function loadSegmentMetadata(ids: string[], services?: SegmentMetadataServices) {
  return ids.length ? (await loadSegmentMetadataPage({ ids }, services)).items : [];
}
