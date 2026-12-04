import { decodePublicMapPolylineParts } from "./publicActivityMaps";
import { markRawPartStreams, markStreamCadenceUnit } from "./activityStreamSource";
import { validatedRunEffortFacts } from "./personalDataApi";
import { announceActivityContentChange } from "./activityContentChanged";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import type { ActivityFeedComment, ActivityFeedContent } from "@shared/types/activity-feed-content";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { isFunctionsGatewayRuntime, getRuntimeConfig, isEmulatorRuntime } from "./runtimeConfig";
import { readSegmentMapReferences } from "../features/activity/detail/segmentMedals";
import { loadSegmentMapPlacements } from "../features/activity/detail/segmentMapPlacements";
import { callApprovedActivityRead } from "../embedded/callApprovedActivityRead";
import { isRoutePosition } from "../utils/routeGeometry";

/** Activity ACL-authorized detail; never fall back to direct private document reads. */
export interface PublicActivityDetail {
  activity: {
    id: string; userId: string; nickname: string; profileImage: string | null;
    description: string; type: string; startTime: number; endTime?: number; createdAt?: number; visibility?: "everyone" | "friends" | "followers" | "private"; source?: "orider" | "strava" | "health_connect" | "healthkit" | "unknown"; isVirtualPower?: boolean; activityRevision?: string; kudosCount: number; commentCount: number;
    groupId?: string | null; groupRideId?: string | null; segmentEffortCount?: number;
    summary: Record<string, unknown>;
    effectiveFacts: { status: string; powerSource?: "measured" | "estimated" | "unknown" | null; metrics: Record<string, number | null> | null };
  };
  metrics?: Record<string, unknown> | null;
  viewerHasKudos: boolean;
  nativeMemoRevision?: string | null;
  nativeCoverPhotoId?: string | null;
  nativeCoverRevision?: string;
  mapPreview?: { imageUrl: string | null; squareImageUrl?: string | null; encodedPolyline: string | null; encodedPolylineParts?: string[] };
  uploadedPhotosTruncated?: boolean;
  content: Pick<ActivityFeedContent, "status" | "activityId" | "comments"> & Partial<ActivityFeedContent>;
}

export interface PublicCommentsPage {
  comments: Array<ActivityFeedComment & { parentId?: string | null }>;
  nextCursor: string | null;
  scannedCount: number;
}

