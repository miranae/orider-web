import { createContext, useContext } from "react";
import { deleteObject, ref, uploadBytes, type FirebaseStorage } from "firebase/storage";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";
import { firebaseDiagnosticCode } from "../utils/firebaseErrors";
import type { EmbeddedBridge } from "./bridge";

export const HOST_SHARE_IMAGE_CAPABILITY = "host.shareImage.v1";
export const HOST_SHARE_IMAGE_CONTEXT_CAPABILITY = "host.shareImageContext.v1";
// Storage 규칙(g1-web share_cards)·Android 수신 상한과 같은 값. 사진 배경 스토리 카드가 2MB 를 넘는다.
export const MAX_SHARE_IMAGE_BYTES = 6 * 1024 * 1024;

type ShareImageContext = { cardKind: "crew"; eventId: string };
type ShareImage = (file: Blob, uid: string, isCurrent: () => boolean, context?: ShareImageContext) => Promise<void>;
export const EmbeddedShareImageContext = createContext<ShareImage | null>(null);
export const useEmbeddedShareImage = () => useContext(EmbeddedShareImageContext);

export function createEmbeddedShareImage(
  capabilities: readonly string[],
  services: FirebaseServices,
  getStorage: () => FirebaseStorage,
  bridge: Pick<EmbeddedBridge, "send">,
): ShareImage | null {
  if (!capabilities.includes(HOST_SHARE_IMAGE_CAPABILITY)) return null;
  const supportsContext = capabilities.includes(HOST_SHARE_IMAGE_CONTEXT_CAPABILITY);
  return async (file, uid, isCurrent, context) => {
    const viewer = services.auth.currentUser;
    const allowed = () => isCurrent() && viewer?.uid === uid && !viewer.isAnonymous
      && services.auth.currentUser === viewer && services.isSessionApproved?.(viewer) === true;
    if (!allowed()) throw new Error("share-image/session");
    if (file.type !== "image/png" || file.size >= MAX_SHARE_IMAGE_BYTES) throw new Error("share-image/invalid-file");
    await services.ensureAppCheckReady();
    if (!allowed()) throw new Error("share-image/session");
    const storagePath = `share_cards/${uid}/${crypto.randomUUID()}.png`;
    const object = ref(getStorage(), storagePath);
    await uploadBytes(object, file, { contentType: "image/png" });
    try {
      if (!allowed()) throw new Error("share-image/session");
      const payload = supportsContext && context?.cardKind === "crew" && context.eventId.trim()
        ? { storagePath, cardKind: context.cardKind, eventId: context.eventId }
        : { storagePath };
      bridge.send("share.image", payload);
    } catch (error) {
      if (services.auth.currentUser === viewer) {
        await deleteObject(object).catch(reason => {
          logClientError("embedded.shareImage.cleanup", new Error("Temporary share image cleanup failed"),
            { code: firebaseDiagnosticCode(reason) }, services, viewer);
        });
      }
      throw error;
    }
  };
}
