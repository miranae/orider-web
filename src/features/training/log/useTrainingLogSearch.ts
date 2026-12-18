import { FirebaseError } from "firebase/app";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import type { Activity } from "@shared/types";
import { planDayKey } from "@shared/training/planDate";
import { useAuth } from "../../../contexts/AuthContext";
import { useRetainedPageVisible } from "../../../contexts/RetainedPageContext";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { useQuietSearchInput, useSearchResultsAnalytics } from "../../../hooks/useSearchResultsAnalytics";
import { loadActivityDiscovery } from "../../../services/activityDiscovery";
import { logClientError } from "../../../services/errorLogger";
import { getDiscipline } from "../../../utils/disciplineFilter";

const PAGE_SIZE = 20;

interface SearchPage {
  items: Activity[];
  cursor: string | null;
  status: "loading" | "ready" | "error";
}

const EMPTY_PAGE: SearchPage = { items: [], cursor: null, status: "loading" };

export function useTrainingLogSearch(monthActivities: Activity[], sport: string, enabled = true) {
  const [params, setParams] = useSearchParams();
  const { state: locationState } = useLocation();
  const value = enabled ? params.get("q") ?? "" : "";
  const query = value.trim();
  const { user } = useAuth();
  const visible = useRetainedPageVisible();
  const services = useFirebaseServices();
  const { settledQuery, compositionProps } = useQuietSearchInput(value);
  const tokens = useMemo(() => query.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(Boolean), [query]);
  const keyword = tokens[0];
  const canSearch = Boolean(user && keyword && keyword.length <= 200);
  const session = useMemo(() => ({ user, services, value }), [user, services, value]);
  const [remote, setRemote] = useState({ session, page: EMPTY_PAGE });
  const [limit, setLimit] = useState({ session, count: PAGE_SIZE });
  const started = useRef<typeof session | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const page = remote.session === session ? remote.page : EMPTY_PAGE;
  const visibleLimit = limit.session === session ? limit.count : PAGE_SIZE;

  const fetchPage = useCallback(async (previous: SearchPage) => {
    if (inFlight.current || !canSearch || !visible || settledQuery !== query) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setRemote({ session, page: { ...previous, status: "loading" } });
    const cursor = previous.cursor;
    try {
      const result = await loadActivityDiscovery(services, {
        scope: "self", keyword, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}),
      }, controller.signal);
      if (controller.signal.aborted) return;
      setRemote({ session, page: {
        items: [...previous.items, ...result.items],
        cursor: result.nextCursor,
        status: "ready",
      } });
      if (cursor) setLimit(current => ({
        session,
        count: (current.session === session ? current.count : PAGE_SIZE) + PAGE_SIZE,
      }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (services.scope !== "embedded" && !(error instanceof Error && error.message === "account_changed")) {
        const code = error instanceof FirebaseError ? error.code : undefined;
        logClientError("TrainingLogPage.searchActivities", new Error("activity_discovery_failed"),
          { scope: "self", continuation: Boolean(cursor), code }, services, user);
      }
      setRemote({ session, page: { ...previous, status: "error" } });
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
    }
  }, [canSearch, keyword, query, services, session, settledQuery, visible]);

  useEffect(() => () => {
    inFlight.current?.abort();
    inFlight.current = null;
  }, [session]);

  useEffect(() => {
    if (!visible || !canSearch || settledQuery !== query || started.current === session) return;
    started.current = session;
    void fetchPage(EMPTY_PAGE);
  }, [canSearch, fetchPage, query, session, settledQuery, visible]);

  const rows = useMemo(() => {
    if (!query || !tokens.length) return [];
    // #2217 전 운동일지 검색처럼 활동 ID·날짜(YYYY-MM-DD, KST)로도 찾는다. 서버 색인은 제목뿐이라 불러온 기록에서만 맞춘다.
    const whole = query.toLowerCase();
    const byId = new Map([...page.items, ...monthActivities].map(activity => [activity.id, activity]));
    return [...byId.values()].filter(activity => {
      if (user && activity.userId !== user.uid) return false;
      if (sport !== "all" && getDiscipline(activity.type) !== sport) return false;
      const title = activity.description?.toLowerCase() ?? "";
      if (tokens.every(token => title.includes(token))) return true;
      return activity.id.toLowerCase().includes(whole) || planDayKey(activity.startTime).includes(whole);
    }).sort((a, b) => b.startTime - a.startTime);
  }, [query, tokens, page.items, monthActivities, user, sport]);

  const pending = canSearch && (settledQuery !== query || page.status === "loading");
  const hasMore = Boolean(page.cursor) || rows.length > visibleLimit;
  useSearchResultsAnalytics({
    category: "training_log", query, live: true, fromPage: true,
    ready: Boolean(user && settledQuery && query === settledQuery && (!canSearch || page.status === "ready")),
    count: Math.min(rows.length, visibleLimit), hasMore,
  });

  return {
    value, active: Boolean(query), compositionProps,
    change(next: string) {
      const updated = new URLSearchParams(params);
      if (next) updated.set("q", next); else updated.delete("q");
      setParams(updated, { replace: true, state: locationState, preventScrollReset: true });
    },
    rows: rows.slice(0, visibleLimit),
    pending, hasMore, error: canSearch && !pending && page.status === "error",
    loadMore() {
      if (page.cursor) void fetchPage(page);
      else setLimit({ session, count: visibleLimit + PAGE_SIZE });
    },
    retry: () => void fetchPage(page),
  };
}

export type TrainingLogSearch = ReturnType<typeof useTrainingLogSearch>;
