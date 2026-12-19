import { useState } from "react";
import { useTranslation } from "react-i18next";
import InviteMemberModal from "../../components/group/InviteMemberModal";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { useGroupInviteCode } from "../../hooks/useGroupInviteCode";
import { Button, Card, Stack, buttonClass } from "../../theme/components";

export default function FirstClubMeeting({ groupId, inviteManagerUid }: {
  groupId: string; inviteManagerUid?: string;
}) {
  const { t } = useTranslation("clubMeeting");
  const [showInvite, setShowInvite] = useState(false);
  const invite = useGroupInviteCode(showInvite && inviteManagerUid ? groupId : undefined, inviteManagerUid);
  return <Card>
    <Stack>
      {inviteManagerUid && <Button variant="secondary" onClick={() => setShowInvite(true)}>
        {t("journey.inviteMembers")}
      </Button>}
      <Link className={buttonClass({ variant: "primary" })} to={`/club/${groupId}/meetings/new`}>
        {t("journey.firstMeeting")}
      </Link>
    </Stack>
    {showInvite && inviteManagerUid && <InviteMemberModal open={showInvite} onClose={() => setShowInvite(false)}
      groupId={groupId} inviteCode={invite.code} inviteStatus={invite.status} onRetry={invite.retry} />}
  </Card>;
}
