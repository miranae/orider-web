import { announceActivityListInvalidation } from "./activityContentChanged";
import { doc, onSnapshot } from "firebase/firestore";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { activityMapWorldEndpoint, subscribeActivityMapSignals } from "../features/ride-world/activityMapSignalPool";
import type { ActivityStreams } from "@shared/types";
import type { ActivityOverviewResponse } from "@shared/types/activity-overview";
import { isPermissionDeniedError } from "../utils/firebaseErrors";
import { revokeCachedNativeActivityPhoto } from "./nativeActivityPhotoCache";
import type { PublicActivityDetail, PublicCommentsPage } from "./publicActivityDetail";

export const PUBLIC_ACCESS_VERIFIED_TTL_MS = 5 * 60_000;
const MAX_CACHED_DETAILS = 8;
const MAX_CACHED_STREAMS = 2;
const MAX_CACHED_COMMENT_PAGES = 8;
const COMMENT_PAGE_TTL_MS = 30_000;
const SIGNAL_BASELINE_WAIT_MS = 250;

type Viewer = FirebaseServices["auth"]["currentUser"];
export type PublicActivityReceipt = { detail: PublicActivityDetail; verifiedAt: number };
type DetailSubreads = {
  streams: ActivityStreams;
  photos: { photos: NonNullable<PublicActivityDetail["content"]["photos"]>; truncated: boolean };
  "overview:ko": ActivityOverviewResponse;
  "overview:en": ActivityOverviewResponse;
};
type Subread<T> = { pending: Promise<T> } | { result: T };
type CommentPage = { pending: Promise<PublicCommentsPage> } | { result: PublicCommentsPage; loadedAt: number };
type Entry = {
  version: number;
  revokedAt?: number;
  receipt?: PublicActivityReceipt;
  subreads?: Map<keyof DetailSubreads, Subread<DetailSubreads[keyof DetailSubreads]>>;
  commentPages?: Map<string | null, CommentPage>;
  reusableReceipt: boolean;
  pending?: { version: number; promise: Promise<PublicActivityReceipt> };
  listeners: Set<() => void>;
  stopSignals?: () => void;
  timeout?: ReturnType<typeof setTimeout>;
  watching: boolean;
  firestoreBaselinesNeeded: number;
  worldReady: boolean;
  worldDenied: boolean;
  firestoreDenied: boolean;
  baselineWaiters: Set<() => void>;
};
type Scope = {
  services: FirebaseServices;
  contextUid: string | null;
  viewer: Viewer;
  entries: Map<string, Entry>;
  stopAuth?: () => void;
};

