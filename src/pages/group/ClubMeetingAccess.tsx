import { useTranslation } from "react-i18next";
import PublicClubPreview from "../../components/group/PublicClubPreview";
import ClubLoginGate from "../../components/group/ClubLoginGate";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import type { useMeetingClubJoin } from "../../features/group/useMeetingClubJoin";
import type { PublicClub } from "../../services/publicClubs";
import { usePendingGroupRequestIds } from "../../hooks/useGroup";
import { Alert, Button, Stack } from "../../theme/components";

export default function ClubMeetingAccess({ groupId, uid, join }: {
  groupId: string;
  uid?: string;
  join: ReturnType<typeof useMeetingClubJoin>;
}) {
  const { t } = useTranslation("clubMeeting");
  const pending = usePendingGroupRequestIds(uid).has(groupId);
  if (join.willJoinByCode || join.state === "joining" || join.state === "joined") {
    return <LoadingSkeleton kind="list" count={2} />;
  }
  if (pending || join.state === "pending") return <Alert variant="info">{t("meetingAccess.pending")}</Alert>;
  if (join.state === "inviteFailed") {
    return <ErrorState title={t("meetingAccess.joinFailed")} onRetry={join.retryInvite} />;
  }

  const login = <ClubLoginGate />;
  const joinPublic = ({ approval }: PublicClub) => (
    <Stack align="start">
      {join.state === "publicFailed" && <Alert variant="warning">{t("meetingAccess.joinFailed")}</Alert>}
      <Button variant="primary" onClick={join.joinPublic}>{t(approval === "manual" ? "meetingAccess.requestJoin" : "meetingAccess.join")}</Button>
    </Stack>
  );
  return <PublicClubPreview groupId={groupId} meeting={{
    publicAction: uid ? joinPublic : () => login,
    unavailableAction: uid ? <EmptyState title={t("meetingAccess.private")} /> : login,
  }} />;
}
