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
  /** 공유 버튼을 보일지. 이미 열린 대화상자는 결과를 다시 읽는 동안에도 닫지 않는다. */
  canOpen: boolean;
  refreshKey?: string;
}

export default function MeetingRecapShare({ eventId, uid, publicClubUrl, canOpen, refreshKey }: Props) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const { getClubMeetingRecap } = useClubMeetingsApi();
  const [available, setAvailable] = useState(true);
  const [opening, setOpening] = useState(false);
  const [preview, setPreview] = useState<{ recap: ClubMeetingRecap; ownActivityId?: string; eventId: string } | null>(null);
  // 모임이 바뀌면 숨겼던 버튼을 다시 시도할 수 있게 한다.
  useEffect(() => { setAvailable(true); }, [refreshKey]);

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
      if (canRead()) setPreview({ recap, ownActivityId, eventId });
    } catch (reason) {
      logClientError("MeetingRecapShare.open", new Error("Crew card recap lookup failed"),
        { code: firebaseDiagnosticCode(reason) }, services, viewer);
      setAvailable(false);
    } finally {
      setOpening(false);
    }
  }

  return <>
    {canOpen && available && <div className="cp-actions">
      <Button variant="primary" leadingIcon={<Share2 size={ICON_SIZE.sm} />} loading={opening}
        onClick={() => void openPreview()}>{t("crewCard.title")}</Button>
    </div>}
    {preview && <MeetingRecapShareDialog {...preview} uid={uid} publicClubUrl={publicClubUrl} onClose={() => setPreview(null)} />}
  </>;
}
