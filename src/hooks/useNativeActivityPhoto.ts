import { useEffect, useMemo, useRef, useState } from "react";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { useAuth } from "../contexts/AuthContext";
import type { NativePhotoReference } from "../services/nativeActivityPhoto";
import { getFreshNativeActivityPhoto, subscribeNativeActivityPhoto } from "../services/nativeActivityPhotoCache";

export { PHOTO_REVALIDATE_AFTER_MS } from "../services/nativeActivityPhotoCache";

export function useNativeActivityPhoto(photo: NativePhotoReference | undefined, enabled = true) {
  const services = useFirebaseServices();
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const viewer = services.auth?.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const activityId = photo?.activityId;
  const photoId = photo?.photoId;
  const scope = useMemo(() => ({ services, uid, viewer, signedInAt, activityId, photoId }), [services, uid, viewer, signedInAt, activityId, photoId]);
  const [visible, setVisible] = useState(document.visibilityState !== "hidden");
  const [result, setResult] = useState<{ scope: typeof scope; url: string | null; error: unknown } | null>(null);
  const subscription = useRef<ReturnType<typeof subscribeNativeActivityPhoto>>(null);

  useEffect(() => {
    if (!activityId || !photoId) return;
    const current = subscribeNativeActivityPhoto(services, uid, { activityId, photoId }, snapshot => setResult({ ...snapshot, scope }));
    subscription.current = current;
    return () => {
      current?.close();
      subscription.current = null;
    };
  }, [scope, services, uid, activityId, photoId]);
  useEffect(() => { subscription.current?.setEnabled(enabled); }, [scope, enabled]);
  useEffect(() => {
    const onVisibility = () => {
      const nowVisible = document.visibilityState !== "hidden";
      if (nowVisible) subscription.current?.onVisible();
      setVisible(nowVisible);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const current = visible && services.isSessionApproved?.(viewer ?? null) !== false
    ? result?.scope === scope ? result : photo ? getFreshNativeActivityPhoto(services, uid, photo) : null
    : null;
  return {
    url: current?.url ?? null,
    error: current?.error ?? null,
    retry: () => subscription.current?.retry(),
    rejectImage: (url: string) => subscription.current?.rejectImage(url),
  };
}
