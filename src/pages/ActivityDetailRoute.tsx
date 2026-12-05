import { lazyWithRetry as lazy } from "../utils/lazyWithRetry";
import { startJourneyMeasurement, type JourneyOutcome } from "../services/journeyMeasurement";
import { NotificationCommentTarget } from "../components/notifications/NotificationCommentTarget";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { collection, documentId, getDocs, limit, query, where } from "firebase/firestore";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { getRuntimeConfig } from "../services/runtimeConfig";
import { logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { createPublicActivityClient, isPublicActivityAccessError } from "../services/publicActivityDetail";
import { forgetPublicActivityDetail, readPublicActivityDetail, type PublicActivityReceipt } from "../services/publicActivityDetailCache";
import { revokeCachedNativeActivityPhoto } from "../services/nativeActivityPhotoCache";
import EmbeddedSurfaceState from "../embedded/surfaces/EmbeddedSurfaceState";
import ActivityDetailLoading from "../features/activity/detail/ActivityDetailLoading";

const loadActivityPage = () => import("./ActivityPage");
const OwnerActivityPage = lazy(loadActivityPage);
const ignore = () => {};

/** Resolve access using a public projection before mounting any owner data hooks. */
export default function ActivityDetailRoute() {
  return <><NotificationCommentTarget />{!getRuntimeConfig().publicActivityDetailEnabled ? <OwnerActivityPage /> : <PublicActivityDetailRoute />}</>;
}

function PublicActivityDetailRoute() {
  const { activityId } = useParams<{ activityId: string }>();
  const { user, loading: authLoading } = useAuth();
  const services = useFirebaseServices();
  const { t } = useTranslation("activity");
  const uid = user?.uid ?? null;
  const key = JSON.stringify([activityId, uid]);
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const client = useMemo(() => createPublicActivityClient(services), [services, user, viewer, signedInAt]);
  const [attempt, setAttempt] = useState(0);
  const previousAttempt = useRef(attempt);
  const [state, setState] = useState<{ owner: typeof user; client: typeof client; key: string; receipt?: PublicActivityReceipt; failed?: boolean; ownerFallback?: boolean; accessDenied?: boolean; finish: (outcome: JourneyOutcome) => void } | null>(null);
  useEffect(() => {
    if (!activityId || authLoading) return;
    // Start access resolution and the heavy map/chart module together. The
    // route shell must not download the full detail page before calling the API.
    void loadActivityPage().catch(error => logClientError("ActivityDetailRoute.preload", error, { stage: "detail_chunk" }, services));
    let active = true;
    const finish = startJourneyMeasurement("activity_detail_ready", "web_public_activity", "detail");
    const hidden = () => { if (document.visibilityState === "hidden") finish("cancelled"); };
    document.addEventListener("visibilitychange", hidden); hidden();
    setState(null);
    const force = attempt !== previousAttempt.current;
    previousAttempt.current = attempt;
    void readPublicActivityDetail(services, activityId, () => client.load(activityId), { force, contextUid: uid })
      .then(receipt => { if (active) setState({ owner: user, client, key, receipt, finish }); })
      .catch(async error => {
        // During a separate backend rollout, preserve existing owner analysis only after
        // a server-filtered ownership read. Never fetch an unfiltered activity as fallback.
        const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
        const accessDenied = isPublicActivityAccessError(error);
        if (active && (accessDenied || code === "functions/unauthenticated")) {
          forgetPublicActivityDetail(services, activityId, true);
          revokeCachedNativeActivityPhoto(services, activityId);
        }
        if (uid && !user?.isAnonymous && !accessDenied && code !== "functions/unauthenticated") {
          try {
            const owned = await getDocs(query(collection(services.firestore, "activities"),
              where(documentId(), "==", activityId), where("userId", "==", uid), limit(1)));
            if (!active) return;
            if (services.auth.currentUser === user && !owned.metadata?.fromCache && !owned.metadata?.hasPendingWrites && owned.docs.some(doc => doc.id === activityId && doc.data().userId === uid)) {
              setState({ owner: user, client, key, ownerFallback: true, finish }); return;
            }
          } catch { /* Fail closed for missing, denied, or unavailable owner reads. */ }
        }
        if (active) { setState({ owner: user, client, key, failed: true, accessDenied: isPublicActivityAccessError(error), finish }); finish(isPublicActivityAccessError(error) ? "access_denied" : "error"); }
      });
    return () => { active = false; finish("cancelled"); document.removeEventListener("visibilitychange", hidden); };
  }, [activityId, authLoading, client, key, attempt, uid, user, services]);
  const current = !authLoading && state?.key === key && state.owner === user && state.client === client ? state : null;
  if (current?.ownerFallback) return <Suspense fallback={<ActivityDetailLoading />}><OwnerActivityPage key={key} detailMeasurement={current.finish} detailRetry={() => setAttempt(value => value + 1)} /></Suspense>;
  if (activityId && !current?.failed && !current?.receipt) return <ActivityDetailLoading />;
  if (!activityId || !current?.receipt) return <EmbeddedSurfaceState title={t("publicDetail.title")} loading={!!activityId && !current?.failed} message={current?.accessDenied ? t("publicDetail.accessDenied") : undefined} onRetry={() => setAttempt(value => value + 1)} />;
  const { detail, verifiedAt } = current.receipt;
  if (uid && !user?.isAnonymous && detail.activity.userId === uid) return <Suspense fallback={<ActivityDetailLoading activity={detail.activity} verifiedAt={verifiedAt} />}><OwnerActivityPage key={key} initialOwnerActivity={detail.activity} initialOwnerActivityVerifiedAt={verifiedAt} ownerReceipt={current.receipt} detailMeasurement={current.finish} detailRetry={() => setAttempt(value => value + 1)} /></Suspense>;
  return <Suspense fallback={<ActivityDetailLoading />}><OwnerActivityPage key={key} publicAccess={{ activityId, retryKey: 0, initialDetailReceipt: current.receipt, detailMeasurement: current.finish, onDetailRetry: () => setAttempt(value => value + 1), onReady: ignore, onError: ignore }} /></Suspense>;
}
