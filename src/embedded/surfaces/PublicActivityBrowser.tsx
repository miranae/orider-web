import { NotificationCommentTarget } from "../../components/notifications/NotificationCommentTarget";
import ActivitySubscriptionButton from "../../components/profile/ActivitySubscriptionButton";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { loadActivityDiscovery, type DiscoveryActivity } from "../../services/activityDiscovery";
import { getPublicAthleteRead, PUBLIC_ATHLETE_ACCESS_MS, removePublicAthleteRead, savePublicAthleteRead } from "../../services/publicAthleteReadCache";
import { ArrowLeft } from "lucide-react";
import { Button, IconButton, Section, Stack, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import Avatar from "../../components/Avatar";
import PublicActivitySurface from "./PublicActivitySurface";
import { Resolvable } from "../../components/redesign/states/Resolvable";
import { logClientError } from "../../services/errorLogger";

type Props = React.ComponentProps<typeof PublicActivitySurface> & { commentId?: string | null };

type Destination = { kind: "activity"; id: string } | { kind: "profile"; id: string };

/** Public-only navigation within the authorized account; never mounts owner profile tools. */
export default function PublicActivityBrowser(props: Props) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const { t } = useTranslation("activity");
  const [history, setHistory] = useState<Destination[]>([]);
  const visitedChild = useRef(false);
  const [unsupported, setUnsupported] = useState(false);
  const [generation, setGeneration] = useState(0);
  const identity = useRef({ services, viewer, activityId: props.activityId });
  const current = identity.current.services === services && identity.current.viewer === viewer && identity.current.activityId === props.activityId;
  useEffect(() => {
    if (identity.current.services !== services || identity.current.viewer !== viewer || identity.current.activityId !== props.activityId) {
      identity.current = { services, viewer, activityId: props.activityId };
      setHistory([]); setUnsupported(false);
      visitedChild.current = false;
    }
    return onAuthStateChanged(services.auth, () => {
      if (services.auth.currentUser !== viewer) { setHistory([]); setUnsupported(false); setGeneration(n => n + 1); }
    });
  }, [services, viewer, props.activityId]);
  const destination = current ? history[history.length - 1] : undefined;
  const navigate = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;
    event.preventDefault(); event.stopPropagation();
    const url = new URL(anchor.href, window.location.href);
    const match = url.origin === window.location.origin && !url.search && !url.hash
      ? /^\/(?:ko|en)\/(athlete|activity)\/([A-Za-z0-9_-]{1,200})$/.exec(url.pathname) : null;
    if (!match || !match[2]) { setUnsupported(true); return; }
    setUnsupported(false);
    visitedChild.current = true;
    const id = match[2];
    setHistory(items => [...items, { kind: match[1] === "athlete" ? "profile" : "activity", id }]);
  };
  return <div data-embedded-public-browser onClickCapture={navigate}>
    <Stack gap="var(--dim-section-gap)">
      {!!destination && <IconButton variant="secondary" icon={<ArrowLeft size={ICON_SIZE.md} />} aria-label={t("embeddedProfile.back")} title={t("embeddedProfile.back")}
        onClick={() => { setHistory(items => items.slice(0, -1)); setUnsupported(false); }} />}
      {unsupported && <Text role="status">{t("embeddedProfile.unsupported")}</Text>}
      {!destination && props.commentId !== undefined && props.commentId !== null && <NotificationCommentTarget activityId={props.activityId} commentId={props.commentId} embedded />}
      {destination?.kind === "profile" ? <PublicProfile key={`${destination.id}:${generation}`} userId={destination.id}
        onActivity={id => setHistory(items => [...items, { kind: "activity", id }])} />
        : <PublicActivitySurface {...props} key={`${destination?.id ?? props.activityId}:${generation}`}
          onReady={visitedChild.current ? () => {} : props.onReady} onError={visitedChild.current ? () => {} : props.onError}
          initialDetail={destination || visitedChild.current ? undefined : props.initialDetail} activityId={destination?.id ?? props.activityId} />}
    </Stack>
  </div>;
}

