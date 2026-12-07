import { useCallback, useContext, useEffect, useMemo } from "react";
import type { User } from "firebase/auth";
import { QueryClientContext, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { useRetainedPageVisible } from "../contexts/RetainedPageContext";
import { getMyClubHome, updateMyClubHome, type MyClubSeenScope } from "../services/myClubHome";
import { logClientError } from "../services/errorLogger";
import { createClubMeetingsApi, type ClubMeetingListItem } from "../services/clubMeetings";
import { clubEventWindow, compareClubEvents } from "../features/group/clubEventWindow";
import { meetingEventStatus, meetingStartMs } from "../features/group/UnifiedClubEventList";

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

export type MyClubMeetingRow = { eventId: string; title: string; startTime: number; live: boolean; indoor: boolean };

/**
 * 클럽 모임 목록(서버: 시작 시각 내림차순 최근 20개)에서 다가오는 모임만 — 구간 판정과 순서(진행 중 먼저·가까운 순)는
 * 클럽 일정 화면·서버와 같은 `clubEventWindow`·`compareClubEvents` 를 쓴다.
 */
export function upcomingClubMeetings(items: ClubMeetingListItem[], now: number): MyClubMeetingRow[] {
  return items
    .map(item => ({ item, id: item.eventId, status: meetingEventStatus(item), at: meetingStartMs(item) }))
    .filter(row => clubEventWindow(row.status, row.at, now) === "upcoming")
    .sort((a, b) => compareClubEvents("upcoming", a, b))
    .map(({ item, status, at }) => ({ eventId: item.eventId, title: item.meeting.title, startTime: at, live: status === "LIVE", indoor: item.meeting.venue === "indoor" }));
}

/**
 * 홈 내 클럽 카드의 모임 목록. 요약이 다음 모임을 알려 준 클럽만 읽는다(groupId=null 이면 호출하지 않음) —
 * 예정 모임이 없는 클럽까지 홈을 열 때마다 목록을 읽지 않기 위해서다.
 */
export function useMyClubUpcomingMeetings(uid: string, groupId: string | null) {
  const services = useFirebaseServices();
  const visible = useRetainedPageVisible();
  const viewer = services.auth.currentUser;
  const api = useMemo(() => createClubMeetingsApi(services), [services]);
  return useQuery({
    queryKey: ["myClubMeetings", uid, groupId] as const,
    queryFn: async () => {
      if (viewer?.uid !== uid || !groupId) throw new Error("account_changed");
      try {
        return upcomingClubMeetings((await api.listClubMeetings(groupId)).meetings, Date.now());
      } catch (error) {
        logClientError("HomeMyClub.meetings", error, { groupId }, services, viewer);
        throw error;
      }
    },
    enabled: visible && !!groupId && viewer?.uid === uid && !viewer.isAnonymous,
    staleTime: FRESH_MS,
    retry: false,
    refetchOnReconnect: false,
  });
}
