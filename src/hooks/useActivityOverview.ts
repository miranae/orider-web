import { useCallback, useEffect, useRef, useState } from "react";
import { logClientError } from "../services/errorLogger";
import { useTranslation } from "react-i18next";
import type { ActivityOverviewResponse } from "@shared/types/activity-overview";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { isPublicActivityAccessError } from "../services/publicActivityDetail";
import { loadActivityOverview } from "../services/activityOverview";
import { PublicActivitySubreadSuperseded, readPublicActivitySubread, type PublicActivityReceipt } from "../services/publicActivityDetailCache";

/**
 * 활동 개요 reader.
 *
 * 개요를 볼 수 있는지는 **활동의 공개설정**이 정하고, 그 판정은 서버(`getActivityOverview`)에만
 * 있다 — 공개 활동이면 비로그인도 본다. 여기서 소유권으로 다시 막지 않는다.
 *
 * `ready` 는 **활동 문서가 도착해 이 경로의 활동임이 확인됐는가**다. 도착 전에 물으면 활동이
 * 로드되기 전에 요청이 한 번 나가고, revision 이 채워지면서 한 번 더 나간다.
 */
export function useActivityOverview(activityId: string | undefined, ready: boolean, revision: string, receipt?: PublicActivityReceipt | null, onAccessRevoked?: () => void) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const services = useFirebaseServices();
  const viewer = services.auth?.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const { i18n } = useTranslation();
  const lang = i18n.language?.startsWith("en") ? "en" : "ko";
  const allowed = !!activityId && ready && receipt !== null && services.isSessionApproved?.(viewer ?? null) !== false;
  // Public activity and metrics come from the same immutable server receipt.
  // Owner reads without a receipt use the live input revision instead.
  const inputRevision = receipt ? "" : revision;
  const key = allowed ? JSON.stringify([uid, activityId, lang, inputRevision]) : null;
  const [attempt, setAttempt] = useState(0);
  const retryIntent = useRef(0);
  const [state, setState] = useState<{ key: string; services: typeof services; viewer: typeof viewer;
    signedInAt: typeof signedInAt; receipt: typeof receipt; response?: ActivityOverviewResponse; failure?: unknown } | null>(null);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!key || !activityId) return;
    let active = true;
    setState(null);
    const force = attempt !== retryIntent.current;
    retryIntent.current = attempt;
    const read = receipt
      ? readPublicActivitySubread(services, receipt, `overview:${lang}`, () => loadActivityOverview(services, uid, activityId, lang, inputRevision, false, false), force)
      : loadActivityOverview(services, uid, activityId, lang, inputRevision, force);
    const scope = { key, services, viewer, signedInAt, receipt };
    void read.then((response) => { if (active) setState({ ...scope, response }); })
      .catch((error) => {
        if (!active || error instanceof PublicActivitySubreadSuperseded) return;
        if (receipt && isPublicActivityAccessError(error)) onAccessRevoked?.();
        logClientError("useActivityOverview.load", error, { activityId, attempt });
        setState({ ...scope, failure: error });
      });
    return () => { active = false; };
  }, [key, uid, activityId, lang, inputRevision, services, attempt, viewer, signedInAt, receipt, onAccessRevoked]);
  const current = state?.key === key && state.services === services && state.viewer === viewer
    && state.signedInAt === signedInAt && state.receipt === receipt ? state : null;
  return { enabled: allowed, loading: allowed && !current, response: current?.response ?? null, error: Boolean(current?.failure), failure: current?.failure, retry };
}
