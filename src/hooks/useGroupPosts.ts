import { useEffect, useMemo, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, type DocumentData } from "firebase/firestore";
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
  const source = useMemo(() => ({ services, groupId, accessKey }), [services, groupId, accessKey]);
  const [latest, setLatest] = useState<{
    source: typeof source;
    posts: GroupPost[];
    confirmed: boolean;
    error?: unknown;
  }>();
  const [individual, setIndividual] = useState<{
    source: typeof source;
    id: string;
    posts: GroupPost[];
    error?: unknown;
  }>();

  useEffect(() => {
    if (!source.groupId) return;
    const { groupId, services } = source;
    const list = query(collection(services.firestore, "groups", groupId, "posts"), orderBy("createdAt", "desc"), limit(5));
    return onSnapshot(list, { includeMetadataChanges: true }, snapshot => {
      setLatest({ source, posts: snapshot.docs.map(readGroupPost), confirmed: !snapshot.metadata.fromCache });
    }, error => {
      setLatest({ source, posts: [], confirmed: false, error });
      logClientError("useGroupPosts.snapshot", error, { groupId }, services);
    });
  }, [source]);

  const current = latest?.source === source ? latest : undefined;
  const listed = current?.confirmed ? current.posts.find(post => post.id === postId) : undefined;
  const lookupId = current?.confirmed && postId && !listed && isPostDocumentId(postId) ? postId : undefined;

  useEffect(() => {
    setIndividual(undefined);
    if (!source.groupId || !lookupId) return;
    const { groupId, services } = source;
    const ref = doc(services.firestore, "groups", groupId, "posts", lookupId);
    return onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
      // A cached document or cache miss cannot establish the current member's access.
      if (snapshot.metadata.fromCache) return;
      setIndividual({ source, id: lookupId, posts: snapshot.exists() ? [readGroupPost(snapshot)] : [] });
    }, error => {
      setIndividual({ source, id: lookupId, posts: [], error });
      logClientError("useGroupPosts.individual", error, { groupId }, services);
    });
  }, [source, lookupId]);

  if (!groupId) return { posts: [], loading: false };
  if (!current || current.error || !postId) {
    return { posts: current?.posts ?? [], loading: !current, error: current?.error };
  }
  if (!current.confirmed) return { posts: [], loading: true };
  if (listed) return { posts: [listed], loading: false };
  if (!lookupId) return { posts: [], loading: false };
  const match = individual?.source === source && individual.id === lookupId ? individual : undefined;
  return { posts: match?.posts ?? [], loading: !match, error: match?.error };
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
