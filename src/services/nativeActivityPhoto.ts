import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { callApprovedActivityRead, reportApprovedActivityReadFailure } from "../embedded/callApprovedActivityRead";
import { isFunctionsGatewayRuntime, getRuntimeConfig, isEmulatorRuntime } from "./runtimeConfig";
import { announceActivityContentChange } from "./activityContentChanged";
import { createPublicActivityClient, type PublicActivityDetail } from "./publicActivityDetail";
import type { PublicActivityReceipt } from "./publicActivityDetailCache";

export interface NativePhotoReference { activityId: string; photoId: string }
const id = /^[A-Za-z0-9_-]{1,160}$/;
export function isNativePhotoReference(value: unknown): value is NativePhotoReference {
  if (!value || typeof value !== "object") return false;
  const photo = value as NativePhotoReference;
  return typeof photo.activityId === "string" && id.test(photo.activityId) && typeof photo.photoId === "string" && id.test(photo.photoId);
}
export function isLegacyActivityPhotoUrl(url: string): boolean {
  try { return decodeURIComponent(url).includes("activity_photos/"); } catch { return true; }
}
const connected = new WeakSet<object>();
function assertPhotoViewer(services: FirebaseServices, viewer: FirebaseServices["auth"]["currentUser"]): void {
  if (services.auth.currentUser !== viewer || services.isSessionApproved?.(viewer) === false) throw new Error("account_changed");
}
async function call<T>(services: FirebaseServices, name: string, payload: object): Promise<T> {
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const assertCurrent = () => {
    assertPhotoViewer(services, viewer);
    if (viewer?.metadata?.lastSignInTime !== signedInAt) throw new Error("account_changed");
  };
  assertCurrent();
  if (services.scope === "embedded" && name === "getActivityPhotoData") {
    const signal = AbortSignal.timeout(30000);
    const assertRequestCurrent = () => {
      assertCurrent();
      if (services.isSessionApproved?.(viewer) !== true) throw new Error("account_changed");
      signal.throwIfAborted();
    };
    const data = await callApprovedActivityRead<T>(services, viewer, name, "asia-northeast3", payload, assertRequestCurrent, signal);
    assertRequestCurrent();
    return data;
  }
  await services.ensureAppCheckReady();
  assertCurrent();
  const functions = isFunctionsGatewayRuntime(getRuntimeConfig()) ? services.functions : getFunctions(services.functions.app, "asia-northeast3");
  if (isEmulatorRuntime() && !connected.has(functions)) {
    connectFunctionsEmulator(functions, "localhost", Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001));
    connected.add(functions);
  }
  const result = await httpsCallable<object, T>(functions, name, { timeout: 30000 })(payload);
  assertCurrent();
  return result.data;
}
// Coalesce only overlapping reads. Settled bytes/permissions are never cached.
// A new sign-in gets a new request scope even when Firebase reuses its User object.
const pendingReads = new WeakMap<FirebaseServices, {
  viewer: FirebaseServices["auth"]["currentUser"];
  signedInAt: string | undefined;
  requests: Map<string, Promise<unknown>>;
}>();
function sharePhotoRead<T>(services: FirebaseServices, photo: NativePhotoReference, kind: "bytes" | "access", read: () => Promise<T>): Promise<T> {
  const viewer = services.auth.currentUser;
  assertPhotoViewer(services, viewer);
  const signedInAt = viewer?.metadata?.lastSignInTime;
  let scope = pendingReads.get(services);
  if (!scope || scope.viewer !== viewer || scope.signedInAt !== signedInAt) {
    scope = { viewer, signedInAt, requests: new Map() };
    pendingReads.set(services, scope);
  }
  const key = JSON.stringify([kind, photo.activityId, photo.photoId]);
  const existing = scope.requests.get(key);
  if (existing) return existing as Promise<T>;
  const requests = scope.requests;
  const pending = read().finally(() => { if (requests.get(key) === pending) requests.delete(key); });
  requests.set(key, pending);
  return pending;
}
export async function loadNativeActivityPhoto(services: FirebaseServices, photo: NativePhotoReference): Promise<Blob> {
  if (!isNativePhotoReference(photo)) throw new Error("invalid_photo");
  return sharePhotoRead(services, photo, "bytes", async () => {
    const viewer = services.auth.currentUser;
    const data = await call<{ base64: string; contentType: string }>(services, "getActivityPhotoData", photo);
    try {
      if (!data || !["image/webp", "image/jpeg", "image/png"].includes(data.contentType) || typeof data.base64 !== "string"
        || !data.base64.length || data.base64.length > 6990508 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.base64)) throw new Error("invalid_photo");
      const bytes = Uint8Array.from(atob(data.base64), char => char.charCodeAt(0));
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error("invalid_photo");
      return new Blob([bytes], { type: data.contentType });
    } catch (error) {
      if (services.scope === "embedded") reportApprovedActivityReadFailure(services, viewer, "getActivityPhotoData", "contract");
      throw error;
    }
  });
}
export async function uploadNativeActivityPhoto(services: FirebaseServices, photo: NativePhotoReference, blob: Blob, location?: [number, number] | null) {
  const viewer = services.auth.currentUser;
  if (!viewer || viewer.isAnonymous) throw new Error("sign_in_required");
  if (!isNativePhotoReference(photo) || blob.size === 0 || blob.size > 5 * 1024 * 1024) throw new Error("invalid_photo");
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("photo_read_failed"));
    reader.readAsDataURL(blob);
  });
  if (services.auth.currentUser !== viewer) throw new Error("account_changed");
  return call<{ photoId: string; nativePhoto: NativePhotoReference }>(services, "uploadActivityPhoto", {
    ...photo, base64, contentType: blob.type, ...(location ? { location: { lat: location[0], lon: location[1] } } : {}),
  });
}

