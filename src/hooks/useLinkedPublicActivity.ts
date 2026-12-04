import { useEffect, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { createPublicActivityClient, isPublicActivityAccessError } from "../services/publicActivityDetail";
import {
  forgetPublicActivityDetail, PUBLIC_ACCESS_VERIFIED_TTL_MS, readPublicActivityDetail,
  subscribePublicActivityDetailChanges, type PublicActivityReceipt,
} from "../services/publicActivityDetailCache";
import { revokeCachedNativeActivityPhoto } from "../services/nativeActivityPhotoCache";

/** The board and detail view share one authorized public projection. */
export function useLinkedPublicActivity(activityId?: string, contextUid?: string | null) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const uid = contextUid === undefined ? viewer?.uid ?? null : contextUid;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const [visible, setVisible] = useState(document.visibilityState !== "hidden");
  const [attempt, setAttempt] = useState(0);
  const attempted = useRef(attempt);
  const [state, setState] = useState<{
    id: string; services: typeof services; viewer: typeof viewer; uid: string | null; signedInAt: string | undefined;
    receipt: PublicActivityReceipt; expired?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!activityId) return;
    let generation = 0;
    let alive = true;
    let needsRead = true;
    let receipt: PublicActivityReceipt | null = null;
    const current = () => alive && services.auth.currentUser === viewer
      && viewer?.metadata?.lastSignInTime === signedInAt && services.isSessionApproved?.(viewer) !== false;
    const load = () => {
      if (!needsRead || document.visibilityState === "hidden" || !current()) return;
      needsRead = false;
      const force = attempted.current !== attempt;
      attempted.current = attempt;
      const request = ++generation;
      const client = createPublicActivityClient(services);
      void readPublicActivityDetail(services, activityId, async () => {
        const result = await client.load(activityId);
        if (result.activity.id !== activityId || result.content.activityId !== activityId) throw Error("invalid_public_activity");
        return result;
      }, { force, contextUid: uid }).then(data => {
        if (!current() || request !== generation) return;
        receipt = data;
        setState({ id: activityId, services, viewer, uid, signedInAt, receipt: data });
      }).catch(error => {
        if (!current() || request !== generation) return;
        if (isPublicActivityAccessError(error) || error?.code === "functions/unauthenticated") {
          forgetPublicActivityDetail(services, activityId, true);
          revokeCachedNativeActivityPhoto(services, activityId);
        }
        setState(null);
      });
    };
    let stopWatching: () => void;
    try {
      stopWatching = subscribePublicActivityDetailChanges(services, activityId, () => {
        ++generation;
        needsRead = true;
        receipt = null;
        setState(null);
        load();
      }, uid);
    } catch (error) {
      if (error instanceof Error && error.message === "account_changed") return;
      throw error;
    }
    const stopAuth = onAuthStateChanged(services.auth, () => {
      if (!current()) { ++generation; setState(null); }
    });
    const visibility = () => {
      const showing = document.visibilityState !== "hidden";
      if (showing && receipt) {
        const age = Date.now() - receipt.verifiedAt;
        if (age < 0 || age >= PUBLIC_ACCESS_VERIFIED_TTL_MS) {
          setState(previous => previous && previous.receipt === receipt ? { ...previous, expired: true } : previous);
        }
      }
      setVisible(showing);
      load();
    };
    document.addEventListener("visibilitychange", visibility);
    load();
    return () => {
      alive = false;
      generation++;
      stopWatching();
      stopAuth();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [activityId, services, viewer, uid, signedInAt, attempt]);

  const matching = visible && state && state.id === activityId && state.services === services && state.viewer === viewer
    && state.uid === uid && state.signedInAt === signedInAt && services.isSessionApproved?.(viewer) !== false ? state : null;
  return {
    detail: matching && !matching.expired ? matching.receipt.detail : null,
    expired: matching?.expired === true,
    retry: () => { setState(null); setAttempt(value => value + 1); },
  };
}
