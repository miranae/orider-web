import { getDoc, getDocFromServer, type DocumentData, type DocumentReference, type DocumentSnapshot } from "firebase/firestore";

/**
 * 영속 캐시는 계정별로 나뉘지 않는다. 응답이 늦어 SDK 가 캐시로 답하면 앞 계정이 읽어 둔 문서가 올 수 있으므로,
 * 캐시 문서는 지금 계정의 것일 때만 쓰고 아니면 서버에 확인한다(거부·실패는 그대로 던진다).
 */
export async function getViewerDoc(
  ref: DocumentReference<DocumentData>,
  viewerUid: string | null | undefined,
  ownerField = "userId",
): Promise<DocumentSnapshot<DocumentData>> {
  const snapshot = await getDoc(ref);
  if (!snapshot.metadata?.fromCache || !snapshot.exists()) return snapshot;
  if (viewerUid && snapshot.data()[ownerField] === viewerUid) return snapshot;
  return getDocFromServer(ref);
}