/** Revalidate a currently displayed image without downloading its bytes again. */
export async function authorizeNativeActivityPhoto(services: FirebaseServices, photo: NativePhotoReference): Promise<void> {
  if (!isNativePhotoReference(photo)) throw new Error("invalid_photo");
  return sharePhotoRead(services, photo, "access", async () => {
    const viewer = services.auth.currentUser;
    const result = await call<{ authorized: boolean }>(services, "getActivityPhotoData", { ...photo, accessOnly: true });
    if (result?.authorized !== true) {
      if (services.scope === "embedded") reportApprovedActivityReadFailure(services, viewer, "getActivityPhotoData", "contract");
      throw new Error("photo_access_unconfirmed");
    }
  });
}

export interface NativeActivityCover { photoId: string | null; coverRevision: string }
function coverResult(value: { photoId: unknown; coverRevision: unknown }): NativeActivityCover {
  if ((value.photoId !== null && (typeof value.photoId !== "string" || !id.test(value.photoId))) ||
    typeof value.coverRevision !== "string" || !value.coverRevision) throw new Error("invalid_cover_response");
  return { photoId: value.photoId, coverRevision: value.coverRevision };
}
export async function loadNativeActivityCover(
  services: FirebaseServices, activityId: string, receipt?: PublicActivityReceipt, refresh = false,
): Promise<NativeActivityCover> {
  const viewer = services.auth.currentUser;
  if (!viewer || viewer.isAnonymous) throw new Error("sign_in_required");
  const signedInAt = viewer.metadata?.lastSignInTime;
  const coverFrom = (detail: PublicActivityDetail) => {
    assertPhotoViewer(services, viewer);
    if (viewer.metadata?.lastSignInTime !== signedInAt) throw new Error("account_changed");
    if (detail.activity?.id !== activityId || detail.activity.userId !== viewer.uid) throw new Error("activity_owner_changed");
    return coverResult({ photoId: detail.nativeCoverPhotoId, coverRevision: detail.nativeCoverRevision });
  };
  const { readPublicActivityDetail } = await import("./publicActivityDetailCache");
  const authorized = await readPublicActivityDetail(services, activityId, async () => {
    const detail = await createPublicActivityClient(services).load(activityId);
    coverFrom(detail);
    return detail;
  }, { handoff: receipt, force: refresh });
  return coverFrom(authorized.detail);
}
export async function setNativeActivityCover(services: FirebaseServices, activityId: string, photoId: string | null, expectedCoverRevision: string): Promise<NativeActivityCover> {
  if (!services.auth.currentUser || services.auth.currentUser.isAnonymous) throw new Error("sign_in_required");
  if (!id.test(activityId) || (photoId !== null && !id.test(photoId)) || !expectedCoverRevision) throw new Error("invalid_cover_request");
  const result = coverResult(await call<NativeActivityCover>(services, "setActivityCoverPhoto", { activityId, photoId, expectedCoverRevision }));
  announceActivityContentChange(activityId);
  return result;
}

/**
 * Strava 에서 가져온 사진을 O-Rider 화면(상세·피드)에서 숨기거나 다시 보인다. 주인만, Strava 원본은 그대로.
 * 반환값은 서버가 저장한 현재 숨김 목록 전체다. 성공하면 활동 내용 변경을 알린다.
 */
export async function setProviderPhotosHidden(services: FirebaseServices, activityId: string, photoIds: string[], hidden: boolean): Promise<string[]> {
  if (!services.auth.currentUser || services.auth.currentUser.isAnonymous) throw new Error("sign_in_required");
  if (!id.test(activityId) || !photoIds.length || photoIds.length > 50 || !photoIds.every(photoId => id.test(photoId))) throw new Error("invalid_photo");
  const result = await call<{ hiddenIds: unknown }>(services, "setActivityProviderPhotosHidden", { activityId, photoIds, hidden });
  if (!Array.isArray(result.hiddenIds) || !result.hiddenIds.every(value => typeof value === "string")) throw new Error("invalid_hidden_response");
  // 피드·다른 상세 화면이 기존 조회를 다시 하도록 알린다(서버가 피드 본문을 함께 다시 만들었다).
  announceActivityContentChange(activityId);
  return result.hiddenIds as string[];
}
