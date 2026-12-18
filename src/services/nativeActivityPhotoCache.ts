import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "./errorLogger";
import { authorizeNativeActivityPhoto, loadNativeActivityPhoto, type NativePhotoReference } from "./nativeActivityPhoto";

export const PHOTO_REVALIDATE_AFTER_MS = 5 * 60_000;
const MAX_PHOTOS = 32;
const MAX_BYTES = 24 * 1024 * 1024;

type Viewer = FirebaseServices["auth"]["currentUser"];
type Snapshot = { url: string | null; error: unknown };
const EMPTY: Snapshot = { url: null, error: null };
const EXPIRED: Snapshot = { url: null, error: new Error("photo_access_expired") };
const DENIED: Snapshot = { url: null, error: { code: "functions/permission-denied" } };
const MISSING: Snapshot = { url: null, error: { code: "functions/not-found" } };
const UNAUTHENTICATED: Snapshot = { url: null, error: { code: "functions/unauthenticated" } };
type Consumer = { notify: (value: Snapshot) => void; enabled: boolean };
type PhotoEntry = {
  photo: NativePhotoReference;
  snapshot: Snapshot;
  data: { url: string; bytes: number; verifiedAt: number } | null;
  pending: boolean;
  generation: number;
  started: boolean;
  consumers: Set<Consumer>;
};
type Scope = {
  services: FirebaseServices;
  uid: string | null;
  viewer: Viewer | undefined;
  signedInAt: string | undefined;
  entries: Map<string, PhotoEntry>;
  stopAuth?: () => void;
};

const scopes = new WeakMap<FirebaseServices, Scope>();
const photoKey = (photo: NativePhotoReference) => JSON.stringify([photo.activityId, photo.photoId]);
const isVisible = () => document.visibilityState !== "hidden";
const approved = (scope: Scope) => scope.services.isSessionApproved?.(scope.viewer ?? null) !== false;
const sameSession = (scope: Scope, uid: string | null) => {
  const viewer = scope.services.auth?.currentUser;
  return scope.uid === uid && scope.viewer === viewer && scope.signedInAt === viewer?.metadata?.lastSignInTime && approved(scope);
};
const isCurrent = (scope: Scope) => scopes.get(scope.services) === scope && sameSession(scope, scope.uid);
const isFresh = (verifiedAt: number) => {
  const age = Date.now() - verifiedAt;
  return age >= 0 && age < PHOTO_REVALIDATE_AFTER_MS;
};

function publish(entry: PhotoEntry, snapshot: Snapshot) {
  if (entry.snapshot === snapshot) return;
  entry.snapshot = snapshot;
  for (const { notify } of entry.consumers) notify(snapshot);
}

function clearData(entry: PhotoEntry) {
  if (entry.data) URL.revokeObjectURL(entry.data.url);
  entry.data = null;
}

function discard(entry: PhotoEntry, snapshot = EMPTY) {
  entry.generation++;
  clearData(entry);
  publish(entry, snapshot);
}

function clearScope(scope: Scope) {
  if (scopes.get(scope.services) === scope) scopes.delete(scope.services);
  scope.stopAuth?.();
  for (const entry of scope.entries.values()) discard(entry);
  scope.entries.clear();
}

function trim(scope: Scope) {
  const populated = Array.from(scope.entries.values()).filter(entry => entry.data !== null);
  let count = populated.length;
  let bytes = populated.reduce((sum, entry) => sum + (entry.data?.bytes ?? 0), 0);
  for (const entry of populated) {
    if (count <= MAX_PHOTOS && bytes <= MAX_BYTES) return;
    if (entry.pending || Array.from(entry.consumers).some(consumer => consumer.enabled)) continue;
    bytes -= entry.data!.bytes;
    count--;
    discard(entry);
    entry.started = false;
    if (!entry.consumers.size) scope.entries.delete(photoKey(entry.photo));
  }
}

/** Drop access proven stale by an activity denial, deletion or visibility change. */
export function revokeCachedNativeActivityPhoto(services: FirebaseServices, activityId: string, photoId?: string) {
  const scope = scopes.get(services);
  if (!scope) return;
  for (const [key, entry] of scope.entries) {
    if (entry.photo.activityId !== activityId || (photoId !== undefined && entry.photo.photoId !== photoId)) continue;
    discard(entry, photoId === undefined ? DENIED : MISSING);
    if (!entry.consumers.size && !entry.pending) scope.entries.delete(key);
  }
}

export function expireCachedNativeActivityPhotos(services: FirebaseServices, activityId: string) {
  const scope = scopes.get(services);
  if (!scope) return;
  for (const entry of scope.entries.values()) {
    if (entry.photo.activityId !== activityId) continue;
    entry.generation++;
    if (entry.data) entry.data.verifiedAt = -Infinity;
    publish(entry, EXPIRED);
  }
}

