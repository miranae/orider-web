import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { useFirebaseServices } from '../contexts/FirebaseServicesContext';
import { createPublicActivityClient, type PublicActivityDetail } from '../services/publicActivityDetail';
import { subscribePublicActivityDetailChanges } from '../services/publicActivityDetailCache';

const PREVIEW_REUSE_MS = 5 * 60_000;

/** The board never reads or reconstructs an owner's raw activity. */
export function useLinkedPublicActivity(activityId?: string) {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{id:string;services:typeof services;viewer:typeof viewer;signedInAt:typeof signedInAt;data:PublicActivityDetail;expired?:boolean}|null>(null);
  useEffect(() => {
    const currentViewer = () => services.auth.currentUser === viewer && viewer?.metadata?.lastSignInTime === signedInAt;
    let generation = 0;
    let alive = true;
    let needsRead = true;
    let verifiedAt: number | null = null;
    const load = () => {
      if (!needsRead || !activityId || document.visibilityState === 'hidden' || !currentViewer()) return;
      needsRead = false;
      const request = ++generation;
      void createPublicActivityClient(services).load(activityId).then(data => {
        if (alive && request === generation && currentViewer() && data.activity.id === activityId && data.content.activityId === activityId) {
          verifiedAt = Date.now();
          setState({id:activityId,services,viewer,signedInAt,data});
        }
      }).catch(() => { if (alive && request === generation) setState(null); });
    };
    const invalidate = () => {
      ++generation;
      needsRead = true;
      verifiedAt = null;
      setState(null);
      load();
    };
    const changed = (event: Event) => {
      const target = (event as CustomEvent<{ activityId?: string }>).detail?.activityId;
      if (target && target !== activityId) return;
      invalidate();
    };
    // 다른 기기에서 바뀐 공개 범위·접근 관계는 활동/뷰어 신호로만 알 수 있다. 숨김 중에 와도 미리보기를 비우고 복귀 때 다시 확인한다.
    let stopRemote = () => {};
    let subscribed = false;
    if (activityId) {
      try { stopRemote = subscribePublicActivityDetailChanges(services, activityId, change => {
        if (change !== "revoked") { invalidate(); return; }
        ++generation;
        needsRead = false;
        verifiedAt = null;
        setState(null);
      }); subscribed = true; } catch { /* 계정 전환 중: 인증 변경 처리가 비운다 */ }
    }
    const visibility = () => {
      const showing = document.visibilityState !== 'hidden';
      if (showing && verifiedAt !== null && Date.now() - verifiedAt >= PREVIEW_REUSE_MS) {
        setState(current => current && current.id === activityId && current.services === services && current.viewer === viewer ? { ...current, expired: true } : current);
      }
      setVisible(showing);
      load();
    };
    const unsubscribe = onAuthStateChanged(services.auth, () => {
      if (!currentViewer()) { ++generation; setState(null); setAttempt(value => value + 1); }
    });
    document.addEventListener('visibilitychange', visibility);
    if (!subscribed) {
      window.addEventListener('orider:activity-content-changed', changed);
      window.addEventListener('orider:activity-safety-changed', changed);
    }
    load();
    return () => {
      alive = false; generation++; unsubscribe(); stopRemote();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('orider:activity-content-changed', changed);
      window.removeEventListener('orider:activity-safety-changed', changed);
    };
  }, [activityId, services, viewer, signedInAt, attempt]);
  const current = visible && state && state.id === activityId && state.services === services && state.viewer === viewer && state.signedInAt === signedInAt ? state : null;
  return {
    detail: current && !current.expired ? current.data : null,
    expired: current?.expired === true,
    retry: () => { setState(null); setAttempt(value => value + 1); },
  };
}
