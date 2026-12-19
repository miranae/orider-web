import { useEffect, useLayoutEffect, useMemo, useReducer, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { Activity, ActivityStreams } from "@shared/types";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { debugLog, logClientError } from "../../services/errorLogger";
import { getActivityStreamsWithAuth } from "../../services/personalDataApi";
import { revokeCachedNativeActivityPhoto } from "../../services/nativeActivityPhotoCache";
import { forgetPublicActivityDetail } from "../../services/publicActivityDetailCache";
import { getPublicUserProfiles } from "../../services/publicProfiles";
import { isPermissionDeniedError } from "../../utils/firebaseErrors";

type StreamRead = { key: string; state: "pending" | "ready" | "failed"; data?: ActivityStreams };
type ProfileRead = { nickname?: string };

function streamKey(activity: Activity): string {
  return JSON.stringify([activity.userId, activity.source, activity.stravaActivityId,
    activity.contentRevision, activity.contentSelectedRevision]);
}

async function readRiderStream(activity: Activity, services: FirebaseServices, isCurrent: () => boolean) {
  const { auth, firestore, functions, ensureAppCheckReady } = services;
  const ownerId = auth.currentUser?.uid;
  const readAuthorized = () => isCurrent() ? getActivityStreamsWithAuth(auth, activity.id, { functions, ensureAppCheckReady }) : undefined;
  if (activity.source === "strava" && activity.stravaActivityId) {
    await ensureAppCheckReady();
    if (!isCurrent()) return undefined;
    const read = httpsCallable<{ stravaActivityId: number }, ActivityStreams>(functions, "stravaGetActivityStreams");
    return (await read({ stravaActivityId: activity.stravaActivityId })).data;
  }
  // The raw Firestore document is owner-only. A fellow rider needs the server's public-read ACL from the start.
  if (activity.source === "strava" || !ownerId || activity.userId !== ownerId) return readAuthorized();
  let snapshot;
  try {
    snapshot = await getDoc(doc(firestore, "activity_streams", activity.id));
  } catch (error) {
    if (!isPermissionDeniedError(error)) throw error;
    debugLog("groupRide.streams.direct_read_denied_api_fallback", { activityId: activity.id });
    return readAuthorized();
  }
  if (!snapshot.exists()) throw new Error("STREAMS_MISSING");
  const data = snapshot.data();
  if (data.storage === "gcs" && typeof data.gcsPath === "string") return readAuthorized();
  if (typeof data.json === "string") return JSON.parse(data.json) as ActivityStreams;
  if (["latlng", "altitude", "velocity_smooth", "heartrate", "watts", "cadence"].some(key => Array.isArray(data[key]))) return data as ActivityStreams;
  throw new Error("STREAMS_MISSING");
}

/** Read only the missing resources of the currently authorized ride, including pending reads. */
export function useGroupRideReadResources(
  activities: readonly Activity[],
  context: object | null,
  services: FirebaseServices,
  onActivityDenied: (id: string) => void,
) {
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const approved = services.isSessionApproved?.(viewer) !== false;
  const [revision, redraw] = useReducer((value: number) => value + 1, 0);
  const [retry, setRetry] = useState(0);
  const scope = useMemo(() => ({
    mounted: false,
    isAuthorized: () => !!context && approved && services.auth.currentUser === viewer
      && viewer?.metadata?.lastSignInTime === signedInAt && services.isSessionApproved?.(viewer) !== false,
    streams: new Map<string, StreamRead>(),
    profiles: new Map<string, ProfileRead>(),
  }), [context, services, viewer, signedInAt, approved]);

  useLayoutEffect(() => {
    scope.mounted = true;
    return () => { scope.mounted = false; };
  }, [scope]);

  useEffect(() => {
    if (!scope.isAuthorized()) return;
    const desired = new Set(activities.map(activity => activity.userId));
    for (const id of scope.profiles.keys()) if (!desired.has(id)) scope.profiles.delete(id);
    const missing = [...new Set(activities.filter(activity => !activity.nickname?.trim()).map(activity => activity.userId))]
      .filter(id => id.trim() && !scope.profiles.has(id));
    if (!missing.length) return;
    const reads = new Map(missing.map(id => [id, {} as ProfileRead]));
    reads.forEach((read, id) => scope.profiles.set(id, read));
    const isCurrent = () => scope.mounted && scope.isAuthorized();
    void getPublicUserProfiles(missing, services.firestore).then(profiles => {
      if (!isCurrent()) return;
      reads.forEach((read, id) => {
        if (scope.profiles.get(id) === read) read.nickname = profiles.get(id)?.nickname;
      });
      redraw();
    }).catch(error => {
      if (!isCurrent()) return;
      reads.forEach((read, id) => { if (scope.profiles.get(id) === read) scope.profiles.delete(id); });
      logClientError("GroupRidePage.publicProfiles", error, { count: missing.length });
    });
  }, [activities, scope, services]);

  useEffect(() => {
    if (!scope.isAuthorized()) return;
    const sources = activities.filter(activity => activity.source === "orider" || activity.source === "strava");
    const desired = new Map(sources.map(activity => [activity.id, streamKey(activity)]));
    for (const [id, read] of scope.streams) if (desired.get(id) !== read.key) scope.streams.delete(id);
    let started = false;
    for (const activity of sources) {
      if (scope.streams.has(activity.id)) continue;
      const read: StreamRead = { key: desired.get(activity.id)!, state: "pending" };
      scope.streams.set(activity.id, read);
      const isCurrent = () => scope.mounted && scope.isAuthorized() && scope.streams.get(activity.id) === read;
      started = true;
      void readRiderStream(activity, services, isCurrent).then(data => {
        if (!isCurrent()) return;
        read.state = "ready";
        read.data = data;
        redraw();
      }).catch(error => {
        if (!isCurrent()) return;
        if (activity.userId !== viewer?.uid && isPermissionDeniedError(error)) {
          // 서버가 거부한 활동은 상세·사진 캐시의 이전 승인 응답으로 다시 열리지 않게 함께 무효화한다.
          forgetPublicActivityDetail(services, activity.id, true);
          revokeCachedNativeActivityPhoto(services, activity.id);
          onActivityDenied(activity.id);
          return;
        }
        logClientError("GroupRidePage.loadStream", error, { activityId: activity.id });
        read.state = "failed";
        redraw();
      });
    }
    if (started) redraw();
  }, [activities, onActivityDenied, retry, scope, services, viewer]);

  const { streams, riderNames, pendingStreams, streamErrors } = useMemo(() => {
    const streams: Record<string, ActivityStreams> = Object.create(null);
    const riderNames = new Map<string, string>();
    const pendingStreams = new Set<string>();
    const streamErrors = new Set<string>();
    if (scope.isAuthorized()) for (const activity of activities) {
      const nickname = scope.profiles.get(activity.userId)?.nickname;
      if (nickname) riderNames.set(activity.userId, nickname);
      const read = scope.streams.get(activity.id);
      if (!read || read.key !== streamKey(activity)) continue;
      if (read.data) streams[activity.id] = read.data;
      if (read.state === "pending") pendingStreams.add(activity.id);
      if (read.state === "failed") streamErrors.add(activity.id);
    }
    return { streams, riderNames, pendingStreams, streamErrors };
  }, [activities, revision, scope]);
  const retryStreams = () => {
    for (const id of streamErrors) scope.streams.delete(id);
    setRetry(value => value + 1);
  };
  return { streams, riderNames, pendingStreams, streamErrors, retryStreams };
}