const scopes = new WeakMap<FirebaseServices, Scope>();
const receiptOwners = new WeakMap<PublicActivityReceipt, { scope: Scope; entry: Entry; version: number }>();
const isFresh = ({ verifiedAt }: PublicActivityReceipt) => {
  const age = Date.now() - verifiedAt;
  return age >= 0 && age < PUBLIC_ACCESS_VERIFIED_TTL_MS;
};
const signalsReady = (entry: Entry) => entry.watching && !entry.firestoreBaselinesNeeded && entry.worldReady;
function releaseBaselineWaiters(entry: Entry) {
  for (const done of entry.baselineWaiters) done();
}
function waitForBaselines(entry: Entry) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); entry.baselineWaiters.delete(done); resolve(); };
    const timer = setTimeout(done, SIGNAL_BASELINE_WAIT_MS);
    entry.baselineWaiters.add(done);
  });
}
function isCurrent(scope: Scope) {
  const viewer = scope.services.auth.currentUser;
  return scopes.get(scope.services) === scope && (viewer?.uid ?? null) === (scope.viewer?.uid ?? null)
    && (scope.services.scope === "embedded" ? scope.services.isSessionApproved?.(viewer) === true : scope.services.isSessionApproved?.(viewer) !== false);
}
function remove(scope: Scope, id: string, entry: Entry) {
  if (scope.entries.get(id) !== entry) return;
  scope.entries.delete(id);
  clearTimeout(entry.timeout);
  releaseBaselineWaiters(entry);
  entry.stopSignals?.();
}
export function clearPublicActivityDetails(services: FirebaseServices) {
  const scope = scopes.get(services);
  if (!scope) return;
  scopes.delete(services);
  scope.stopAuth?.();
  for (const [id, entry] of scope.entries) remove(scope, id, entry);
}
function trim(scope: Scope) {
  for (const [id, entry] of scope.entries) {
    if (scope.entries.size <= MAX_CACHED_DETAILS) break;
    if (!entry.pending && !entry.listeners.size) remove(scope, id, entry);
  }
}
function invalidate(entry: Entry, notify = true) {
  entry.version++;
  entry.receipt = undefined;
  entry.subreads = undefined;
  entry.commentPages = undefined;
  if (notify) for (const listener of entry.listeners) listener();
}
export function forgetPublicActivityDetail(services: FirebaseServices, id: string, revoked = false) {
  if (revoked) announceActivityListInvalidation(services, id);
  const entry = scopes.get(services)?.entries.get(id);
  if (!entry) return;
  invalidate(entry, false);
  if (revoked) entry.revokedAt = entry.version;
}
export function discardPublicActivityRevisit(services: FirebaseServices, id: string) {
  const entry = scopes.get(services)?.entries.get(id);
  if (entry) entry.reusableReceipt = false;
}

