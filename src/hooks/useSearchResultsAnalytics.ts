import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useRetainedPageVisible } from "../contexts/RetainedPageContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useEmbeddedMode } from "../embedded/EmbeddedNavigationContext";
import { track, trackEmbedded } from "../services/analytics";

interface SearchResults {
  category: "activity" | "user" | "club" | "course" | "segment" | "board" | "friend" | "training_log" | "event";
  query: string;
  ready: boolean;
  count: number;
  hasMore: boolean;
  live?: boolean;
  submission?: number;
  seenQueries?: Set<string>;
  fromPage?: boolean;
}

/** Starts the quiet period at input time, independently of when results arrive. */
export function useQuietSearchInput(value: string) {
  const query = value.trim();
  const [composing, setComposing] = useState(false);
  const [settledQuery, setSettledQuery] = useState("");
  useEffect(() => {
    setSettledQuery("");
    if (!query || composing) return;
    const timer = setTimeout(() => setSettledQuery(query), 1000);
    return () => clearTimeout(timer);
  }, [value, query, composing]);

  return {
    settledQuery: !composing && settledQuery === query ? settledQuery : "",
    compositionProps: {
      onCompositionStart: () => setComposing(true),
      onCompositionEnd: () => setComposing(false),
    },
  };
}

export function useSearchResultsAnalytics({ category, query, ready, count, hasMore, live, submission, seenQueries, fromPage }: SearchResults) {
  const location = useLocation();
  const visible = useRetainedPageVisible();
  const services = useFirebaseServices();
  const embedded = useEmbeddedMode() || services.scope === "embedded";
  const source = embedded ? "embed" : !fromPage && location.state?.menuSearchQuery === query.trim() ? "menu" : "page";
  const lastSent = useRef("");
  const localQueries = useRef(new Set<string>());
  const sentLiveQueries = seenQueries ?? localQueries.current;

  useEffect(() => {
    const keyword = query.trim();
    const normalized = keyword.toLowerCase();
    if (!live && !keyword) lastSent.current = "";
    const key = JSON.stringify([normalized, submission]);
    if (!visible || !ready || !keyword || (live ? sentLiveQueries.has(normalized) : lastSent.current === key)) return;
    if (live) sentLiveQueries.add(normalized);
    else lastSent.current = key;
    const params = {
      category, source, count, zero: count === 0 && !hasMore, has_more: hasMore,
      q_len: Array.from(keyword).length,
      page_location: window.location.origin,
    };
    if (embedded) void trackEmbedded(services.functions.app, "search_results", params).catch(() => {});
    else track("search_results", params);
  }, [category, query, ready, count, hasMore, live, submission, source, embedded, services, sentLiveQueries, visible]);
}
