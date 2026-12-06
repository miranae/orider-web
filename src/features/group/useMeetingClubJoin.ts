import { useCallback, useEffect, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useToast } from "../../contexts/ToastContext";
import { logClientError } from "../../services/errorLogger";
import { clearMeetingInvite, readMeetingInvite } from "./meetingInviteEntry";
import type { JoinGroupByCodeResult, JoinGroupPublicResult } from "./groupJoinResult";

type JoinState = "idle" | "joining" | "pending" | "joined" | "publicFailed" | "inviteFailed" | "inviteUnavailable";

export function useMeetingClubJoin({
  groupId, meetingId, uid, groupName, canAutoJoin, isMember, retryRole,
}: {
  groupId?: string;
  meetingId?: string;
  uid?: string;
  groupName?: string;
  canAutoJoin: boolean;
  isMember: boolean;
  retryRole: () => void;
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

  const join = useCallback(async (inviteCode?: string) => {
    const viewer = services.auth.currentUser;
    if (!groupId || !meetingId || !viewer || viewer.uid !== uid || viewer.isAnonymous || busy.current) return;
    const current = () => mounted.current && services.auth.currentUser === viewer && services.isSessionApproved?.(viewer) !== false;
    if (!current()) return;
    busy.current = true;
    setState("joining");
    try {
      await services.ensureAppCheckReady();
      if (!current()) return;
      const outcome = inviteCode
        ? await httpsCallable<{ inviteCode: string; expectedGroupId: string }, JoinGroupByCodeResult>(
            services.functions, "joinGroupByCode",
          )({ inviteCode, expectedGroupId: groupId }).then(({ data }) => data.groupId === groupId ? data.status : null)
        : await httpsCallable<{ groupId: string }, JoinGroupPublicResult>(
            services.functions, "joinGroupPublic",
          )({ groupId }).then(({ data }) => data.success ? data.status : null);
      if (!current()) return;
      if (outcome !== "active" && outcome !== "pending") throw new Error("Invalid meeting club join response");
      clearMeetingInvite(groupId, meetingId);
      setState(outcome === "pending" ? "pending" : "joined");
      if (outcome === "active") {
        showToast(t(groupName ? "meetingAccess.joinedNamed" : "meetingAccess.joined", { name: groupName }), "success");
        retryRole();
      }
    } catch (error) {
      if (!current()) return;
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (inviteCode && (code === "functions/not-found" || code === "functions/invalid-argument" || code === "functions/failed-precondition")) {
        clearMeetingInvite(groupId, meetingId);
        setState("inviteUnavailable");
      } else {
        // Log only the callable error type. The credential and request payload stay in memory.
        logClientError("MeetingClubJoin", new Error(typeof code === "string" ? code : "Club join failed"), { groupId }, services);
        setState(inviteCode ? "inviteFailed" : "publicFailed");
      }
    } finally {
      busy.current = false;
    }
  }, [groupId, meetingId, uid, groupName, retryRole, services, showToast, t]);

  const code = groupId && meetingId ? readMeetingInvite(groupId, meetingId) : null;
  useEffect(() => {
    if (canAutoJoin && state === "idle" && code) void join(code);
    if (isMember && !busy.current && groupId && meetingId) clearMeetingInvite(groupId, meetingId);
  }, [canAutoJoin, code, groupId, isMember, join, meetingId, state]);

  return {
    state,
    willJoinByCode: canAutoJoin && state === "idle" && !!code,
    joinPublic: () => void join(),
    retryInvite: () => { if (code) void join(code); },
  };
}
