import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { useFirebaseServices } from '../contexts/FirebaseServicesContext';
import { createPublicActivityClient, type PublicActivityDetail } from '../services/publicActivityDetail';
import { forgetPublicActivityDetail } from '../services/publicActivityDetailCache';
import { revokeCachedNativeActivityPhoto } from '../services/nativeActivityPhotoCache';
import { isPermissionDeniedError } from '../utils/firebaseErrors';

const PREVIEW_REUSE_MS = 5 * 60_000;

/** The board never reads or reconstructs an owner's raw activity. */
export function useLinkedPublicActivity(activityId?: string) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{id:string;services:typeof services;viewer:typeof viewer;data:PublicActivityDetail;expired?:boolean}|null>(null);
  useEffect(() => {
    let generation = 0;
    let alive = true;
    let needsRead = true;
    let verifiedAt: number | null = null;
    const load = () => {
      if (!needsRead || !activityId || document.visibilityState === 'hidden' || services.auth.currentUser !== viewer) return;
      needsRead = false;
      const request = ++generation;
      void createPublicActivityClient(services).load(activityId).then(data => {
        if (alive && request === generation && services.auth.currentUser === viewer && data.activity.id === activityId && data.content.activityId === activityId) {
          verifiedAt = Date.now();
          setState({id:activityId,services,viewer,data});
        }
      }).catch(error => {
        if (!alive || request !== generation || services.auth.currentUser !== viewer) return;
        if (isPermissionDeniedError(error)) {
          forgetPublicActivityDetail(services, activityId, true);
          revokeCachedNativeActivityPhoto(services, activityId);
        }
        setState(null);
      });
    };
    const changed = (event: Event) => {
      const target = (event as CustomEvent<{ activityId?: string }>).detail?.activityId;
      if (target && target !== activityId) return;
      ++generation;
      needsRead = true;
      verifiedAt = null;
      setState(null);
      load();
    };
    const visibility = () => {
      const showing = document.visibilityState !== 'hidden';
      if (showing && verifiedAt !== null && Date.now() - verifiedAt >= PREVIEW_REUSE_MS) {
        setState(current => current && current.id === activityId && current.services === services && current.viewer === viewer ? { ...current, expired: true } : current);
      }
      setVisible(showing);
      load();
    };
    const unsubscribe = onAuthStateChanged(services.auth, () => {
      if (services.auth.currentUser !== viewer) { ++generation; setState(null); }
    });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('orider:activity-content-changed', changed);
    window.addEventListener('orider:activity-safety-changed', changed);
    load();
    return () => {
      alive = false; generation++; unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('orider:activity-content-changed', changed);
      window.removeEventListener('orider:activity-safety-changed', changed);
    };
  }, [activityId, services, viewer, attempt]);
  const current = visible && state && state.id === activityId && state.services === services && state.viewer === viewer ? state : null;
  return {
    detail: current && !current.expired ? current.data : null,
    expired: current?.expired === true,
    retry: () => { setState(null); setAttempt(value => value + 1); },
  };
}
