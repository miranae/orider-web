import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collection, documentId, getDocsFromServer, limit, orderBy, query, startAfter,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";

export const FRIEND_LIST_PAGE_SIZE = 20;

interface Page<T> {
  rows: T[];
  cursor: string | null;
}

export function useFriendList<T>(
  services: FirebaseServices,
  uid: string | null,
  pathFor: (uid: string) => [string, string, string],
  toRow: (doc: QueryDocumentSnapshot) => T,
) {
  const source = useMemo(() => uid ? { uid, ref: collection(services.firestore, ...pathFor(uid)) } : null,
    [services, uid, pathFor]);
  const [state, setState] = useState<{ source: typeof source; page: Page<T>; error: unknown }>();
  const [loadingSource, setLoadingSource] = useState<typeof source>(null);
  const activeSource = useRef(source);
  activeSource.current = source;
  const generation = useRef(0);
  const busy = useRef(false);
  const current = source && state?.source === source ? state : undefined;

  const read = useCallback(async (previous?: Page<T>) => {
    const approved = () => !services.isSessionApproved || services.isSessionApproved(services.auth.currentUser);
    if (!source || source !== activeSource.current || !approved() || (previous && busy.current)) return;
    const ticket = ++generation.current;
    busy.current = true;
    setLoadingSource(source);
    setState(value => value?.source === source ? { ...value, error: null } : value);
    try {
      // Document IDs also cover legacy rows whose createdAt is missing or uses a different type.
      const cursor = previous?.cursor;
      const snap = await getDocsFromServer(query(source.ref, orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []), limit(FRIEND_LIST_PAGE_SIZE)));
      if (ticket !== generation.current || source !== activeSource.current || !approved()) return;
      setState({ source, error: null, page: {
        rows: [...(previous?.rows ?? []), ...snap.docs.map(toRow)],
        cursor: snap.docs[FRIEND_LIST_PAGE_SIZE - 1]?.id ?? null,
      } });
    } catch (error) {
      if (ticket !== generation.current || source !== activeSource.current || !approved()) return;
      logClientError("useFriends.list", error, { list: pathFor("")[2] }, services);
      setState({ source, error, page: previous ?? { rows: [], cursor: null } });
    } finally {
      if (ticket === generation.current) {
        busy.current = false;
        setLoadingSource(null);
      }
    }
  }, [services, source, toRow, pathFor]);

  useEffect(() => {
    void read();
    return () => { generation.current += 1; busy.current = false; };
  }, [read]);

  return {
    rows: current?.page.rows ?? [],
    loading: !!source && (!current || loadingSource === source),
    hasMore: Boolean(current?.page.cursor),
    error: current?.error ?? null,
    refresh: read,
    more: () => { if (current?.page.cursor) void read(current.page); },
    retry: () => { void read(current?.page.cursor ? current.page : undefined); },
  };
}