const emulatorClients = new WeakSet<object>();
export function createPublicActivityClient(services: FirebaseServices, options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  const timeoutMs = Math.min(10000, Math.max(1, options.timeoutMs ?? 10000));
  const owner = services.auth.currentUser;
  const uid = owner?.uid ?? null;
  const assertAccount = () => {
    if (services.auth.currentUser !== owner || services.isSessionApproved?.(owner) === false) throw new Error("account_changed");
  };
  async function call<T>(name: string, payload: object): Promise<T> {
    const controller = new AbortController();
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const execute = async () => {
    if (options.signal?.aborted) throw new Error("activity_request_aborted");
    assertAccount();
    if (!["getActivityPublicDetail", "getActivityPublicComments", "getActivityPublicPhotos", "getActivityPublicStreams"].includes(name) && (!uid || services.auth.currentUser?.isAnonymous)) throw new Error("sign_in_required");
    if (name === "getActivityPublicStreams" && services.scope === "embedded") {
      const result = await callApprovedActivityRead<T>(services, owner, name, "asia-northeast3", payload, () => {
        controller.signal.throwIfAborted();
        assertAccount();
      }, controller.signal);
      assertAccount();
      return result;
    }
    await services.ensureAppCheckReady();
    if (expired) throw new Error("activity_request_timeout");
    assertAccount();
    const functions = isFunctionsGatewayRuntime(getRuntimeConfig()) ? services.functions : getFunctions(services.functions.app, "asia-northeast3");
    if (isEmulatorRuntime() && !emulatorClients.has(functions)) {
      connectFunctionsEmulator(functions, "localhost", Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001));
      emulatorClients.add(functions);
    }
    const result = await httpsCallable<object, T>(functions, name, { timeout: timeoutMs })(payload);
    assertAccount();
    if (["editActivityComment", "deleteActivityComment", "setActivityCommentHidden"].includes(name) && "activityId" in payload && typeof payload.activityId === "string") {
      announceActivityContentChange(payload.activityId, name === "setActivityCommentHidden" ? undefined : { commentsOnly: true });
    }
    if (expired) throw new Error("activity_request_timeout");
    return result.data;
    };
    try { return await Promise.race([execute(), new Promise<never>((_, reject) => { timer = setTimeout(() => { expired = true; reject(new Error("activity_request_timeout")); controller.abort(new DOMException("activity_request_timeout", "TimeoutError")); }, timeoutMs);
      onAbort = () => { expired = true; reject(new Error("activity_request_aborted")); controller.abort(); };
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.signal?.aborted) onAbort();
    })]); }
    finally { clearTimeout(timer); if (onAbort) options.signal?.removeEventListener("abort", onAbort); }
  }
  function createMapMarkerRead(activityId: string) {
    const signedInAt = owner?.metadata?.lastSignInTime;
    const assertMarkerAccount = () => {
      assertAccount();
      if (owner?.metadata?.lastSignInTime !== signedInAt) throw new Error("account_changed");
    };
    const read = async () => {
      const result = await call<{ activityId: string; state: string; mapMedals?: unknown; photoLocations?: unknown }>(
        "getActivityPublicStreams", { activityId, mapMedalsOnly: true },
      );
      if (result.activityId !== activityId || !["available", "unavailable", "pending"].includes(result.state)
        || !Array.isArray(result.mapMedals)) throw new Error("map-thumbnail/medals-unavailable");
      return result;
    };
    type Raw = Awaited<ReturnType<typeof read>>;
    let response: Promise<Raw> | undefined;
    const readOnce = () => {
      assertMarkerAccount();
      return response ??= read().catch(error => { response = undefined; throw error; });
    };
    const project = async (result: Raw) => {
      assertMarkerAccount();
      if (result.state === "pending") throw new Error("map-thumbnail/medals-unavailable");
      const photoPositions = Array.isArray(result.photoLocations)
        ? result.photoLocations.map((photo: { location?: unknown } | null) => photo?.location).filter(isRoutePosition)
        : [];
      const medals = await loadSegmentMapPlacements(readSegmentMapReferences(result.mapMedals), services, assertMarkerAccount);
      return { medals, photoPositions };
    };
    let projected: { source: Raw; task: ReturnType<typeof project> } | undefined;
    const projectOnce = (result: Raw) => {
      assertMarkerAccount();
      if (!projected || projected.source !== result) {
        const task = project(result).catch(error => { if (projected?.task === task) projected = undefined; throw error; });
        projected = { source: result, task };
      }
      return projected.task;
    };
    let publication: ReturnType<typeof project> | undefined;
    let previewWasPending = false;
    return {
      async mapMedals() {
        // A new live preview may try again after a pending result. Do not compete with publication's retry.
        if (previewWasPending && !publication) { response = undefined; previewWasPending = false; }
        const result = await readOnce();
        previewWasPending = result.state === "pending";
        return (await projectOnce(result)).medals;
      },
      async mapMarkers() {
        assertMarkerAccount();
        return publication ??= (async () => {
          let result = await readOnce();
          if (result.state === "pending") {
            // Publication waits once for pending markers while the live preview can fall back immediately.
            await new Promise(resolve => setTimeout(resolve, 750));
            response = undefined;
            result = await readOnce();
          }
          return projectOnce(result);
        })().catch(error => { publication = undefined; throw error; });
      },
    };
  }

  return {
    async load(activityId: string) {
      const data = await call<PublicActivityDetail>("getActivityPublicDetail", { activityId });
      if (data.activity?.id !== activityId || data.content?.activityId !== activityId || typeof data.viewerHasKudos !== "boolean") throw new Error("invalid_public_activity");
      if (data.mapPreview?.encodedPolylineParts !== undefined) {
        if (data.mapPreview.encodedPolyline !== null || !decodePublicMapPolylineParts(data.mapPreview.encodedPolylineParts)) throw new Error("invalid_public_activity");
        data.mapPreview = { ...data.mapPreview, imageUrl: null };
      }
      return data;
    },
    async streams(activityId: string) {
      const result = await call<{ state: string; activityId: string; streamInputRevision: string | null; sourceLayer: string | null; cadenceUnit?: unknown; reason: string | null; streams: import("@shared/types").ActivityStreams | null; runningBestEffortsFacts?: import("@shared/types/running-best-efforts-facts").RunningBestEffortsFacts }>("getActivityPublicStreams", { activityId, includeRunEffortFacts: true });
      if (result.activityId !== activityId || !["available", "pending", "unavailable", "changed_input"].includes(result.state)) throw new Error("invalid_activity_streams");
      if (result.state !== "available") return result;
      if (!result.streamInputRevision || !/^[a-f0-9]{64}$/.test(result.streamInputRevision) || !["raw_parts", "api_streams"].includes(result.sourceLayer ?? "") || !result.streams || Array.isArray(result.streams)) throw new Error("invalid_activity_streams");
      const streams = result.sourceLayer === "raw_parts" ? markRawPartStreams(result.streams, result.streamInputRevision) : result.streams;
      return { ...result, streams: markStreamCadenceUnit({
        ...streams, runningBestEffortsFacts: validatedRunEffortFacts(result.runningBestEffortsFacts, result.streamInputRevision) ?? undefined,
      }, result.cadenceUnit) };
    },
    createMapMarkerRead,
    mapMarkers: (activityId: string) => createMapMarkerRead(activityId).mapMarkers(),
    mapMedals: (activityId: string) => createMapMarkerRead(activityId).mapMedals(),
    setNativeMemo: (activityId: string, memo: string, expectedMemoRevision: string) => call<{ status: "updated" | "unchanged"; memoRevision: string }>("setActivityNativeMemo", { activityId, memo, expectedMemoRevision }),
    photos: (activityId: string) => call<{ photos: NonNullable<PublicActivityDetail["content"]["photos"]>; truncated: boolean }>("getActivityPublicPhotos", { activityId }),
    comments: (activityId: string, cursor: string | null = null) => call<PublicCommentsPage>("getActivityPublicComments", { activityId, ...(cursor ? { cursor } : {}) }),
    editComment: (activityId: string, commentId: string, text: string) => call<{ commentId: string; text: string }>("editActivityComment", { activityId, commentId, text }),
    deleteComment: (activityId: string, commentId: string) => call<{ deleted: boolean }>("deleteActivityComment", { activityId, commentId }),
    reportComment: (activityId: string, commentId: string, note: string) => call<{ reportId: string }>("reportActivitySocialContent", { activityId, commentId, reason: "other", note }),
    reportActivity: (activityId: string, note: string) => call<{ reportId: string }>("reportActivitySocialContent", { activityId, reason: "other", note }),
    async hideActivity(activityId: string) {
      const result = await call<{ activityId: string; hidden: boolean }>("setActivityHidden", { activityId, hidden: true });
      if (result.activityId !== activityId || result.hidden !== true) throw new Error("invalid_hide_response");
      window.dispatchEvent(new CustomEvent("orider:activity-safety-changed", { detail: { uid, activityId, hidden: true } }));
    },
    async blockAuthor(targetUid: string) {
      if (targetUid === uid) throw new Error("cannot_block_self");
      const result = await call<{ targetUid: string; blocked: boolean }>("setActivitySocialBlock", { targetUid, blocked: true });
      if (result.targetUid !== targetUid || result.blocked !== true) throw new Error("invalid_block_response");
      window.dispatchEvent(new CustomEvent("orider:activity-safety-changed", { detail: { uid, targetUid, blocked: true } }));
      window.dispatchEvent(new CustomEvent("orider:activity-subscriptions-changed", { detail: { uid } }));
    },
    setKudos: (activityId: string, enabled: boolean) => call<{ enabled: boolean }>("setActivityKudos", { activityId, enabled }),
    postComment: (activityId: string, text: string, clientRequestId: string) => call<{ commentId: string }>("postActivityComment", { activityId, text, parentId: null, clientRequestId }),
  };
}

export function isPublicActivityAccessError(error: unknown): boolean {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  return ["functions/permission-denied", "functions/not-found", "functions/failed-precondition"].includes(code);
}