function PublicProfile({ userId, onActivity }: { userId: string; onActivity: (id: string) => void }) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const isCurrentViewer = () => services.auth.currentUser === viewer
    && viewer?.metadata?.lastSignInTime === signedInAt;
  const { t } = useTranslation("activity");
  const epoch = useRef(0);
  const initialNeeded = useRef(true);
  const pending = useRef(false);
  const verifiedUntil = useRef(0);
  const [rows, setRows] = useState<DiscoveryActivity[]>([]);
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [foreground, setForeground] = useState(() => !document.hidden);
  const scope = useRef({ services, viewer, signedInAt, userId });
  const cacheKey = JSON.stringify([userId, "embedded-recent"]);
  const valid = scope.current.services === services && scope.current.viewer === viewer && scope.current.signedInAt === signedInAt && scope.current.userId === userId;
  const load = async (next?: string) => {
    if (document.hidden || pending.current) return;
    const requestedAt = Date.now();
    const request = ++epoch.current;
    pending.current = true;
    setBusy(true); setFailed(false); setStale(false);
    try {
      const page = await loadActivityDiscovery(services, { scope: "athlete", targetUid: userId, limit: 20, ...(next ? { cursor: next } : {}) });
      if (request !== epoch.current || !isCurrentViewer() || document.hidden) return;
      initialNeeded.current = false;
      if (!next) verifiedUntil.current = requestedAt + PUBLIC_ATHLETE_ACCESS_MS;
      if (Number.isFinite(page.expiresAt)) verifiedUntil.current = Math.min(verifiedUntil.current, page.expiresAt);
      const currentRows = next ? [...new Map([...rows, ...page.items].map(row => [row.id, row])).values()] : page.items;
      savePublicAthleteRead(services, cacheKey, { rows: currentRows, cursor: page.nextCursor }, verifiedUntil.current);
      setRows(currentRows);
      setCursor(page.nextCursor);
    } catch (error) {
      // 늦은 응답이어도 실패 기록은 남기고 화면 반영만 막는다.
      logClientError("PublicActivityBrowser.profile", error, { targetUid: userId }, services);
      if (request !== epoch.current || !isCurrentViewer()) return;
      initialNeeded.current = false;
      verifiedUntil.current = 0;
      removePublicAthleteRead(services, cacheKey);
      setRows([]); setCursor(null); setFailed(true);
    } finally { if (request === epoch.current) { pending.current = false; setBusy(false); } }
  };
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => {
    const clear = () => {
      epoch.current++; pending.current = false; initialNeeded.current = true; verifiedUntil.current = 0;
      setRows([]); setCursor(null); setFailed(false); setStale(false);
    };
    if (scope.current.services !== services || scope.current.viewer !== viewer || scope.current.signedInAt !== signedInAt || scope.current.userId !== userId) {
      scope.current = { services, viewer, signedInAt, userId };
      clear();
    }
    const visibility = () => {
      if (!isCurrentViewer()) { clear(); return; }
      setForeground(!document.hidden);
      if (document.hidden) return;
      if (!pending.current && initialNeeded.current) {
        const retained = getPublicAthleteRead<{ rows: DiscoveryActivity[]; cursor: string | null }>(services, cacheKey);
        if (!retained) { void loadRef.current(); return; }
        initialNeeded.current = false;
        verifiedUntil.current = retained.until;
        setRows(retained.value.rows); setCursor(retained.value.cursor);
      }
      if (verifiedUntil.current && Date.now() >= verifiedUntil.current) {
        // 진행 중인 더 보기가 있어도 만료된 첫 페이지는 버리고, 그 응답이 만료된 행과 병합되지 않게 끊는다.
        epoch.current++; pending.current = false;
        setBusy(false); setRows([]); setCursor(null); setStale(true);
      } else if (!pending.current) setBusy(false);
    };
    // 공용 캐시를 무효화하는 활동 변경 이벤트는 이 화면이 보관한 행도 무효화하고 서버에서 다시 확인한다.
    const changed = (event: Event) => {
      const target = (event as CustomEvent<{ activityId?: string }>).detail?.activityId;
      if (target && !rowsRef.current.some(row => row.id === target)) return;
      removePublicAthleteRead(services, cacheKey);
      clear();
      visibility();
    };
    const revoked = (event: Event) => {
      const target = (event as CustomEvent<{ services: typeof services; activityId: string }>).detail;
      if (target?.services !== services || !rowsRef.current.some(row => row.id === target.activityId)) return;
      epoch.current++;
      pending.current = false;
      setBusy(false);
      setRows(current => current.filter(row => row.id !== target.activityId));
    };
    visibility();
    const off = onAuthStateChanged(services.auth, () => { if (!isCurrentViewer()) clear(); });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("orider:activity-content-changed", changed);
    window.addEventListener("orider:activity-safety-changed", changed);
    window.addEventListener("orider:activity-access-revoked", revoked);
    return () => {
      epoch.current++; pending.current = false; off(); document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("orider:activity-content-changed", changed);
      window.removeEventListener("orider:activity-safety-changed", changed);
      window.removeEventListener("orider:activity-access-revoked", revoked);
    };
  }, [services, viewer, signedInAt, userId, cacheKey]);
  const visible = valid && foreground && !stale ? rows : [];
  const author = visible[0];
  return <Section title={t("embeddedProfile.title")}><Stack gap="var(--dim-section-gap)">
    {author && <><Avatar name={author.nickname?.trim() || t("embeddedProfile.rider")} imageUrl={author.profileImage} /><Text weight={600}>{author.nickname?.trim() || t("embeddedProfile.rider")}</Text></>}
    <Text>{t("embeddedProfile.scope")}</Text>
    <ActivitySubscriptionButton targetUid={userId} services={services} />
    {busy && <Text role="status">{t("embeddedProfile.loading")}</Text>}
    {/* 실패 문구를 누르면 처음부터 다시 읽는다(읽는 동안 문구가 내려가 거듭 누를 수 없다). */}
    {failed && <Text role="alert"><Resolvable resolve={{ onClick: () => { void loadRef.current(); } }}>{t("embeddedProfile.unavailable")}</Resolvable></Text>}
    {stale && <Button size="sm" variant="outline" onClick={() => void loadRef.current()}>{t("common:error.reload")}</Button>}
    {!busy && !failed && !stale && foreground && !visible.length && <Text>{t("embeddedProfile.empty")}</Text>}
    {visible.map(row => <Button key={row.id} variant="secondary" onClick={() => onActivity(row.id)}>{row.description || t("publicDetail.title")}</Button>)}
    {cursor && foreground && !stale && <Stack direction="row" wrap><Button size="sm" disabled={busy} onClick={() => void loadRef.current(cursor)}>{t("embeddedProfile.more")}</Button></Stack>}
  </Stack></Section>;
}