function watchSignals(scope: Scope, id: string, entry: Entry) {
  const { services, viewer } = scope;
  const endpoint = activityMapWorldEndpoint(services.firestore.app?.options?.projectId, viewer);
  entry.worldReady = !endpoint;
  entry.firestoreBaselinesNeeded = viewer && !viewer.isAnonymous ? 2 : 1;
  const changedActivity = () => {
    announceActivityListInvalidation(services, id);
    invalidate(entry);
  };
  const watch = (collection: string, key: string) => {
    let previous: number | undefined;
    return onSnapshot(doc(services.firestore, collection, key), { includeMetadataChanges: true }, snapshot => {
      if (!isCurrent(scope) || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      const revision = snapshot.data()?.seq ?? 0;
      if (previous === undefined) entry.firestoreBaselinesNeeded--;
      if (previous !== undefined && revision !== previous) changedActivity();
      previous = revision;
      if (signalsReady(entry)) releaseBaselineWaiters(entry);
    }, error => {
      if (!isCurrent(scope)) return;
      entry.watching = false;
      if (isPermissionDeniedError(error) && !entry.firestoreDenied) {
        entry.firestoreDenied = true;
        revokeCachedNativeActivityPhoto(services, id);
        changedActivity();
      }
      releaseBaselineWaiters(entry);
    });
  };
  const stopActivity = watch("activity_map_signals", id);
  const stopViewer = viewer && !viewer.isAnonymous ? watch("activity_map_viewer_signals", viewer.uid) : undefined;
  const stopWorld = endpoint ? subscribeActivityMapSignals(services, viewer, endpoint, [id], (ready, _failed, denied, changed) => {
    if (!isCurrent(scope)) return;
    entry.worldReady = ready;
    if (denied) {
      if (!entry.worldDenied) {
        entry.worldDenied = true;
        revokeCachedNativeActivityPhoto(services, id);
        changedActivity();
      }
      releaseBaselineWaiters(entry);
    } else if (ready) {
      const accessRestored = entry.worldDenied;
      entry.worldDenied = false;
      if (accessRestored || changed) changedActivity();
      if (signalsReady(entry)) releaseBaselineWaiters(entry);
    }
  }) : undefined;
  const changed = (event: Event) => {
    if (!isCurrent(scope)) return;
    const detail = (event as CustomEvent<{ activityId?: string; uid?: string | null; commentsOnly?: boolean }>).detail;
    if ((detail?.uid && detail.uid !== viewer?.uid) || (detail?.activityId && detail.activityId !== id)) return;
    if (event.type === "orider:activity-content-changed" && detail?.activityId === id && detail.commentsOnly === true) {
      // A confirmed edit/delete changes the thread and preview, but its activity ACL is still valid.
      entry.commentPages = undefined;
      entry.reusableReceipt = false;
      return;
    }
    invalidate(entry);
  };
  window.addEventListener("orider:activity-content-changed", changed);
  window.addEventListener("orider:activity-safety-changed", changed);
  return () => {
    stopActivity(); stopViewer?.(); stopWorld?.();
    window.removeEventListener("orider:activity-content-changed", changed);
    window.removeEventListener("orider:activity-safety-changed", changed);
  };
}

function getEntry(services: FirebaseServices, id: string, contextUid: string | null): { scope: Scope; entry: Entry } {
  let scope = scopes.get(services);
  if (scope && (scope.contextUid !== contextUid || !isCurrent(scope))) { clearPublicActivityDetails(services); scope = undefined; }
  if (!scope) {
    const viewer = services.auth.currentUser;
    const created: Scope = { services, contextUid, viewer, entries: new Map() };
    scope = created;
    scopes.set(services, created);
    if (!isCurrent(created)) { clearPublicActivityDetails(services); throw Error("account_changed"); }
    created.stopAuth = services.auth.onAuthStateChanged?.(() => {
      if (scopes.get(services) === created && !isCurrent(created)) clearPublicActivityDetails(services);
    });
  }
  const existing = scope.entries.get(id);
  const entry: Entry = existing ?? {
    version: 0, listeners: new Set(), watching: true, reusableReceipt: false,
    firestoreBaselinesNeeded: 0, worldReady: false, worldDenied: false, firestoreDenied: false, baselineWaiters: new Set(),
  };
  scope.entries.delete(id);
  scope.entries.set(id, entry);
  if (!existing) entry.stopSignals = watchSignals(scope, id, entry);
  return { scope, entry };
}

export function subscribePublicActivityDetailChanges(services: FirebaseServices, id: string, listener: () => void, contextUid = services.auth.currentUser?.uid ?? null) {
  if (services.isSessionApproved?.(services.auth.currentUser) === false) return () => {};
  const { scope, entry } = getEntry(services, id, contextUid);
  entry.listeners.add(listener);
  if (entry.worldDenied || entry.firestoreDenied || entry.revokedAt === entry.version) listener();
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size && !entry.pending && (!entry.receipt || !isFresh(entry.receipt))) remove(scope, id, entry);
    else trim(scope);
  };
}

function remember(scope: Scope, id: string, entry: Entry, receipt: PublicActivityReceipt, reusable: boolean) {
  entry.receipt = receipt;
  entry.subreads = undefined;
  entry.commentPages = undefined;
  receiptOwners.set(receipt, { scope, entry, version: entry.version });
  entry.reusableReceipt = reusable;
  clearTimeout(entry.timeout);
  entry.timeout = setTimeout(() => {
    entry.receipt = undefined;
    entry.subreads = undefined;
    entry.commentPages = undefined;
    if (!entry.listeners.size && !entry.pending) remove(scope, id, entry);
  }, Math.max(0, receipt.verifiedAt + PUBLIC_ACCESS_VERIFIED_TTL_MS - Date.now()));
}

export class PublicActivitySubreadSuperseded extends Error {
  constructor() { super("public_activity_subread_superseded"); }
}

function owningEntry(services: FirebaseServices, receipt: PublicActivityReceipt) {
  const owner = receiptOwners.get(receipt);
  if (!owner || owner.scope.services !== services || !isCurrent(owner.scope)) return null;
  const { entry, version } = owner;
  return entry.version === version && owner.scope.entries.get(receipt.detail.activity.id) === entry
    && (entry.receipt === receipt || !entry.receipt) ? entry : null;
}

export function isPublicActivityReceiptCurrent(services: FirebaseServices, receipt: PublicActivityReceipt) {
  return owningEntry(services, receipt) !== null;
}

