import { useEffect, useRef, useState } from "react";
import { collection, documentId, getDocsFromServer, query, where, type Firestore, type QueryConstraint } from "firebase/firestore";
import type { BoardPost } from "@shared/types";
import { useRetainedPageVisible } from "../../contexts/RetainedPageContext";
import { logClientError } from "../../services/errorLogger";

const NONE: ReadonlySet<string> = new Set();

/**
 * 보존된 목록이 다시 보일 때 화면에 있는 글만 서버에 확인해, 그 사이 목록에서 빠진(삭제·비공개) 글의 ID 를 준다.
 * 목록을 다시 읽지 않으므로 순서와 스크롤 위치가 그대로다. 확인에 실패하면 보던 목록을 둔다.
 */
export function useRevisitRemovedPosts(firestore: Firestore, posts: BoardPost[], scope: string, ownerUid: string | null) {
  const visible = useRetainedPageVisible();
  const [removed, setRemoved] = useState<{ scope: string; ids: ReadonlySet<string> }>({ scope, ids: NONE });
  const latest = useRef({ posts, scope, ownerUid });
  latest.current = { posts, scope, ownerUid };
  const wasHidden = useRef(false);

  useEffect(() => {
    if (!visible) { wasHidden.current = true; return; }
    if (!wasHidden.current) return;
    wasHidden.current = false;
    const { posts: shown, scope: requested, ownerUid: owner } = latest.current;
    if (shown.length === 0) return;
    let cancelled = false;
    const ids = shown.map(post => post.id);
    // `in` 조건은 한 번에 30개까지다.
    const chunks = Array.from({ length: Math.ceil(ids.length / 30) }, (_, i) => ids.slice(i * 30, (i + 1) * 30));
    const listable: QueryConstraint[] = [owner ? where("userId", "==", owner) : where("isPrivate", "==", false), where("deletedAt", "==", null)];
    Promise.all(chunks.map(chunk => getDocsFromServer(query(collection(firestore, "board_posts"), where(documentId(), "in", chunk), ...listable))))
      .then(snapshots => {
        if (cancelled) return;
        const alive = new Set(snapshots.flatMap(snapshot => snapshot.docs.map(d => d.id)));
        setRemoved({ scope: requested, ids: new Set(ids.filter(id => !alive.has(id))) });
      })
      .catch(error => logClientError("board:revisit", error));
    return () => { cancelled = true; };
  }, [visible, firestore]);

  return removed.scope === scope ? removed.ids : NONE;
}
