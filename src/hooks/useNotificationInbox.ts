import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Notification } from "@shared/types";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { doc, onSnapshot, type DocumentSnapshot } from "firebase/firestore";
import { createWebNotificationClient } from "../services/webNotifications";
import { getRuntimeConfig } from "../services/runtimeConfig";
import { accountWorldEndpoint, accountWorldExpiresAt, accountWorldSubscription } from "../features/ride-world/accountWorldSignal";
import { logClientError } from "../services/errorLogger";
import { followWorldSignal } from "../features/ride-world/followWorldSignal";
import {
  NOTIFICATION_DELETE_BATCH, NOTIFICATION_DELETE_DELAY_MS, NOTIFICATION_EMPTY_PAGE_FOLLOWS,
  appendNotifications, chunkIds, restoreNotifications,
} from "./notificationInboxDeletion";
type InboxClient = ReturnType<typeof createWebNotificationClient>;
/**
 * 삭제 큐. 수명은 로그인 계정(uid + 그 세션의 client)에만 묶는다 — 조회 세대(generation)는
 * 새로고침·더 보기·탭 숨김마다 바뀌므로 쓰지 않는다. 계정이 바뀌면 큐와 집합을 버리고
 * 이전 계정의 늦은 응답은 무시한다.
 */
interface DeletionQueue {
  uid: string; client: InboxClient; disposed: boolean;
  buffer: string[]; timer: ReturnType<typeof setTimeout> | null;
  /** 보냈거나 보낼 예정인 ID — 그 사이 끝난 조회 결과가 행을 되살리지 않게 거른다. */
  pending: Set<string>;
  /** 서버가 숨김을 확정한 ID — 삭제 전에 시작한 조회 결과에서도 거른다. */
  confirmed: Set<string>;
  /** 실패 시 원래 자리에 되넣을 원본 행. */
  removed: Map<string, Notification>;
  flush: () => void;
}
/**
 * 알림함은 주기 조회 없이 `notification_signals/{uid}`(내용 없는 revision 문서, 본인만 get) 를
 * 구독하고, revision 이 바뀔 때만 getWebNotifications 로 ACL 적용된 목록을 다시 받는다.
 * 앱(Android·iOS)과 같은 계약이다. 탭을 숨기면 목록을 지우고 돌아올 때 한 번 다시 읽는다.
 */
