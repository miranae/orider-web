import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { doc, getDocFromServer } from "firebase/firestore";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import {
  beginMeetingVisit, meetingSession, readMeetingSession, saveMeetingSession, subscribeMeetingSession, type EmbeddedMeetingInvite,
} from "./meetingInviteEntry";
import { callMeetingInvite, meetingCredential, meetingInviteErrorCode, reportMeetingInviteFailure, type MeetingJoinResult } from "./meetingInviteApi";
import { meetingInviteEvent } from "./meetingInviteAnalytics";

type Failure = "unavailable" | "capacity" | "conflict" | "retry";
type State = "idle" | "joining" | Failure;
const noMeetingSession = () => null;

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

  const stored = useSyncExternalStore(subscribeMeetingSession, embedded ? noMeetingSession : readMeetingSession);
  const session = !embedded && stored?.groupId === groupId && stored?.meetingId === meetingId ? stored : null;
  const requestId = embedded ? embeddedRequest : session?.requestId;
  const result = embedded ? embeddedResult : session?.uid === uid ? session?.result : undefined;
  const validViewer = !session?.uid || session.uid === uid;
  const pendingId = !embedded && !isMember && result?.membership === "pending" ? result.joinRequestId : undefined;

  useEffect(() => {
    if (!uid || !groupId || !meetingId || !pendingId) return;
    const viewer = services.auth.currentUser;
    if (viewer?.uid !== uid || viewer.isAnonymous) return;
    const ref = doc(services.firestore, "users", uid, "group_requests", pendingId);
    let active = true;
    let reading = false;
    const refresh = async () => {
      if (reading || document.visibilityState === "hidden") return;
      reading = true;
      try {
        const request = (await getDocFromServer(ref)).data();
        if (!active || services.auth.currentUser !== viewer || request?.groupId !== groupId
          || (request.status !== "rejected" && request.status !== "cancelled")) return;
        const entry = meetingSession(groupId, meetingId);
        if (entry?.uid !== uid || entry.result?.membership !== "pending" || entry.result.joinRequestId !== pendingId) return;
        const publicJoin = entry.publicJoin ?? request.source === "public";
        saveMeetingSession({ ...entry, requestId: undefined, result: undefined, invalid: !publicJoin });
      } catch (error) {
        if (active) logClientError("MeetingInvite.readJoinRequest", error, undefined, services, viewer);
      } finally {
        reading = false;
      }
    };
    const refreshVisible = () => { void refresh(); };
    refreshVisible();
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [groupId, meetingId, pendingId, services, uid]);

  useEffect(() => {
    if (!ready || !groupId || !meetingId) return;
    if (session?.uid && session.uid !== uid) {
      saveMeetingSession(null);
      return;
    }
    if ((!session && !embedded) || session?.viewed || viewed.current) return;
    viewed.current = true;
    if (session) saveMeetingSession({ ...session, viewed: true, uid: session.requestId ? session.uid : uid });
    meetingInviteEvent(services, "view", { membership: isMember ? "member" : uid ? "nonmember" : "signed_out" });
  }, [embedded, groupId, isMember, meetingId, ready, services, session, uid]);

  const begin = () => {
    if (!groupId || !meetingId || busy.current || (requestId && (embedded || session?.uid)) || session?.invalid) return;
    const id = requestId ?? crypto.randomUUID();
    if (embedded) setEmbeddedRequest(id);
    else {
      beginMeetingVisit(groupId, meetingId);
      const entry = meetingSession(groupId, meetingId);
      if (!entry || entry.invalid) return;
      saveMeetingSession({ ...entry, requestId: id, uid, loginPending: !uid, socialState: undefined });
    }
    meetingInviteEvent(services, "attend_click");
    return id;
  };

  const cancelLogin = (id: string) => {
    if (!groupId || !meetingId) return;
    const entry = meetingSession(groupId, meetingId);
    if (entry?.loginPending && !entry.uid && entry.requestId === id) {
      saveMeetingSession({ ...entry, requestId: undefined, loginPending: undefined, socialState: undefined });
    }
  };

  useEffect(() => {
    const viewer = services.auth.currentUser;
    if (!ready || !groupId || !meetingId || !requestId || !validViewer || result || state !== "idle"
      || busy.current || !uid || (!embedded && session?.uid !== uid) || !viewer || viewer.isAnonymous || viewer.uid !== uid) return;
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
        if (entry) saveMeetingSession({ ...entry, code: undefined, result: outcome, publicJoin: credential.route === "public" });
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
        if (failure === "retry" && !embedded) reportMeetingInviteFailure("join", error, services);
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
    active: validViewer && !!requestId && (embedded || !!session?.uid) && !result && ["idle", "joining", "retry"].includes(state),
    result,
    begin,
    cancelLogin,
    retry: () => setState("idle"),
  };
}
