import { useCallback, useContext, useEffect, useMemo } from "react";
import type { User } from "firebase/auth";
import { QueryClientContext, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { useRetainedPageVisible } from "../contexts/RetainedPageContext";
import { getMyClubHome, updateMyClubHome, type MyClubSeenScope } from "../services/myClubHome";
import { logClientError } from "../services/errorLogger";

const FRESH_MS = 60_000;
const queryKey = (uid: string) => ["myClubHome", uid] as const;

function myClubHomeOptions(services: FirebaseServices, viewer: User | null, uid: string) {
  return queryOptions({
    queryKey: queryKey(uid),
    queryFn: () => {
      if (viewer?.uid !== uid) throw new Error("account_changed");
      return getMyClubHome(services, viewer);
    },
    staleTime: FRESH_MS,
    retry: false,
    refetchOnReconnect: false,
  });
}

async function invalidateMyClubHome(client: QueryClient, uid: string) {
  const queryKeyFilter = { queryKey: queryKey(uid) };
  // Discard any read that started before the server confirmed the write.
  await client.cancelQueries(queryKeyFilter);
  await client.invalidateQueries({ ...queryKeyFilter, refetchType: "none" });
}

async function refreshMyClubHome(client: QueryClient, services: FirebaseServices, viewer: User) {
  const options = myClubHomeOptions(services, viewer, viewer.uid);
  if (!client.getQueryState(options.queryKey)) return;
  await invalidateMyClubHome(client, viewer.uid);
  // A retained home can be hidden while the user reads club news or meetings.
  // Refresh its existing cache so the count is ready on the way back.
  await client.fetchQuery(options).catch(() => undefined);
}

export function useInvalidateMyClubHome() {
  const client = useContext(QueryClientContext);
  return useCallback((uid: string) => client && invalidateMyClubHome(client, uid), [client]);
}

export function useMyClubHome(uid: string) {
  const services = useFirebaseServices();
  const visible = useRetainedPageVisible();
  const client = useQueryClient();
  const viewer = services.auth.currentUser;
  const enabled = visible && viewer?.uid === uid && !viewer.isAnonymous;
  const options = useMemo(() => myClubHomeOptions(services, viewer, uid), [services, uid, viewer]);
  const query = useQuery({ ...options, enabled });

  useEffect(() => {
    if (!enabled) return;
    // React Query handles tab visibility changes. Focus also covers returning
    // from another window while this tab remained visible.
    const onFocus = () => { void client.fetchQuery(options).catch(() => undefined); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [client, enabled, options]);

  const selection = useMutation({
    mutationFn: (groupId: string) => {
      if (!enabled) throw new Error("account_changed");
      return updateMyClubHome(services, viewer, { action: "select", groupId });
    },
    onSuccess: () => {
      if (viewer?.uid === uid) return refreshMyClubHome(client, services, viewer);
    },
  });

  return { query, selection };
}

const seenBySession = new WeakMap<User, Map<string, number>>();

export function useMyClubSeen(uid: string | undefined, groupId: string | undefined, scope: MyClubSeenScope) {
  const services = useFirebaseServices();
  const visible = useRetainedPageVisible();
  const client = useContext(QueryClientContext);
  const viewer = services.auth.currentUser;

  useEffect(() => {
    if (!visible || !groupId || !viewer || viewer.uid !== uid || viewer.isAnonymous) return;
    const seen = seenBySession.get(viewer) ?? new Map<string, number>();
    seenBySession.set(viewer, seen);
    const key = `${scope}:${groupId}`;
    if (Date.now() - (seen.get(key) ?? -Infinity) < FRESH_MS) return;
    seen.set(key, Infinity);
    void updateMyClubHome(services, viewer, { action: "seen", groupId, scope })
      .then(() => {
        seen.set(key, Date.now());
        if (client) return refreshMyClubHome(client, services, viewer);
      })
      .catch((error: unknown) => {
        seen.set(key, Date.now());
        logClientError("myClubHome.seen", error, { scope }, services, viewer);
      });
  }, [client, groupId, scope, services, uid, viewer, visible]);
}
