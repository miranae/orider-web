import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Share2 } from "lucide-react";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { getOwnClubMeetingRecapActivityId, type ClubMeetingRecap } from "../../../services/clubMeetings";
import { Button } from "../../../theme/components";
import { logClientError } from "../../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../../utils/firebaseErrors";
import { ICON_SIZE } from "../../../theme/tokens/icon";
import { useClubMeetingsApi } from "../useClubMeetingsApi";
import MeetingRecapShareDialog from "./MeetingRecapShareDialog";

interface Props {
  eventId: string;
  uid: string;
  publicClubUrl?: string;
}

export default function MeetingRecapShare({ eventId, uid, publicClubUrl }: Props) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const { getClubMeetingRecap } = useClubMeetingsApi();
  const [available, setAvailable] = useState(false);
  const [opening, setOpening] = useState(false);
  const [preview, setPreview] = useState<{ recap: ClubMeetingRecap; ownActivityId?: string } | null>(null);

  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    void getClubMeetingRecap(eventId)
      .then(recap => { if (current) setAvailable(recap.state === "ready"); })
      .catch(reason => {
        logClientError("MeetingRecapShare.availability", new Error("Crew card availability check failed"),
          { code: firebaseDiagnosticCode(reason) }, services, viewer);
        if (current) setAvailable(false);
      });
    return () => { current = false; };
  }, [eventId, getClubMeetingRecap, services]);

  async function openPreview() {
    const viewer = services.auth.currentUser;
    const canRead = () => viewer?.uid === uid && !viewer.isAnonymous && services.auth.currentUser === viewer
      && (services.isSessionApproved?.(viewer) ?? true);
    if (!canRead() || opening) return;
    setOpening(true);
    try {
      // Read again on every preview opening so visibility and profile changes apply without a page reload.
      const recap = await getClubMeetingRecap(eventId);
      if (!canRead() || recap.state !== "ready") { setAvailable(false); return; }
      let ownActivityId: string | undefined;
      if (recap.nameOnlyRiders.some(rider => rider.uid === uid)) {
        ownActivityId = await getOwnClubMeetingRecapActivityId(services, eventId).catch(reason => {
          logClientError("MeetingRecapShare.ownActivity", new Error("Own meeting activity lookup failed"),
            { code: firebaseDiagnosticCode(reason) }, services, viewer);
          return undefined;
        });
      }
      if (canRead()) setPreview({ recap, ownActivityId });
    } catch (reason) {
      logClientError("MeetingRecapShare.open", new Error("Crew card recap lookup failed"),
        { code: firebaseDiagnosticCode(reason) }, services, viewer);
      setAvailable(false);
    } finally {
      setOpening(false);
    }
  }

  if (!available) return null;
  return <>
    <div className="cp-actions">
      <Button size="sm" variant="outline" leadingIcon={<Share2 size={ICON_SIZE.sm} />} loading={opening}
        onClick={() => void openPreview()}>{t("crewCard.title")}</Button>
    </div>
    {preview && <MeetingRecapShareDialog {...preview} uid={uid} publicClubUrl={publicClubUrl} onClose={() => setPreview(null)} />}
  </>;
}
