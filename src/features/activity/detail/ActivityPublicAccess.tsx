import { decodePublicMapPolylineParts } from "../../../services/publicActivityMaps";
import { withActivityPresentation } from "@shared/analysis/activityPresentation";
import PublicActivitySafety from "../../../embedded/surfaces/PublicActivitySafety";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { Activity, ActivitySummary } from "@shared/types";
import { ACTIVITY_METRICS_VERSION } from "@shared/types/activity-metrics";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { usePublicActivitySession, type PublicActivitySessionOptions } from "../../../hooks/usePublicActivitySession";
import type { PublicActivityModelInput } from "../../../hooks/useActivityAnalysisModel";
import type { ActivityMetricsDoc, UseActivityMetricsState } from "../../../hooks/useActivityMetrics";
import EmbeddedSurfaceState from "../../../embedded/surfaces/EmbeddedSurfaceState";
import { useSignInResolve } from "../../../hooks/useSignInResolve";
import { LocalizedLink } from "../../../components/LocalizedLink";
import { Text } from "../../../theme/components";
import { activityFeedSourceRevision } from "../../../services/activityFeedContent";
import ActivityDetailLoading from "./ActivityDetailLoading";
export type ActivityPublicAccessState = { session: ReturnType<typeof usePublicActivitySession>; model: PublicActivityModelInput; routeParts?: [number, number][][] };
function metricsState(raw: Record<string, unknown> | null | undefined): UseActivityMetricsState {
 if (!raw) return { status: "missing", metrics: null };
 const envelope = "schemaVersion" in raw || "status" in raw;
 if (envelope && (raw.status !== "final" || !raw.metrics || typeof raw.metrics !== "object")) return { status: raw.status === "pending" ? "loading" : "missing", metrics: null };
 const metrics = (envelope ? raw.metrics : raw) as ActivityMetricsDoc;
 return { status: raw.stale === true || (metrics.version ?? 0) < ACTIVITY_METRICS_VERSION ? "stale" : "ready", metrics };
}
export function ActivityPublicAccess(props: PublicActivitySessionOptions & { children: (access: ActivityPublicAccessState) => ReactNode }) {
 const { user } = useAuth(), services = useFirebaseServices();
 const identity = useMemo(() => ({ user, sdkUser: services.auth.currentUser, services, activityId: props.activityId }), [user, services.auth.currentUser, services, props.activityId]);
 const key = useRef({ identity, generation: 0 });
 if (key.current.identity !== identity) key.current = { identity, generation: key.current.generation + 1 };
 return <ActivityPublicAccessSession key={key.current.generation} {...props} />;
}
// Preserve the last authorized layout while hiding all stale content. Collapsing
// it during ACL revalidation clamps the browser's scroll position.
function RevalidationBoundary({ fresh, children, fallback }: { fresh: boolean; children: ReactNode; fallback: ReactNode }) {
 const content = useRef<HTMLDivElement>(null);
 const height = useRef(0);
 useLayoutEffect(() => {
   if (!fresh || !content.current) return;
   const element = content.current;
   const measure = () => { height.current = element.getBoundingClientRect().height; };
   measure();
   if (typeof ResizeObserver === "undefined") return;
   const observer = new ResizeObserver(measure);
   observer.observe(element);
   return () => observer.disconnect();
 }, [fresh]);
 return <div style={{ position: "relative" }}>
   <div ref={content} inert={!fresh} aria-hidden={!fresh || undefined}
     style={fresh ? undefined : { height: height.current || undefined, overflow: "hidden", opacity: 0, pointerEvents: "none", visibility: "hidden" }}>
     {children}
   </div>
   {!fresh && <div style={{ position: "absolute", inset: 0 }}>{fallback}</div>}
 </div>;
}
function ActivityPublicAccessSession({ children, ...options }: PublicActivitySessionOptions & { children: (access: ActivityPublicAccessState) => ReactNode }) {
 const session = usePublicActivitySession(options);
 const { t } = useTranslation("activity");
 // 접근 거부는 로그인하지 않은 사람에게만 해결 경로(로그인)가 있다 — 팔로워 공개 활동 등. 로그인한 사람에겐 글자 그대로.
 const signInResolve = useSignInResolve();
 const accessDeniedResolve = session.accessDenied && (!session.user || session.user.isAnonymous) ? signInResolve : undefined;
 const { detail, mapFresh, verifiedMap, client, receipt } = session;
 const routeParts = useMemo(() => {
   const map = mapFresh && verifiedMap?.client === client ? verifiedMap.value : null;
   return map?.encodedPolylineParts === undefined ? undefined : decodePublicMapPolylineParts(map.encodedPolylineParts) ?? undefined;
 }, [mapFresh, verifiedMap, client]);
 const model = useMemo<PublicActivityModelInput>(() => {
   if (!detail) return { activity: null, metrics: { status: "missing", metrics: null } };
   const a = detail.activity;
   const map = mapFresh && verifiedMap?.client === client ? verifiedMap.value : null;
   const activity = { ...a, summary: a.summary as unknown as ActivitySummary,
     thumbnailTrack: map?.encodedPolylineParts !== undefined ? "" : map?.encodedPolyline ?? "", mapImageUrl: map?.encodedPolylineParts !== undefined ? null : map?.imageUrl ?? null,
     photoCount: detail.content.totalPhotoCount ?? detail.content.photos?.length ?? 0,
   } as unknown as Activity;
   if (detail.content.status === "ready") activity.feedContentV1 = { version: 1, sourceRevision: activityFeedSourceRevision(activity), revision: a.activityRevision ?? "current-access",
     memo: detail.content.memo ?? null, memoTruncated: detail.content.memoTruncated === true, photos: detail.content.photos ?? [], totalPhotoCount: activity.photoCount ?? 0, totalPhotoCountExact: detail.content.totalPhotoCountExact };
   return { activity: withActivityPresentation(activity), metrics: metricsState(detail.metrics), accessRevision: JSON.stringify([a.id, a.activityRevision, detail.metrics?.revisionId, detail.metrics?.etag]), accessReceipt: receipt, onAccessRevoked: session.revokeAccess };
 }, [detail, mapFresh, verifiedMap, client, receipt, session.revokeAccess]);
 if (session.removed?.scope === session.safetyScope) return <div className="site-shell"><Text role="status" tabIndex={-1} ref={node => node?.focus()}>{t(`publicSafety.${session.removed.action}Done`)}</Text><LocalizedLink to="/">{t("publicSafety.home")}</LocalizedLink></div>;
 if (session.loading) return <ActivityDetailLoading />;
 if (session.failed || !detail) return <EmbeddedSurfaceState title={t("publicDetail.title")} message={session.accessDenied ? t("publicDetail.accessDenied") : undefined} resolve={accessDeniedResolve} onRetry={session.retry} />;
 return <RevalidationBoundary fresh={session.mapFresh} fallback={<EmbeddedSurfaceState title={t("publicDetail.title")} message={t(session.mapCheckNeeded ? "publicDetail.accessCheckNeeded" : "publicDetail.mapLoading")} onRetry={session.retry} />}>{children({ session, model, routeParts })}{session.user && !session.user.isAnonymous && session.user.uid !== detail.activity.userId && <section className="site-shell" aria-label={t("publicSafety.actions")}><PublicActivitySafety activityId={detail.activity.id} authorId={detail.activity.userId} client={session.client} onRemoved={session.remove} onAccessRevoked={session.revokeAccess} /></section>}</RevalidationBoundary>;
}
