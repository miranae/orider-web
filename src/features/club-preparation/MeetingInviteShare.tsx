import { useTranslation } from "react-i18next";
import { useLayoutEffect, useRef, useState } from "react";
import { Copy, Share2 } from "lucide-react";
import { Button, Disclosure, Input } from "../../theme/components";
import { parseMeetingToken } from "../group/meetingInviteEntry";
import { callMeetingInvite, reportMeetingInviteFailure } from "../group/meetingInviteApi";
import { meetingInviteEvent } from "../group/meetingInviteAnalytics";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { isShareCancellation, sharePayloadForClipboard } from "../share/oriderShareText";

type Props = {
  groupId: string;
  eventId: string;
  title: string;
  date: string;
  time: string;
  uid: string;
  role: string;
};

export default function MeetingInviteShare({ groupId, eventId, title, date, time, uid, role }: Props) {
  const services = useFirebaseServices();
  const { t, i18n } = useTranslation("clubMeeting");
  const [status, setStatus] = useState("");
  const [manualLink, setManualLink] = useState("");
  const [busy, setBusy] = useState(false);
  const processing = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const issued = useRef<{ token: string; expiresAtMs: number } | null>(null);

  const share = async (method: "share" | "copy") => {
    if (processing.current) return;
    const viewer = services.auth.currentUser;
    if (!viewer || viewer.uid !== uid || viewer.isAnonymous || services.isSessionApproved?.(viewer) === false) return;
    const current = () => mounted.current && services.auth.currentUser === viewer && services.isSessionApproved?.(viewer) !== false;
    processing.current = true;
    setBusy(true);
    setStatus("");
    setManualLink("");
    meetingInviteEvent(services, "share_click", { role, method });
    try {
      if (!issued.current || issued.current.expiresAtMs <= Date.now()) {
        const invitation = await callMeetingInvite(services, "createClubMeetingInvite", { groupId, meetingId: eventId });
        if (!current()) return;
        if (!parseMeetingToken(invitation.token) || !Number.isFinite(invitation.expiresAtMs) || invitation.expiresAtMs <= Date.now()) {
          throw new Error("invalid_invitation");
        }
        issued.current = invitation;
      }
      const lang = i18n.resolvedLanguage ?? i18n.language ?? "ko";
      const url = new URL(`/${lang}/m/${encodeURIComponent(groupId)}/${encodeURIComponent(eventId)}`, window.location.origin);
      url.searchParams.set("invite", issued.current.token);
      const payload = { title, text: `${title}\n${date} ${time}\n${t("inviteLanding.shareText")}`, url: url.href };
      if (method === "share" && typeof navigator.share === "function") {
        try {
          await navigator.share(payload);
          return;
        } catch (error) {
          if (isShareCancellation(error) || !current()) return;
          reportMeetingInviteFailure("share", error, services);
        }
      }
      try {
        await navigator.clipboard.writeText(method === "share" ? sharePayloadForClipboard(payload) : url.href);
        if (current()) setStatus(t(method === "share"
          ? "meetingInviteShareCopy.invitation_copied_paste_it_into_kakaotalk"
          : "meetingInviteShareCopy.invitation_link_copied"));
      } catch (error) {
        if (!current()) return;
        reportMeetingInviteFailure("copy", error, services);
        setManualLink(url.href);
        setStatus(t("meetingInviteShareCopy.select_or_press_and_hold_the"));
      }
    } catch (error) {
      if (current()) {
        reportMeetingInviteFailure("issue", error, services);
        setStatus(t("inviteLanding.shareError"));
      }
    } finally {
      processing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return <section className="cp-meeting-invite" aria-label={t("meetingInviteShareCopy.invite_to_meeting")}>
    <div className="cp-actions">
      <Button variant="outline" leadingIcon={<Copy size={ICON_SIZE.sm} />} loading={busy} onClick={() => void share("copy")}>
        {t("meetingInviteShareCopy.copy_invite_link")}
      </Button>
      <Button variant="outline" leadingIcon={<Share2 size={ICON_SIZE.sm} />} loading={busy} onClick={() => void share("share")}>
        {t("meetingInviteShareCopy.share")}
      </Button>
    </div>
    {manualLink && <Disclosure title={t("meetingInviteShareCopy.invitation_link")} open>
      <Input aria-label={t("meetingInviteShareCopy.invitation_link")} readOnly value={manualLink} onFocus={event => event.currentTarget.select()} />
    </Disclosure>}
    <p role="status">{status}</p>
  </section>;
}