export function useNotificationInbox() {
  const { user } = useAuth(); const services = useFirebaseServices();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const worldEndpoint = accountWorldEndpoint("notification", services.firestore.app?.options?.projectId ?? getRuntimeConfig().firebaseProjectId);
  const redisSignal = Boolean(worldEndpoint);
  const hostedWorld = worldEndpoint?.startsWith("wss:");
  const client = useMemo(() => createWebNotificationClient(services), [services, user]);
  const [state, setState] = useState<{ client: typeof client; uid: string; items: Notification[]; cursor: string | null } | null>(null);
  const [loading, setLoading] = useState(false); const [failed, setFailed] = useState(false);
  const generation = useRef(0); const activeClient = useRef(client); activeClient.current = client;
  const pageDepth = useRef(1);
  const pendingRefresh = useRef<{ client: typeof client; generation: number; promise: Promise<void> } | null>(null);
  const deletion = useRef<DeletionQueue | null>(null);
  const markingAll = useRef<InboxClient | null>(null);
  const [bulkOwner, setBulkOwner] = useState<InboxClient | null>(null);
  const [bulkError, setBulkError] = useState<InboxClient | null>(null);
  const [deleteError, setDeleteError] = useState<InboxClient | null>(null);
  // 삭제 대기·확정 행은 어떤 조회 결과에서도 보이지 않게 한다.
  const withoutDeleted = useCallback((owner: InboxClient, items: Notification[]) => {
    const queue = deletion.current;
    if (!queue || queue.client !== owner) return items;
    return items.filter(item => !queue.pending.has(item.id) && !queue.confirmed.has(item.id));
  }, []);
  const reload = useCallback((preservePages = false): Promise<void> => {
    const pending = pendingRefresh.current;
    if (pending?.client === client && pending.generation === generation.current) return pending.promise;
    const request = ++generation.current;
    if (!uid) { setState(null); setFailed(false); setLoading(false); return Promise.resolve(); }
    setLoading(true); setFailed(false);
    const currentRequest = () => request === generation.current && activeClient.current === client;
    const requestedDepth = preservePages ? pageDepth.current : 1;
    const promise = (async () => {
      try {
        const page = await client.list();
        const items = [...page.items];
        let cursor = page.nextCursor;
        let loaded = 1;
        // Signal sources use separate revisions. Revalidate opened pages on handoff
        // so a healthy fallback preserves pagination without keeping stale rows.
        for (; loaded < requestedDepth && cursor && currentRequest(); loaded++) {
          const next = await client.list(cursor);
          items.push(...next.items);
          cursor = next.nextCursor;
        }
        // 서버는 숨긴 행을 건너뛰느라 빈 페이지 + 커서를 줄 수 있다. 빈 목록이면 몇 번 이어 읽는다.
        for (let follow = 0; follow < NOTIFICATION_EMPTY_PAGE_FOLLOWS && cursor && currentRequest() && !withoutDeleted(client, items).length; follow++, loaded++) {
          const next = await client.list(cursor);
          items.push(...next.items);
          cursor = next.nextCursor;
        }
        if (currentRequest()) {
          pageDepth.current = loaded;
          // 삭제 대기 행이 최신 조회에서 사라졌으면(접근 철회 등) 실패 복원 대상에서 뺀다.
          const queue = deletion.current;
          if (queue?.client === client) {
            const latest = new Map(items.map(item => [item.id, item]));
            for (const id of queue.pending) if (!latest.has(id)) queue.removed.delete(id);
            // 남아 있으면 실패 복원은 이전 스냅샷이 아니라 최신 행(서버가 가린 unavailable 상태 포함)으로 한다.
            for (const [id, item] of latest) if (queue.removed.has(id)) queue.removed.set(id, item);
          }
          setState({ client, uid, items: withoutDeleted(client, items), cursor });
        }
      } catch (error) {
        logClientError("useNotificationInbox.list", error, undefined, services, user);
        if (currentRequest()) { pageDepth.current = 1; setState(null); setFailed(true); }
      } finally {
        if (currentRequest()) setLoading(false);
        if (pendingRefresh.current?.generation === request && pendingRefresh.current.client === client) pendingRefresh.current = null;
      }
    })();
    pendingRefresh.current = { client, generation: request, promise };
    return promise;
  }, [client, services, uid, user, withoutDeleted]);
  const refresh = useCallback(() => reload(), [reload]);
  useEffect(() => {
    if (!uid) return;
    const queue: DeletionQueue = {
      uid, client, disposed: false, buffer: [], timer: null,
      pending: new Set(), confirmed: new Set(), removed: new Map(), flush: () => {},
    };
    const live = () => !queue.disposed && deletion.current === queue;
    const restore = (ids: string[]) => {
      if (!live()) return;
      const rows: Notification[] = [];
      for (const id of ids) {
        queue.pending.delete(id);
        const row = queue.removed.get(id);
        queue.removed.delete(id);
        if (row) rows.push(row);
      }
      // 2페이지 이후에서 지운 행도 원래 순서(createdAt desc, id desc) 자리로 돌아간다.
      setState(value => value?.client === client && value.uid === uid ? { ...value, items: restoreNotifications(value.items, rows) } : value);
      setDeleteError(client);
    };
    queue.flush = () => {
      if (queue.timer) { clearTimeout(queue.timer); queue.timer = null; }
      const ids = queue.buffer.splice(0);
      if (!ids.length) return;
      // 보내기 직전 로그인 계정이 큐의 계정과 다르면 보내지 않고 버린다.
      if (queue.disposed || services.auth.currentUser?.uid !== queue.uid) {
        for (const id of ids) { queue.pending.delete(id); queue.removed.delete(id); }
        return;
      }
      for (const batch of chunkIds(ids)) {
        client.delete(batch).then(result => {
          if (!live()) return;
          const done = new Set(Array.isArray(result?.ids) ? result.ids : []);
          for (const id of batch) {
            if (!done.has(id)) continue;
            queue.confirmed.add(id); queue.pending.delete(id); queue.removed.delete(id);
          }
          const failed = batch.filter(id => !done.has(id));
          if (failed.length) restore(failed);
        }, error => {
          logClientError("useNotificationInbox.delete", error, undefined, services, user);
          restore(batch);
        });
      }
    };
    // 화면을 떠나거나 탭이 숨겨지면 모으던 배치를 기다리지 않고 바로 보낸다(취소하지 않는다).
    const flushWhenHidden = () => { if (document.visibilityState !== "visible") queue.flush(); };
    const flushNow = () => queue.flush();
    document.addEventListener("visibilitychange", flushWhenHidden);
    window.addEventListener("pagehide", flushNow);
    deletion.current = queue;
    return () => {
      document.removeEventListener("visibilitychange", flushWhenHidden);
      window.removeEventListener("pagehide", flushNow);
      queue.flush();
      queue.disposed = true;
      if (deletion.current === queue) deletion.current = null;
    };
  }, [client, services, uid, user]);
  useEffect(() => {
    pageDepth.current = 1;
    setState(null);
    let disposed = false, again = false, preserveNext = false;
    // 신호를 받으면 한 번 읽는다. 이미 읽는 중이면 그 응답이 새 알림보다 앞설 수 있으므로
    // 끝난 뒤 한 번 더 읽는다(합치기만 하면 진행 중 요청에 묻혀 새 알림을 놓친다).
    const pull = (preservePages = false) => {
      if (disposed || document.visibilityState !== "visible") return;
      const pending = pendingRefresh.current;
      if (pending?.client === client && pending.generation === generation.current) {
        // 진행 중인 조회가 pull 이 아니라 탭 복귀·직접 refresh() 로 시작됐어도, 그 응답은 새 알림보다
        // 앞설 수 있으므로 끝난 뒤 한 번 더 읽는다(이 신호를 버리지 않는다).
        preserveNext ||= preservePages;
        if (!again) { again = true; void pending.promise.finally(drain); }
        return;
      }
      void reload(preservePages).finally(drain);
    };
    const drain = () => {
      if (!again || disposed) return;
      const preserve = preserveNext;
      again = false; preserveNext = false; pull(preserve);
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") { generation.current += 1; again = false; preserveNext = false; pageDepth.current = 1; setState(null); setLoading(false); }
      else void refresh();
    };
    document.addEventListener("visibilitychange", visibility);
    let unsubscribe = () => {};
    if (!uid) void refresh();
    else {
      // 첫 조회도 첫 신호 스냅샷에서 시작한다 — 먼저 읽고 나중에 기준 revision 을 잡으면
      // 그 사이에 생긴 알림을 놓친다. 구독이 실패하면 한 번 직접 읽는다.
      let canonicalRevision: unknown = undefined;
      let worldRevision: string | null | undefined;
      let awaitingFallback = false;
      let worldResumed = false;
      let revoked = false;
      let stopSource: (() => void) | undefined;
      const stopCanonical = () => { stopSource?.(); stopSource = undefined; };
      const revoke = () => {
        revoked = true;
        stopWorld?.();
        stopCanonical();
        generation.current += 1; again = false; preserveNext = false; pageDepth.current = 1;
        setState(null); setLoading(false); setFailed(true);
      };
      const canonicalChanged = (revision: unknown) => {
        const preservePages = awaitingFallback;
        awaitingFallback = false;
        if (preservePages && worldResumed) stopCanonical();
        if (!preservePages && revision === canonicalRevision) return;
        canonicalRevision = revision;
        pull(preservePages);
      };
      const fallback = (error: unknown) => {
        logClientError("useNotificationInbox.signal", error, undefined, services, user);
        const code = (error as { code?: string })?.code;
        if (disposed || revoked) return;
        if (redisSignal && (code === "permission-denied" || code === "unauthenticated")) revoke();
        else {
          stopCanonical();
          canonicalChanged(null);
          if (redisSignal) setTimeout(() => { if (!disposed && !revoked) startSource(); }, 1000);
        }
      };
      const startSource = () => {
        if (disposed || revoked || stopSource) return;
        try {
          const source = doc(services.firestore, "notification_signals", uid);
          const changed = (snap: DocumentSnapshot) => {
            if (disposed || revoked || (redisSignal && snap.metadata?.fromCache)) return;
            canonicalChanged(snap.exists() ? snap.data()?.revision ?? null : null);
          };
          const stop = redisSignal
            ? onSnapshot(source, { includeMetadataChanges: true }, changed, fallback)
            : onSnapshot(source, changed, fallback);
          if (revoked) stop();
          else stopSource = stop;
        } catch (error) { fallback(error); }
      };
      const stopWorld = worldEndpoint && user ? followWorldSignal(
        worldEndpoint,
        () => accountWorldSubscription(worldEndpoint, "notification", user, services.getAppCheckToken),
        data => {
          const frame = data as { v?: number; type?: string; revision?: string | null } | null;
          if (frame?.v !== 1 || frame.type !== "notification_signal" ||
              (frame.revision !== null && (typeof frame.revision !== "string" || !/^\d{10}:\d{9}$/.test(frame.revision)))) return false;
          if (hostedWorld && frame.revision === null) return true;
          worldResumed = true;
          const handoff = stopSource !== undefined;
          if (!awaitingFallback) stopCanonical();
          if (frame.revision !== worldRevision || (hostedWorld && handoff)) {
            worldRevision = frame.revision;
            pull(handoff);
          }
          return true;
        },
        code => {
          worldResumed = false;
          if (code === 4003 || code === 4004) revoke();
          else {
            awaitingFallback = true;
            startSource();
          }
        },
        (source, error, context) => logClientError(source, error, context, services, user),
        hostedWorld ? accountWorldExpiresAt : undefined,
      ) : undefined;
      startSource();
      unsubscribe = () => { stopWorld?.(); stopCanonical(); };
    }
    return () => { disposed = true; generation.current += 1; unsubscribe(); document.removeEventListener("visibilitychange", visibility); };
  }, [refresh, reload, services, uid, client, redisSignal, user, worldEndpoint, hostedWorld]);
  const current = state?.uid === uid && state.client === client ? state : null;
  const more = async () => {
    if (!current?.cursor || loading || !uid) return;
    const request = ++generation.current; setLoading(true); setFailed(false);
    const base = current.items;
    try {
      const fresh: Notification[] = [];
      let cursor: string | null = current.cursor;
      // 숨긴 행만 있는 빈 페이지면 최대 3번 더 이어 읽는다. 그래도 비면 커서를 남겨 다시 더 보기를 띄운다.
      for (let follow = 0; cursor && request === generation.current; follow++) {
        const page: { items: Notification[]; nextCursor: string | null } = await client.list(cursor);
        // 계정·앱이 바뀐 뒤 늦게 온 이전 세션 응답은 새 알림함(깊이 포함)에 반영하지 않는다.
        if (request !== generation.current || activeClient.current !== client) break;
        pageDepth.current += 1;
        const queue = deletion.current;
        if (queue?.client === client) for (const item of page.items) if (queue.removed.has(item.id)) queue.removed.set(item.id, item);
        fresh.push(...page.items);
        cursor = page.nextCursor;
        if (withoutDeleted(client, fresh).length || follow >= NOTIFICATION_EMPTY_PAGE_FOLLOWS) break;
      }
      if (request === generation.current && activeClient.current === client) {
        const nextCursor = cursor;
        // 기다리는 동안 지우거나 실패로 되돌린 행을 덮어쓰지 않도록 최신 목록에 붙인다.
        setState(value => ({ client, uid, cursor: nextCursor,
          items: appendNotifications(withoutDeleted(client, value?.client === client && value.uid === uid ? value.items : base), withoutDeleted(client, fresh)) }));
      }
    } catch (error) {
      logClientError("useNotificationInbox.more", error, undefined, services, user);
      if (request === generation.current && activeClient.current === client) {
        pageDepth.current = 1; setState(null); setFailed(true);
      }
    }
    finally { if (request === generation.current) setLoading(false); }
  };
  const markRead = async (ids: string[]) => {
    if (!uid || services.auth.currentUser?.uid !== uid) return;
    try {
      // Mark all visible pages in bounded server batches; never rewrite notification payloads.
      for (let start = 0; start < ids.length; start += 20) {
        const result = await client.markRead(ids.slice(start, start + 20));
        if (activeClient.current !== client) return;
        setState(value => value?.uid === uid && value.client === client ? { ...value, items: value.items.map(item => result.ids.includes(item.id) ? { ...item, read: true } : item) } : value);
      }
    } catch (error) {
      logClientError("useNotificationInbox.markRead", error, undefined, services, user);
      if (activeClient.current === client) {
        const code = (error as { code?: string })?.code;
        if (code === "functions/permission-denied" || code === "functions/unauthenticated") {
          generation.current += 1;
          pageDepth.current = 1;
          setState(null);
          setLoading(false);
        }
        setFailed(true);
      }
    }
  };
  const markAllRead = async () => {
    if (!uid || services.auth.currentUser?.uid !== uid || markingAll.current === client) return;
    markingAll.current = client;
    setBulkOwner(client);
    setBulkError(null);
    try {
      await client.markAllRead();
    } catch (error) {
      logClientError("useNotificationInbox.markAllRead", error, undefined, services, user);
      if (activeClient.current === client) setBulkError(client);
    } finally {
      if (activeClient.current === client && document.visibilityState === "visible") {
        generation.current += 1;
        await reload();
      }
      if (markingAll.current === client) {
        markingAll.current = null;
        setBulkOwner(null);
      }
    }
  };
  /** 개별 삭제: 즉시 목록에서 빼고, 300ms 동안 모은 뒤 20개 단위로 보낸다. 확인·되돌리기 없음. */
  const remove = (id: string) => {
    const queue = deletion.current;
    if (!uid || !queue || queue.client !== client || queue.uid !== uid || services.auth.currentUser?.uid !== uid) return;
    if (queue.pending.has(id) || queue.confirmed.has(id)) return;
    const row = current?.items.find(item => item.id === id);
    if (!row) return;
    queue.removed.set(id, row);
    queue.pending.add(id);
    queue.buffer.push(id);
    setDeleteError(null);
    setState(value => value?.client === client && value.uid === uid ? { ...value, items: value.items.filter(item => item.id !== id) } : value);
    if (queue.buffer.length >= NOTIFICATION_DELETE_BATCH) queue.flush();
    else if (!queue.timer) queue.timer = setTimeout(queue.flush, NOTIFICATION_DELETE_DELAY_MS);
  };
  return {
    items: current?.items ?? [], loading, failed, refresh, more, hasMore: !!current?.cursor, markRead, markAllRead,
    markingAll: bulkOwner === client, bulkFailed: bulkError === client,
    remove, deleteFailed: deleteError !== null && deleteError === client,
  };
}
