import { useEffect, useReducer, useRef, useState } from "react";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import {
  beginMeetingVisit, meetingSession, saveMeetingSession, type EmbeddedMeetingInvite,
} from "./meetingInviteEntry";
import { callMeetingInvite, meetingCredential, meetingInviteErrorCode, type MeetingJoinResult } from "./meetingInviteApi";
import { meetingInviteEvent } from "./meetingInviteAnalytics";

type Failure = "unavailable" | "capacity" | "conflict" | "retry";
type State = "idle" | "joining" | Failure;

export function useMeetingClubJoin({
  groupId, meetingId, uid, ready, isMember, retryRole, embeddedInvite,
}: {
  groupId?: string;
  meetingId?: string;
  uid?: string;
  ready: boolean;
  isMember: boolean;
  retryRole: () => void;
  embeddedInvite?: EmbeddedMeetingInvite;
}) {
  const services = useFirebaseServices();
  const embedded = services.scope === "embedded";
  const [, update] = useReducer(count => count + 1, 0);
  const [state, setState] = useState<State>("idle");
  const [embeddedRequest, setEmbeddedRequest] = useState<string>();
  const [embeddedResult, setEmbeddedResult] = useState<MeetingJoinResult>();
  const busy = useRef(false);
  const viewed = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const session = !embedded && groupId && meetingId ? meetingSession(groupId, meetingId) : null;
  const requestId = embedded ? embeddedRequest : session?.requestId;
  const result = embedded ? embeddedResult : session?.uid === uid ? session?.result : undefined;
  const validViewer = !session?.uid || session.uid === uid;

  useEffect(() => {
    if (!ready || !groupId || !meetingId) return;
    if (session?.uid && session.uid !== uid) {
      saveMeetingSession(null);
      update();
      return;
    }
    if ((!session && !embedded) || session?.viewed || viewed.current) return;
    viewed.current = true;
    if (session) saveMeetingSession({ ...session, viewed: true, uid });
    meetingInviteEvent(services, "view", { membership: isMember ? "member" : uid ? "nonmember" : "signed_out" });
  }, [embedded, groupId, isMember, meetingId, ready, services, session, uid]);

  const begin = () => {
    if (!groupId || !meetingId || busy.current || requestId || session?.invalid) return;
    const id = crypto.randomUUID();
    if (embedded) setEmbeddedRequest(id);
    else {
      beginMeetingVisit(groupId, meetingId);
      const entry = meetingSession(groupId, meetingId);
      if (!entry) return;
      saveMeetingSession({ ...entry, requestId: id, uid, loginPending: !uid });
      update();
    }
    meetingInviteEvent(services, "attend_click");
  };

  const cancelLogin = () => {
    if (!groupId || !meetingId || services.auth.currentUser && !services.auth.currentUser.isAnonymous) return;
    const entry = meetingSession(groupId, meetingId);
    if (entry?.loginPending) {
      saveMeetingSession({ ...entry, requestId: undefined, loginPending: undefined });
      update();
    }
  };

  useEffect(() => {
    const viewer = services.auth.currentUser;
    if (!ready || !groupId || !meetingId || !requestId || !validViewer || result || state !== "idle"
      || busy.current || !uid || !viewer || viewer.isAnonymous || viewer.uid !== uid) return;
    const current = () => alive.current && services.auth.currentUser === viewer
      && (!embedded ? meetingSession(groupId, meetingId)?.requestId === requestId
        : services.isSessionApproved?.(viewer) === true);
    if (!current()) return;
    busy.current = true;
    const credential = meetingCredential(embedded ? embeddedInvite?.code : session?.code);
    const wasMember = session?.wasMember ?? isMember;
    if (session) saveMeetingSession({ ...session, uid, loginPending: false, wasMember });
    if (session?.loginPending) meetingInviteEvent(services, "login_complete");
    void callMeetingInvite(services, "joinGroupAndAttendMeeting", { groupId, meetingId, requestId, ...credential })
      .then(outcome => {
        if (!current()) return;
        const entry = !embedded && meetingSession(groupId, meetingId);
        if (entry) saveMeetingSession({ ...entry, code: undefined, result: outcome });
        else setEmbeddedResult(outcome);
        setState("idle");
        embeddedInvite?.clear();
        if (outcome.membership === "active") {
          if (!wasMember) meetingInviteEvent(services, "join_complete", { route: credential.route });
          if (outcome.attendance === "attending") meetingInviteEvent(services, "attendance_complete");
          retryRole();
        }
      }).catch(error => {
        if (!current()) return;
        const code = meetingInviteErrorCode(error);
        const failure = code === "functions/not-found" || code === "functions/invalid-argument" || code === "functions/permission-denied"
          ? "unavailable" : code === "functions/resource-exhausted" ? "capacity"
          : code === "functions/already-exists" || code === "functions/failed-precondition" ? "conflict" : "retry";
        if (failure !== "retry") {
          const entry = !embedded && meetingSession(groupId, meetingId);
          if (entry) saveMeetingSession({ ...entry, requestId: undefined,
            ...(failure === "unavailable" ? { code: undefined, invalid: true } : {}),
          });
          if (failure === "unavailable") embeddedInvite?.clear();
        }
        if (failure === "conflict") retryRole();
        setState(failure);
      }).finally(() => {
        busy.current = false;
        if (alive.current) setState(previous => previous === "joining" ? "retry" : previous);
      });
    setState("joining");
  }, [embedded, embeddedInvite, groupId, isMember, meetingId, ready, requestId, result, retryRole, services, session, state, uid, validViewer]);

  return {
    state: session?.invalid ? "unavailable" : state,
    active: validViewer && !!requestId && !result && ["idle", "joining", "retry"].includes(state),
    result,
    begin,
    cancelLogin,
    retry: () => setState("idle"),
  };
}
