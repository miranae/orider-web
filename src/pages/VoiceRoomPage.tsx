import { useTranslation } from "react-i18next";
import "../features/voice-room/resources";
import { useVoiceRoom, type VoiceRoomMember } from "../features/voice-room/useVoiceRoom";
import { useAuth } from "../contexts/AuthContext";
import { LocalizedLink } from "../components/LocalizedLink";
import SignInRequired from "../components/SignInRequired";
import { Alert, Card, Chip, List, Stack, Text, buttonClass } from "../theme/components";

function MemberRow({ member }: { member: VoiceRoomMember }) {
  const { t } = useTranslation("voiceRoom");
  const minutes = member.joinedAt == null ? null : Math.max(0, Math.floor((Date.now() - member.joinedAt) / 60_000));
  const elapsed = minutes == null ? ""
    : minutes < 1 ? t("justJoined")
    : minutes < 60 ? t("elapsedMinutes", { minutes })
    : t("elapsedHours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
  return (
    <li>
      <Stack gap="var(--space-2)" className="py-3">
        <Stack direction="row" gap="var(--space-2)" className="items-baseline justify-between">
          <Text variant="title" tone="primary" className="min-w-0 break-words">{member.name}</Text>
          <Text variant="bodyLarge" className="shrink-0">{elapsed}</Text>
        </Stack>
        {(member.self || member.muted || member.deafened) && (
          <Stack direction="row" gap="var(--space-2)" className="flex-wrap">
            {member.self && <Chip variant="accent">{t("me")}</Chip>}
            {member.muted && <Chip variant="warning">{t("muted")}</Chip>}
            {member.deafened && <Chip variant="danger">{t("deafened")}</Chip>}
          </Stack>
        )}
      </Stack>
    </li>
  );
}

/** 실내 주행 중 앱 웹뷰로도 여는 화면이라 글자를 크게 쓴다. */
export default function VoiceRoomPage() {
  const { t } = useTranslation("voiceRoom");
  const { user, loading } = useAuth();
  const viewer = user && !user.isAnonymous ? user : null;
  const { available, room, failed } = useVoiceRoom(viewer);
  const self = room?.members.find(member => member.self);

  const body = () => {
    if (!available) return <Alert variant="info">{t("unavailable")}</Alert>;
    if (loading) return <Text as="p" variant="bodyLarge" role="status">{t("loading")}</Text>;
    if (!viewer) return <SignInRequired description={t("signIn")} />;
    if (!room) {
      return failed
        ? <Alert variant="warning">{t("error")}</Alert>
        : <Text as="p" variant="bodyLarge" role="status">{t("loading")}</Text>;
    }
    if (!room.linked) {
      return (
        <Card title={t("unlinkedTitle")}>
          <Stack gap="var(--space-4)">
            <Text as="p" variant="bodyLarge">{t("unlinkedBody")}</Text>
            <LocalizedLink to="/settings/account" className={buttonClass({ variant: "primary", size: "lg", block: true, wrap: true })}>
              {t("unlinkedAction")}
            </LocalizedLink>
          </Stack>
        </Card>
      );
    }
    return (
      <Stack gap="var(--dim-section-gap)">
        {failed && <Alert variant="warning">{t("stale")}</Alert>}
        <Card>
          <Stack gap="var(--space-2)" role="status">
            <Text as="p" variant="pageTitle" tone={self ? "success" : "tertiary"}>{t(self ? "connected" : "notConnected")}</Text>
            {room.channel && (
              <Text as="p" variant="title" tone="primary" className="break-words">
                {t("channel")} · {room.channel.name} · {t("count", { total: room.members.length })}
              </Text>
            )}
            {self ? (
              <Stack direction="row" gap="var(--space-2)" className="flex-wrap">
                <Chip variant={self.muted ? "warning" : "success"}>{t(self.muted ? "muted" : "unmuted")}</Chip>
                <Chip variant={self.deafened ? "danger" : "success"}>{t(self.deafened ? "deafened" : "undeafened")}</Chip>
              </Stack>
            ) : <Text as="p" variant="bodyLarge">{t("notConnectedHint")}</Text>}
          </Stack>
        </Card>
        {room.channel && (
          <Card title={t("members")}>
            {room.members.length === 0
              ? <Text as="p" variant="bodyLarge">{t("empty")}</Text>
              : <List>{room.members.map((member, index) => <MemberRow key={`${index}:${member.name}`} member={member} />)}</List>}
          </Card>
        )}
      </Stack>
    );
  };

  return (
    <div className="mx-auto max-w-2xl p-4">
      <Stack gap="var(--dim-section-gap)">
        <Text as="h1" variant="pageTitle" tone="primary">{t("title")}</Text>
        {body()}
        <Stack gap="var(--space-2)">
          <Text as="p" variant="label" tone="primary">{t("noticeTitle")}</Text>
          <Text as="p" variant="body">{t("notice")}</Text>
        </Stack>
      </Stack>
    </div>
  );
}