function request(scope: Scope, entry: PhotoEntry, retry = false) {
  if (!isVisible() || !isCurrent(scope) || entry.pending) return;
  if (!retry && entry.data) {
    if (!isFresh(entry.data.verifiedAt)) publish(entry, EXPIRED);
    else if (entry.snapshot.url !== entry.data.url) publish(entry, { url: entry.data.url, error: null });
    return;
  }
  if (!retry && (entry.snapshot === DENIED || entry.snapshot === MISSING || entry.snapshot === EXPIRED || entry.snapshot === UNAUTHENTICATED)) return;
  const { photo } = entry;
  const { services, viewer } = scope;
  const generation = ++entry.generation;
  const current = () => entry.generation === generation && isCurrent(scope);
  const revalidate = entry.data !== null;
  if (!revalidate) clearData(entry);
  entry.started = true;
  entry.pending = true;
  publish(entry, EMPTY);
  const load = revalidate ? authorizeNativeActivityPhoto(services, photo).then(() => null) : loadNativeActivityPhoto(services, photo);
  void load.then(blob => {
    if (!current()) return;
    if (blob) entry.data = { url: URL.createObjectURL(blob), bytes: blob.size, verifiedAt: Date.now() };
    if (!entry.data) return;
    entry.data.verifiedAt = Date.now();
    publish(entry, { url: entry.data.url, error: null });
  }).catch(error => {
    if (!current()) return;
    const code = (error as { code?: string } | null)?.code;
    if (revalidate) {
      if (code !== "not-found" && code !== "functions/not-found") logClientError("useNativeActivityPhoto.revalidate", error, { ...photo }, services, viewer);
    } else if (!(error instanceof Error && error.message === "account_changed")) {
      logClientError("useNativeActivityPhoto.load", error, { ...photo }, services, viewer, "", current);
    }
    if (code === "permission-denied" || code === "functions/permission-denied") {
      revokeCachedNativeActivityPhoto(services, photo.activityId);
    } else if (code === "unauthenticated" || code === "functions/unauthenticated") {
      // No cached bytes survive a rejected session. Keep mounted subscriptions
      // connected so an explicit retry can authenticate again with the same SDK user.
      for (const [key, cached] of scope.entries) {
        discard(cached, UNAUTHENTICATED);
        if (!cached.consumers.size && !cached.pending) scope.entries.delete(key);
      }
    } else {
      if (code === "not-found" || code === "functions/not-found") clearData(entry);
      publish(entry, { url: null, error });
    }
  }).finally(() => {
    entry.pending = false;
    if (!isCurrent(scope)) return;
    if (!entry.data && !entry.consumers.size) scope.entries.delete(photoKey(photo));
    trim(scope);
  });
}

export function getFreshNativeActivityPhoto(services: FirebaseServices, uid: string | null, photo: NativePhotoReference) {
  const scope = scopes.get(services);
  if (!scope || !sameSession(scope, uid)) return EMPTY;
  const entry = scope.entries.get(photoKey(photo));
  return entry?.data && isFresh(entry.data.verifiedAt) ? entry.snapshot : EMPTY;
}

/** In-memory only. Exactly matching photo requests share one object URL within a Firebase sign-in. */
export function subscribeNativeActivityPhoto(services: FirebaseServices, uid: string | null, photo: NativePhotoReference, notify: Consumer["notify"]) {
  let scope = scopes.get(services);
  if (scope && !sameSession(scope, uid)) { clearScope(scope); scope = undefined; }
  if (!scope) {
    if (services.isSessionApproved?.(services.auth?.currentUser ?? null) === false) return null;
    const viewer = services.auth?.currentUser;
    const created: Scope = { services, uid, viewer, signedInAt: viewer?.metadata?.lastSignInTime, entries: new Map() };
    scopes.set(services, created);
    created.stopAuth = services.auth?.onAuthStateChanged?.(() => {
      if (scopes.get(services) === created && !sameSession(created, created.uid)) clearScope(created);
    });
    scope = created;
  }
  const owner = scope;
  const key = photoKey(photo);
  const entry: PhotoEntry = owner.entries.get(key) ?? { photo, data: null, snapshot: EMPTY, pending: false, generation: 0, started: false, consumers: new Set() };
  owner.entries.delete(key);
  owner.entries.set(key, entry);
  const consumer: Consumer = { notify, enabled: false };
  entry.consumers.add(consumer);
  notify(entry.data && !isFresh(entry.data.verifiedAt) ? EXPIRED : entry.snapshot);
  return {
    setEnabled(enabled: boolean) {
      consumer.enabled = enabled;
      if (enabled) {
        owner.entries.delete(key);
        owner.entries.set(key, entry);
        request(owner, entry);
      }
      else trim(owner);
    },
    onVisible() {
      if (entry.data && !isFresh(entry.data.verifiedAt)) publish(entry, EXPIRED);
      else if (consumer.enabled && !entry.started) request(owner, entry);
    },
    retry: () => request(owner, entry, true),
    rejectImage(url: string) {
      if (entry.data?.url === url) discard(entry, { url: null, error: new Error("photo_image_decode_failed") });
    },
    close() {
      entry.consumers.delete(consumer);
      // The host grant belongs to its mounted surface, not a later embed.
      if (services.scope === "embedded" && !Array.from(owner.entries.values()).some(item => item.consumers.size)) clearScope(owner);
      else if (!entry.data && !entry.pending && !entry.consumers.size && owner.entries.get(key) === entry) owner.entries.delete(key);
      else trim(owner);
    },
  };
}
