import { onAuthStateChanged } from "firebase/auth";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { ActivityFeedComment } from "@shared/types/activity-feed-content";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { subscribePublicActivityDetailChanges } from "../../services/publicActivityDetailCache";
import { createWebNotificationClient } from "../../services/webNotifications";
import { Button, Section, Stack, Text } from "../../theme/components";

const REVALIDATE_AFTER_MS = 5 * 60_000;
/** Exact authorized destination, independent of the first page of activity comments. */
export function NotificationCommentTarget({ activityId: explicitActivityId, commentId: explicitCommentId, embedded = false }: { activityId?: string; commentId?: string | null; embedded?: boolean } = {}) {
  const route = useParams<{ activityId: string }>(); const [params] = useSearchParams();
  const activityId = explicitActivityId ?? route.activityId;
  const commentId = explicitActivityId !== undefined ? explicitCommentId ?? null : params.get("comment");
  const validTarget = typeof activityId === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(activityId)
    && typeof commentId === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(commentId);
  const { user, signIn, loading: authLoading } = useAuth(); const services = useFirebaseServices();
  const { t } = useTranslation("common"); const uid = user && !user.isAnonymous ? user.uid : null;
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const client = useMemo(() => createWebNotificationClient(services), [services, user, viewer, signedInAt, sessionEpoch]);
  const key = JSON.stringify([activityId, commentId, uid]);
  const [state, setState] = useState<{ client: typeof client; key: string; comment?: ActivityFeedComment | null; failed?: boolean; denied?: boolean } | null>(null);
  const [visible, setVisible] = useState(document.visibilityState === "visible");
  const [attempt, setAttempt] = useState(0); const heading = useRef<HTMLDivElement>(null);
  const readScope = useMemo(() => ({ client, key, attempt }), [client, key, attempt]);
  const verified = useRef<{ scope: typeof readScope; at: number } | null>(null);
  const deniedScope = useRef<typeof readScope | null>(null);
  const [expired, setExpired] = useState<typeof readScope | null>(null);
  const refresh = useCallback(() => { verified.current = null; setState(null); setAttempt(value => value + 1); }, []);
  useEffect(() => {
    if (!validTarget || !activityId || !commentId || !uid || authLoading || !visible || (verified.current?.scope === readScope || deniedScope.current === readScope)) return;
    let active = true; setState(null);
    void client.comment(activityId, commentId).then(result => { if (active && deniedScope.current !== readScope && document.visibilityState === "visible" && services.auth.currentUser === viewer && viewer?.metadata?.lastSignInTime === signedInAt) { verified.current = { scope: readScope, at: Date.now() }; setState({ client, key, comment: result.comment }); } })
      .catch(error => { if (active && deniedScope.current !== readScope && services.auth.currentUser === viewer && viewer?.metadata?.lastSignInTime === signedInAt) setState({ client, key, failed: true, denied: ["functions/permission-denied", "functions/not-found"].includes(error?.code) }); });
    return () => { active = false; };
  }, [activityId, commentId, uid, authLoading, client, key, readScope, visible, validTarget, services, viewer, signedInAt]);
  // 다른 기기에서 바뀐 활동 공개 범위·접근 관계는 활동/뷰어 신호로만 알 수 있다. 숨김 중에 와도 본문을 비우고 복귀 때 다시 확인한다.
  useEffect(() => {
    if (!validTarget || !activityId || !uid) return;
    try { return subscribePublicActivityDetailChanges(services, activityId, change => {
      if (change !== "revoked") { refresh(); return; }
      deniedScope.current = readScope;
      verified.current = null;
      setState({ client, key, failed: true, denied: true });
    }); } catch { /* 계정 전환 중: 인증 변경 처리가 비운다 */ }
  }, [validTarget, activityId, uid, services, viewer, refresh, readScope, client, key]);
  useEffect(() => onAuthStateChanged(services.auth, () => {
    if (services.auth.currentUser !== viewer || viewer?.metadata?.lastSignInTime !== signedInAt) { setState(null); setSessionEpoch(value => value + 1); }
  }), [services, viewer, signedInAt]);
  useEffect(() => {
    if (commentId === null) return;
    const focus = () => {
      const previous = verified.current;
      if (document.visibilityState === "visible" && previous?.scope === readScope && Date.now() - previous.at >= REVALIDATE_AFTER_MS) setExpired(readScope);
    };
    const visibility = () => {
      setVisible(document.visibilityState === "visible");
      focus();
    };
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ activityId?: string }>).detail;
      if (!detail?.activityId || detail.activityId === activityId) refresh();
    };
    visibility();
    window.addEventListener("focus", focus); document.addEventListener("visibilitychange", visibility);
    window.addEventListener("orider:activity-safety-changed", changed); window.addEventListener("orider:activity-content-changed", changed);
    return () => { window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("orider:activity-safety-changed", changed); window.removeEventListener("orider:activity-content-changed", changed); };
  }, [activityId, commentId, readScope, refresh]);
  const current = state?.key === key && state.client === client ? state : null;
  const focusedTarget = useRef<string | null>(null);
  useEffect(() => { focusedTarget.current = null; }, [key]);
  useEffect(() => {
    if (current && focusedTarget.current !== key) {
      focusedTarget.current = key;
      heading.current?.focus();
    }
  }, [current, key]);
  if (commentId === null || !visible) return null;
  return <div ref={heading} tabIndex={-1}><Section title={t("notif.commentDestination")}><Stack gap="var(--space-3)">
    {!validTarget ? <Text role="status">{t("notif.targetUnavailable")}</Text> : !uid && !authLoading ? <><Text>{t("notif.loginDestination")}</Text>{!embedded && <Button onClick={() => void signIn()}>{t("notif.signIn")}</Button>}</>
      : expired === readScope ? <Button size="sm" variant="outline" onClick={refresh}>{t("error.reload")}</Button>
      : !current ? <Text role="status">{t("notif.loading")}</Text>
      : current.failed && !current.denied ? <><Text role="alert">{t("notif.failed")}</Text><Stack direction="row" wrap><Button size="sm" onClick={() => setAttempt(value => value + 1)}>{t("notif.retry")}</Button></Stack></>
      : current.comment ? <><Text weight={600}>{current.comment.nickname}</Text><Text as="p">{current.comment.text}</Text></>
      : <Text role="status">{t("notif.targetUnavailable")}</Text>}
  </Stack></Section></div>;
}
