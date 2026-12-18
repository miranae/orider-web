import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readOwnSubscriptionPage, readOwnBlockedPage, setActivitySubscription, unblockActivitySubscriptionTarget,
  isSubscriptionsNotDeployed, type ActivitySubscriptionRelation, type SubscriptionKind } from "../../services/activitySubscriptions";
import { isPublicProfileAppCheckError } from "../../services/publicProfiles";
import { logClientError } from "../../services/errorLogger";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { LocalizedLink as Link } from "../LocalizedLink";
import Avatar from "../Avatar";
import { Button, Card, Stack, Text } from "../../theme/components";
import { Resolvable } from "../redesign/states/Resolvable";

export type RelationshipView = SubscriptionKind | "blocked";
export default function RelationshipManagementList({ uid, view }: { uid: string; view: RelationshipView }) {
  const { t } = useTranslation("common");
  // 앱 임베드(내 프로필 「친구」 탭, #2076)에서는 일반 웹 싱글턴이 없다 — 주입된 서비스로 읽고 쓴다.
  const services = useFirebaseServices();
  const [page, setPage] = useState<{ items: ActivitySubscriptionRelation[]; cursor: string | null; hasMore: boolean }>({ items: [], cursor: null, hasMore: false });
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<"notDeployed" | "unavailable" | "profileTemporary" | "profileUnavailable" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [actionFailed, setActionFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setFailure(null);
    const request = view === "blocked" ? readOwnBlockedPage(uid, cursor, services) : readOwnSubscriptionPage(uid, view, cursor, { services });
    void request.then(next => {
      if (active) setPage(previous => ({ ...next, items: cursor ? [...previous.items, ...next.items] : next.items }));
    }).catch(error => {
      if (!active) return;
      if (isPublicProfileAppCheckError(error)) {
        setFailure(error.retryable ? "profileTemporary" : "profileUnavailable");
        return;
      }
      if (!isSubscriptionsNotDeployed(error)) logClientError("friends.relationshipList", error, {}, services);
      setFailure(isSubscriptionsNotDeployed(error) ? "notDeployed" : "unavailable");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [uid, view, cursor, attempt, services]);
  const failureMessage = {
    notDeployed: "activitySubscriptions.managementNotReady",
    unavailable: "activitySubscriptions.unavailable",
    profileTemporary: "profileVerification.temporary",
    profileUnavailable: "profileVerification.unavailable",
  } as const;
  const remove = async (targetUid: string) => {
    if (pending.has(targetUid)) return;
    setPending(previous => new Set(previous).add(targetUid)); setActionFailed(false);
    try {
      if (view === "blocked") await unblockActivitySubscriptionTarget(uid, targetUid, services);
      else await setActivitySubscription(uid, targetUid, false, services);
      if (mounted.current) setPage(previous => ({ ...previous, items: previous.items.filter(item => item.userId !== targetUid) }));
    } catch (error) {
      if (mounted.current) { logClientError("friends.relationshipChange", error, {}, services); setActionFailed(true); }
    } finally {
      if (mounted.current) setPending(previous => { const next = new Set(previous); next.delete(targetUid); return next; });
    }
  };
  return <Card className="friends-relationship-list">
    <Text as="h2" variant="subtitle">{t(`activitySubscriptions.${view}`)}</Text>
    {view === "blocked" && <Text as="p" variant="bodySmall" tone="secondary">{t("activitySubscriptions.blockedDescription")}</Text>}
    {page.items.map(item => <div key={item.userId} className="friends-relationship-row">
      <Link to={`/athlete/${item.userId}`} className="profile-social-person">
        <span aria-hidden="true"><Avatar name={item.nickname} imageUrl={item.profileImage} size="md" /></span>
        <Text as="span" variant="body">{item.nickname ?? t("label.rider")}</Text>
      </Link>
      {view !== "subscribers" && <Button variant="secondary" size="sm" disabled={pending.has(item.userId)} onClick={() => { void remove(item.userId); }}>
        {t(pending.has(item.userId) ? "activitySubscriptions.updating" : view === "blocked" ? "activitySubscriptions.unblock" : "activitySubscriptions.unsubscribe")}
      </Button>}
    </div>)}
    {loading && <Text as="p" variant="bodySmall" role="status">{t("label.loadingHint")}</Text>}
    {failure ? <div className="profile-social-error"><Text as="p" variant="bodySmall">{t(failureMessage[failure])}</Text>
      {failure !== "notDeployed" && <Stack direction="row" wrap><Button size="sm" variant="secondary" onClick={() => setAttempt(value => value + 1)}>{t("profileSocial.retry")}</Button></Stack>}</div>
      // 내가 구독한 사람이 없다는 문구를 누르면 사람 찾기로.
      : !loading && !page.items.length && <Text as="p" variant="bodySmall" tone="secondary"><Resolvable resolve={view === "subscriptions" ? { to: "/explore/athletes" } : undefined}>{t("profileSocial.empty")}</Resolvable></Text>}
    {actionFailed && <Text as="p" variant="bodySmall" role="alert">{t("activitySubscriptions.actionFailed")}</Text>}
    {!failure && page.hasMore && <Button size="sm" variant="secondary" disabled={loading} onClick={() => setCursor(page.cursor)}>{t("profileSocial.more")}</Button>}
  </Card>;
}