function isFreshCommentPage(page: CommentPage): page is Extract<CommentPage, { result: PublicCommentsPage }> {
  if (!("result" in page)) return false;
  const age = Date.now() - page.loadedAt;
  return age >= 0 && age < COMMENT_PAGE_TTL_MS;
}

export function getCachedPublicActivityComments(services: FirebaseServices, receipt: PublicActivityReceipt | null | undefined) {
  if (!receipt || !isFresh(receipt)) return undefined;
  const pages = owningEntry(services, receipt)?.commentPages;
  const comments = new Map<string, PublicCommentsPage["comments"][number]>();
  let nextCursor: string | null = null;
  let count = 0;
  while (pages && count < MAX_CACHED_COMMENT_PAGES) {
    const page = pages.get(nextCursor);
    if (!page || !isFreshCommentPage(page)) break;
    for (const comment of page.result.comments) comments.set(comment.id, comment);
    count++;
    nextCursor = page.result.nextCursor;
    if (nextCursor === null) break;
  }
  return count ? { comments: [...comments.values()], nextCursor } : undefined;
}

export function clearPublicActivityCommentPages(services: FirebaseServices, receipt: PublicActivityReceipt | null | undefined, staleCursor = false) {
  const entry = receipt && owningEntry(services, receipt);
  if (!entry) return;
  const first = entry.commentPages?.get(null);
  // Another reader may already have started rebuilding the same stale chain.
  if (!staleCursor || (first && "result" in first)) entry.commentPages = undefined;
}

export async function readPublicActivityCommentPage(
  services: FirebaseServices, receipt: PublicActivityReceipt | null | undefined, cursor: string | null,
  load: () => Promise<PublicCommentsPage>, reusable = true,
): Promise<PublicCommentsPage> {
  if (!receipt) return load();
  const entry = owningEntry(services, receipt);
  if (!entry) throw new PublicActivitySubreadSuperseded();
  const pages = reusable && isFresh(receipt) ? (entry.commentPages ??= new Map()) : undefined;
  const cached = pages?.get(cursor);
  if (cached && "pending" in cached) return cached.pending;
  if (cached && isFreshCommentPage(cached)) return cached.result;
  if (cached) pages?.delete(cursor);
  // Preserve the first consecutive pages if the reader has opened a long thread.
  const store = !!pages && pages.size < MAX_CACHED_COMMENT_PAGES;
  const verify = () => {
    if (owningEntry(services, receipt) !== entry || (pages && entry.commentPages !== pages && isFresh(receipt))) {
      throw new PublicActivitySubreadSuperseded();
    }
  };
  const pending = load().then(result => {
    verify();
    if (store && isFresh(receipt)) pages?.set(cursor, { result, loadedAt: Date.now() });
    return result;
  }).catch(error => {
    const current = pages?.get(cursor);
    if (current && "pending" in current && current.pending === pending) pages?.delete(cursor);
    verify();
    throw error;
  });
  if (store) pages?.set(cursor, { pending });
  return pending;
}

export function getCachedPublicActivitySubread<K extends keyof DetailSubreads>(
  services: FirebaseServices, receipt: PublicActivityReceipt | undefined, key: K,
): DetailSubreads[K] | undefined {
  if (!receipt || !isFresh(receipt)) return undefined;
  const cached = owningEntry(services, receipt)?.subreads?.get(key) as Subread<DetailSubreads[K]> | undefined;
  return cached && "result" in cached ? cached.result : undefined;
}

