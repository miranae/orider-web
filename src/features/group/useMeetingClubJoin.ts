import { useCallback, useEffect, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useToast } from "../../contexts/ToastContext";
import { callApprovedEmbeddedMutation } from "../../embedded/callApprovedActivityRead";
import { logClientError } from "../../services/errorLogger";
import { clearMeetingInvite, readMeetingInvite, type EmbeddedMeetingInvite } from "./meetingInviteEntry";
import type { JoinGroupByCodeResult, JoinGroupPublicResult } from "./groupJoinResult";

type JoinState = "idle" | "joining" | "pending" | "joined" | "publicFailed" | "inviteFailed" | "inviteUnavailable";

export function useMeetingClubJoin({
  groupId, meetingId, uid, groupName, canAutoJoin, isMember, retryRole, embeddedInvite,
}: {
  groupId?: string;
  meetingId?: string;
  uid?: string;
  groupName?: string;
  canAutoJoin: boolean;
  isMember: boolean;
  retryRole: () => void;
  embeddedInvite?: EmbeddedMeetingInvite;
}) {
  const services = useFirebaseServices();
  const { t } = useTranslation("clubMeeting");
  const { showToast } = useToast();
  const [state, setState] = useState<JoinState>("idle");
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const embedded = services.scope === "embedded";
  const clearInvite = useCallback(() => {
    if (embedded) embeddedInvite?.clear();
    else if (groupId && meetingId) clearMeetingInvite(groupId, meetingId);
  }, [embedded, embeddedInvite, groupId, meetingId]);

  const join = useCallback(async (inviteCode?: string) => {
    const viewer = services.auth.currentUser;
    if (!groupId || !meetingId || !viewer || viewer.uid !== uid || viewer.isAnonymous || busy.current) return;
    const current = () => mounted.current && services.auth.currentUser === viewer && services.isSessionApproved?.(viewer) !== false;
    if (!current()) return;
    busy.current = true;
    setState("joining");
    const failed = inviteCode ? "inviteFailed" : "publicFailed";
    const call = async <Result, Request>(route: "joinGroupByCode" | "joinGroupPublic", request: Request) => {
      if (services.scope === "embedded") return callApprovedEmbeddedMutation<Result>(services, viewer, route, request);
      await services.ensureAppCheckReady();
      if (!current()) throw new Error("account_changed");
      const { data } = await httpsCallable<Request, Result>(services.functions, route)(request);
      return data;
    };
    try {
      const outcome = inviteCode
        ? await call<JoinGroupByCodeResult, { inviteCode: string; expectedGroupId: string }>(
            "joinGroupByCode", { inviteCode, expectedGroupId: groupId },
          ).then(data => data.groupId === groupId ? data.status : null)
        : await call<JoinGroupPublicResult, { groupId: string }>(
            "joinGroupPublic", { groupId },
          ).then(data => data.success ? data.status : null);
      if (!current()) return;
      if (outcome !== "active" && outcome !== "pending") throw new Error("Invalid meeting club join response");
      clearInvite();
      setState(outcome === "pending" ? "pending" : "joined");
      if (outcome === "active") {
        showToast(t(groupName ? "meetingAccess.joinedNamed" : "meetingAccess.joined", { name: groupName }), "success");
        retryRole();
      }
    } catch (error) {
      if (!current()) return;
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (inviteCode && (code === "functions/not-found" || code === "functions/invalid-argument" || code === "functions/failed-precondition")) {
        clearInvite();
        setState("inviteUnavailable");
      } else {
        // Log only the callable error type. The credential and request payload stay in memory.
        logClientError("MeetingClubJoin", new Error(typeof code === "string" ? code : "Club join failed"), { groupId }, services);
        setState(failed);
      }
    } finally {
      busy.current = false;
      // Suspension or a revoked approval can suppress the result without unmounting the page.
      if (mounted.current) setState(value => value === "joining" ? failed : value);
    }
  }, [clearInvite, groupId, meetingId, uid, groupName, retryRole, services, showToast, t]);

  const code = embedded ? embeddedInvite?.code : groupId && meetingId ? readMeetingInvite(groupId, meetingId) : null;
  useEffect(() => {
    if (canAutoJoin && state === "idle" && code) void join(code);
    if (isMember && !busy.current) clearInvite();
  }, [canAutoJoin, clearInvite, code, isMember, join, state]);

  return {
    state,
    willJoinByCode: canAutoJoin && state === "idle" && !!code,
    joinPublic: () => void join(),
    retryInvite: () => { if (code) void join(code); },
  };
}
