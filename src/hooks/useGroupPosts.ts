import { useEffect, useMemo, useReducer, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, limit, onSnapshot, orderBy, query, type DocumentData, type QuerySnapshot } from "firebase/firestore";
import { httpsCallable, type Functions } from "firebase/functions";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";

export interface GroupPost {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  kind: "announcement" | "post" | "legacy";
  createdAt: number;
}

export function normalizeGroupPostContent(value: string): string {
  const content = value.trim();
  if (!content) throw new Error("empty-content");
  if (content.length > 1_000) throw new Error("content-too-long");
  return content;
}

function toMillis(value: unknown): number {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") {
    return value.toMillis();
  }
  return 0;
}

function readGroupPost(post: { id: string; data(): DocumentData }): GroupPost {
  const data = post.data();
  return {
    id: post.id,
    authorId: typeof data.authorId === "string" ? data.authorId : "",
    authorName: typeof data.authorName === "string" ? data.authorName : "",
    content: typeof data.content === "string" ? data.content : "",
    kind: data.kind === "announcement" ? "announcement" : data.kind === "post" ? "post" : "legacy",
    createdAt: toMillis(data.createdAt),
  };
}

function isPostDocumentId(id: string): boolean {
  return !id.includes("/") && id !== "." && id !== ".." && new TextEncoder().encode(id).length <= 1_500;
}

export function useGroupPosts(groupId: string | undefined, accessKey?: string, postId?: string) {
  const services = useFirebaseServices();
  const [attempt, retry] = useReducer(value => value + 1, 0);
  const source = useMemo(() => ({ services, groupId, accessKey, postId, attempt }),
    [services, groupId, accessKey, postId, attempt]);
  const [latest, setLatest] = useState<{
    source: typeof source;
    posts: GroupPost[];
    error?: unknown;
  }>();
  useEffect(() => {
    if (!source.groupId) return;
    const { groupId, services, postId } = source;
    const list = query(collection(services.firestore, "groups", groupId, "posts"), orderBy("createdAt", "desc"), limit(5));
    let active = true;
    const receive = (snapshot: QuerySnapshot) => {
      if (active) setLatest({ source, posts: snapshot.docs.map(readGroupPost) });
    };
    const fail = (error: unknown) => {
      if (!active) return;
      setLatest({ source, posts: [], error });
      logClientError("useGroupPosts.latest", error, { groupId }, services);
    };
    // Confirm membership with the server when opening a notification link.
    if (!postId) return onSnapshot(list, receive, fail);
    void getDocsFromServer(list).then(receive, fail);
    return () => { active = false; };
  }, [source]);

  const current = latest?.source === source ? latest : undefined;
  const listed = current?.posts.find(post => post.id === postId);
  const lookupId = current && !current.error && postId && !listed && isPostDocumentId(postId) ? postId : undefined;

  const [individual, setIndividual] = useState<{
    source: typeof source;
    posts: GroupPost[];
    error?: unknown;
  }>();

  useEffect(() => {
    const { groupId, services } = source;
    if (!groupId || !lookupId) return;
    let active = true;
    const ref = doc(services.firestore, "groups", groupId, "posts", lookupId);
    void getDocFromServer(ref).then(snapshot => {
      if (active) setIndividual({ source, posts: snapshot.exists() ? [readGroupPost(snapshot)] : [] });
    }, error => {
      if (!active) return;
      setIndividual({ source, posts: [], error });
      logClientError("useGroupPosts.individual", error, { groupId }, services);
    });
    return () => { active = false; };
  }, [source, lookupId]);

  if (!groupId) return { posts: [], loading: false, retry };
  if (!current || current.error || !postId) {
    return { posts: current?.posts ?? [], loading: !current, error: current?.error, retry };
  }
  if (listed) return { posts: [listed], loading: false, retry };
  if (!lookupId) return { posts: [], loading: false, retry };
  const match = individual?.source === source ? individual : undefined;
  return { posts: match?.posts ?? [], loading: !match, error: match?.error, retry };
}

export async function createGroupPost(input: {
  groupId: string;
  content: string;
  kind: "announcement" | "post";
}, functions: Functions): Promise<void> {
  const fn = httpsCallable<
    { groupId: string; content: string; kind: "announcement" | "post" },
    { postId: string }
  >(functions, "createGroupPost");
  await fn({ groupId: input.groupId, content: normalizeGroupPostContent(input.content), kind: input.kind });
}

export async function updateGroupPost(input: {
  groupId: string;
  postId: string;
  content: string;
}, functions: Functions): Promise<void> {
  const fn = httpsCallable<
    { groupId: string; postId: string; content: string },
    { success: boolean }
  >(functions, "updateGroupPost");
  await fn({ groupId: input.groupId, postId: input.postId, content: normalizeGroupPostContent(input.content) });
}