/** Cache only a successful subread of the exact server-approved detail. Export is a separate read. */
export async function readPublicActivitySubread<K extends keyof DetailSubreads>(
  services: FirebaseServices, receipt: PublicActivityReceipt | undefined, key: K,
  load: () => Promise<DetailSubreads[K]>, force = false,
): Promise<DetailSubreads[K]> {
  if (!receipt) return load();
  const entry = owningEntry(services, receipt);
  if (!entry) throw new PublicActivitySubreadSuperseded();
  const reusable = isFresh(receipt);
  const subreads = reusable ? (entry.subreads ??= new Map()) : undefined;
  const cached = subreads?.get(key) as Subread<DetailSubreads[K]> | undefined;
  if (cached && "pending" in cached) return cached.pending;
  if (!force && cached && "result" in cached) return cached.result;
  const verify = () => {
    if (owningEntry(services, receipt) !== entry) throw new PublicActivitySubreadSuperseded();
  };
  const pending = load().then(result => {
    verify();
    if (subreads && subreads === entry.subreads && isFresh(receipt)) {
      subreads.set(key, { result });
      // Stream files are much larger than detail or photo-list metadata.
      if (key === "streams") {
        const siblings = [...(receiptOwners.get(receipt)?.scope.entries.values() ?? [])].filter(other => {
          const stream = other.subreads?.get("streams");
          return other !== entry && !!stream && "result" in stream;
        });
        for (const older of siblings.slice(0, Math.max(0, siblings.length - MAX_CACHED_STREAMS + 1))) older.subreads?.delete("streams");
      }
    }
    return result;
  }).catch(error => {
    const current = subreads?.get(key);
    if (current && "pending" in current && current.pending === pending) subreads?.delete(key);
    verify();
    throw error;
  });
  subreads?.set(key, { pending });
  return pending;
}

/** Use the last server-verified receipt without extending its lifetime on a revisit. */
export async function readPublicActivityDetail(
  services: FirebaseServices, id: string, load: () => Promise<PublicActivityDetail>,
  options: { force?: boolean; seed?: PublicActivityReceipt; handoff?: PublicActivityReceipt; contextUid?: string | null } = {},
): Promise<PublicActivityReceipt> {
  const contextUid = options.contextUid === undefined ? services.auth.currentUser?.uid ?? null : options.contextUid;
  const { scope, entry } = getEntry(services, id, contextUid);
  if (options.force) invalidate(entry, false);
  else if (entry.receipt && isFresh(entry.receipt)
    && (entry.receipt === options.handoff || (entry.reusableReceipt && entry.watching))) return entry.receipt;
  if (entry.pending?.version === entry.version) return entry.pending.promise;
  if (!options.force && options.seed && entry.version === 0 && isFresh(options.seed)) {
    remember(scope, id, entry, options.seed, false);
    trim(scope);
    return options.seed;
  }
  const version = entry.version;
  const promise = (async () => {
    try {
      if (!signalsReady(entry) && entry.watching) await waitForBaselines(entry);
      if (!isCurrent(scope)) throw Error("account_changed");
      if ((!options.force && (entry.worldDenied || entry.firestoreDenied)) || (entry.revokedAt ?? 0) > version) throw Object.assign(new Error("activity_access_changed"), { code: "functions/permission-denied" });
      if (entry.version !== version) return readPublicActivityDetail(services, id, load, { contextUid });
      const reusable = signalsReady(entry);
      const detail = await load();
      if (!isCurrent(scope)) throw Error("account_changed");
      if ((!options.force && (entry.worldDenied || entry.firestoreDenied)) || (entry.revokedAt ?? 0) > version) throw Object.assign(new Error("activity_access_changed"), { code: "functions/permission-denied" });
      if (entry.version !== version) return readPublicActivityDetail(services, id, load, { contextUid });
      if (options.force) {
        entry.worldDenied = false;
        entry.firestoreDenied = false;
        entry.revokedAt = undefined;
      }
      const receipt = { detail, verifiedAt: Date.now() };
      remember(scope, id, entry, receipt, reusable && signalsReady(entry));
      return receipt;
    } finally {
      if (entry.pending?.version === version) entry.pending = undefined;
      if (!entry.receipt && !entry.pending && !entry.listeners.size && !entry.version) remove(scope, id, entry);
      trim(scope);
    }
  })();
  entry.pending = { version, promise };
  return promise;
}
