import { useCallback, useEffect, useRef, useState } from "react";
import type { ClubMeetingListItem } from "../../services/clubMeetings";

/** 커서를 발급한 조회. 두 조회의 커서는 서로 섞지 않는다. */
export type ClubMeetingSource = "upcoming" | "legacy";
export interface ClubMeetingPage {
  meetings: ClubMeetingListItem[];
  nextCursor: string | null;
  source: ClubMeetingSource;
}
type ReadPage = (from: { cursor?: string; source: ClubMeetingSource }, isCurrent: () => boolean) => Promise<ClubMeetingPage>;
type ListClubMeetings = (groupId: string, cursor?: string, upcoming?: boolean) =>
  Promise<{ meetings: ClubMeetingListItem[]; nextCursor: string | null }>;

/**
 * 예정 모임 조회. 서버가 새 조회를 켜지 않았거나 동기화 전이면(`failed-precondition`) 기존 조회의 첫 페이지로
 * 한 번만 대신한다 — 새 조회의 커서는 기존 조회가 읽지 못하므로 넘기지 않는다.
 */
export async function readUpcomingClubMeetings(
  list: ListClubMeetings, groupId: string, { cursor, source }: { cursor?: string; source: ClubMeetingSource }, isCurrent: () => boolean,
): Promise<ClubMeetingPage> {
  if (source === "legacy") return { ...await list(groupId, cursor), source };
  try {
    return { ...await list(groupId, cursor, true), source };
  } catch (reason) {
    if ((reason as { code?: unknown } | null)?.code !== "functions/failed-precondition" || !isCurrent()) throw reason;
    return { ...await list(groupId), source: "legacy" };
  }
}

interface State {
  generation: object | null;
  meetings: ClubMeetingListItem[];
  cursor: string | null;
  source: ClubMeetingSource;
  loaded: boolean;
  failed: "first" | "more" | null;
  loadingMore: boolean;
}

/**
 * 한 탭의 모임 페이지. `generation` 이 바뀌면(클럽·계정·권한·재시도) 이전 행과 늦게 온 응답을 버린다.
 * `enabled` 가 처음 참이 될 때 첫 페이지를 한 번 읽고, 다음 페이지는 `loadMore` 로만 읽는다.
 */
export function useClubMeetingPages(generation: object, enabled: boolean, firstSource: ClubMeetingSource, read: ReadPage) {
  const empty: State = { generation, meetings: [], cursor: null, source: firstSource, loaded: false, failed: null, loadingMore: false };
  const [stored, setStored] = useState<State>(empty);
  const state = stored.generation === generation ? stored : empty;
  const currentGeneration = useRef(generation);
  currentGeneration.current = generation;
  const started = useRef<object | null>(null);
  const pendingMore = useRef<object | null>(null);
  const readRef = useRef(read);
  readRef.current = read;
  const isCurrent = useCallback(() => currentGeneration.current === generation, [generation]);

  useEffect(() => {
    if (!enabled || started.current === generation) return;
    started.current = generation;
    const initial: State = { generation, meetings: [], cursor: null, source: firstSource, loaded: false, failed: null, loadingMore: false };
    setStored(initial);
    readRef.current({ source: firstSource }, isCurrent).then(
      page => { if (isCurrent()) setStored({ ...initial, meetings: page.meetings, cursor: page.nextCursor, source: page.source, loaded: true }); },
      () => { if (isCurrent()) setStored({ ...initial, failed: "first" }); },
    );
  }, [enabled, generation, firstSource, isCurrent]);

  const loadMore = async () => {
    const { cursor, source } = state;
    if (!cursor || pendingMore.current === generation) return;
    pendingMore.current = generation;
    setStored(old => ({ ...old, loadingMore: true, failed: null }));
    try {
      const page = await readRef.current({ cursor, source }, isCurrent);
      if (isCurrent()) setStored(old => ({
        ...old,
        meetings: [...old.meetings, ...page.meetings.filter(item => !old.meetings.some(seen => seen.eventId === item.eventId))],
        cursor: page.nextCursor,
        source: page.source,
        loadingMore: false,
      }));
    } catch {
      if (isCurrent()) setStored(old => ({ ...old, failed: "more", loadingMore: false }));
    } finally {
      if (pendingMore.current === generation) pendingMore.current = null;
    }
  };

  return { ...state, loading: enabled && !state.loaded && state.failed !== "first", loadMore };
}
