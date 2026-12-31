import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import "../features/voice-room/resources";
import { useCourseNames } from "../features/voice-room/useCourseNames";
import { useVoiceRoom, type CourseOverview, type VoiceRoom, type VoiceRoomRider } from "../features/voice-room/useVoiceRoom";
import { useAuth } from "../contexts/AuthContext";
import { LocalizedLink } from "../components/LocalizedLink";
import SignInRequired from "../components/SignInRequired";
import { Alert, Card, Stack, Text, buttonClass } from "../theme/components";
import "./VoiceRoomPage.css";

const AVATAR_COLORS = ["#3b48c8", "#1f6f45", "#8a5a00", "#a0336b", "#2f6d7a"];
const avatarColor = (name: string) =>
  AVATAR_COLORS[[...name].reduce((sum, char) => sum + char.codePointAt(0)!, 0) % AVATAR_COLORS.length];

const ICONS = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  sound: <><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3" y="14" width="4" height="6" rx="1.5" /><rect x="17" y="14" width="4" height="6" rx="1.5" /></>,
};

function Icon({ name, label, off = false }: { name: keyof typeof ICONS; label?: string; off?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      className={off ? "voice-room__off" : undefined} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {ICONS[name]}
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

/** 음성 상태를 모르면 상태 글과 음성 표시를 비운다. */
function RiderRow({ rider, voiceKnown }: { rider: VoiceRoomRider; voiceKnown: boolean }) {
  const { t } = useTranslation("voiceRoom");
  const voice = voiceKnown ? rider.voice : null;
  const minutes = voice?.joinedAt == null ? null : Math.max(0, Math.floor((Date.now() - voice.joinedAt) / 60_000));
  const elapsed = minutes == null ? ""
    : minutes < 1 ? t("justJoined")
    : minutes < 60 ? t("elapsedMinutes", { minutes })
    : t("elapsedHours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
  return (
    <li className="voice-room__row">
      <span className="voice-room__avatar" style={{ background: avatarColor(rider.name) }} data-joined={voice != null} aria-hidden="true">
        {[...rider.name][0]}
      </span>
      <span className="voice-room__who">
        <span className="voice-room__name">{rider.name}{rider.self && ` (${t("me")})`}</span>
        {voiceKnown && <span className="voice-room__status">{voice ? [t("joined"), elapsed].filter(Boolean).join(" · ") : t("notJoined")}</span>}
      </span>
      <span className="voice-room__icons">
        {voice && <>
          <Icon name="mic" off={voice.muted} label={t(voice.muted ? "muted" : "unmuted")} />
          <Icon name="sound" off={voice.deafened} label={t(voice.deafened ? "deafened" : "undeafened")} />
        </>}
      </span>
    </li>
  );
}

function RiderList({ riders, voiceKnown }: { riders: VoiceRoomRider[]; voiceKnown: boolean }) {
  return (
    <ul className="voice-room__list">
      {riders.map((rider, index) => <RiderRow key={`${index}:${rider.name}`} rider={rider} voiceKnown={voiceKnown} />)}
    </ul>
  );
}

function UnlinkedCard() {
  const { t } = useTranslation("voiceRoom");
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

/** 링크는 쿼리만 바꿔, 웹과 앱 웹뷰 모두 같은 화면 안에서 이동한다. */
function Overview({ overview, nameOf }: { overview: CourseOverview; nameOf: (courseId: string) => string | null | undefined }) {
  const { t } = useTranslation("voiceRoom");
  const named = overview.courses.flatMap(item => {
    const name = nameOf(item.courseId);
    return name ? [{ ...item, name }] : [];
  });
  const resolving = overview.courses.some(item => nameOf(item.courseId) === undefined);
  return (
    <>
      {overview.voiceStatus === "unlinked" && <UnlinkedCard />}
      {named.length === 0 ? (
        resolving
          ? <Text as="p" variant="bodyLarge" role="status">{t("loading")}</Text>
          : <>
            <Text as="p" variant="bodyLarge">{t("overviewEmpty")}</Text>
            <Text as="p" variant="bodyLarge">{t("empty")}</Text>
          </>
      ) : (
        <ul className="voice-room__list">
          {named.map(({ courseId, geometry, length, loop, riderCount, voiceCount, name }) => (
            <li key={`${geometry}/${length}/${loop}`}>
              <Link className="voice-room__row voice-room__course"
                to={{ search: `?${new URLSearchParams({ course: courseId, geometry, length: String(length), loop: String(loop) })}` }}>
                <span className="voice-room__who">
                  <span className="voice-room__name">{name}</span>
                  <span className="voice-room__status">
                    {[t("overviewNow", { total: riderCount }), ...(voiceCount !== null ? [t("voiceCount", { total: voiceCount })] : [])].join(" · ")}
                  </span>
                </span>
                <span className="voice-room__icons" aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Riders({ room, emptyText }: { room: VoiceRoom; emptyText: string }) {
  const { t } = useTranslation("voiceRoom");
  if (room.voiceStatus === "unlinked") {
    return (
      <>
        <UnlinkedCard />
        {room.riders.length === 0 ? <Text as="p" variant="bodyLarge">{emptyText}</Text> : <RiderList riders={room.riders} voiceKnown={false} />}
      </>
    );
  }
  if (room.voiceStatus !== "ok") {
    return room.riders.length === 0 ? <Text as="p" variant="bodyLarge">{emptyText}</Text> : <RiderList riders={room.riders} voiceKnown={false} />;
  }
  const joined = room.riders.filter(rider => rider.voice);
  const others = room.riders.filter(rider => !rider.voice);
  return (
    <>
      {room.riders.length === 0 && <Text as="p" variant="bodyLarge">{emptyText}</Text>}
      {joined.length > 0 && <>
        <h2 className="voice-room__group">{t("joinedGroup", { total: room.voiceCount })}</h2>
        <RiderList riders={joined} voiceKnown />
      </>}
      {room.otherVoiceCount > 0 && <p className="voice-room__group">{t("otherVoice", { total: room.otherVoiceCount })}</p>}
      {others.length > 0 && <>
        <h2 className="voice-room__group">{t("notJoinedGroup", { total: room.riderCount - (room.voiceCount ?? 0) })}</h2>
        <RiderList riders={others} voiceKnown />
      </>}
    </>
  );
}

/** 실내 주행 중 앱 웹뷰로도 여는 화면이라 글자를 크게 쓴다. */
export default function VoiceRoomPage() {
  const { t } = useTranslation("voiceRoom");
  const { user, loading } = useAuth();
  const viewer = user && !user.isAnonymous ? user : null;
  const [params] = useSearchParams();
  const course = params.get("course") || null;
  const query = new URLSearchParams();
  if (course) {
    query.set("course", course);
    // geometry·length·loop 는 셋이 함께일 때만 방을 가리킨다.
    const scope = ["geometry", "length", "loop"].map(key => [key, params.get(key) ?? ""] as const);
    if (scope.every(([, value]) => value)) scope.forEach(([key, value]) => query.set(key, value));
  }
  const { available, room, overview, failed } = useVoiceRoom(viewer, query.toString());
  const nameOf = useCourseNames(viewer?.uid, overview?.courses);

  const body = () => {
    if (!available) return <Alert variant="info">{t("unavailable")}</Alert>;
    if (loading) return <Text as="p" variant="bodyLarge" role="status">{t("loading")}</Text>;
    if (!viewer) return <SignInRequired description={t("signIn")} />;
    if (!room) {
      return failed
        ? <Alert variant="warning">{t("error")}</Alert>
        : <Text as="p" variant="bodyLarge" role="status">{t("loading")}</Text>;
    }
    return (
      <>
        {failed && <Alert variant="warning">{t("stale")}</Alert>}
        {overview
          ? <Overview overview={overview} nameOf={nameOf} />
          : <Riders room={room} emptyText={t(course ? "courseEmpty" : "empty")} />}
      </>
    );
  };

  const summary = room && !overview && [
    t(course ? "ridingNowCount" : "riderCount", { total: room.riderCount }),
    ...(room.voiceCount !== null ? [t("voiceCount", { total: room.voiceCount })] : []),
  ].join(" · ");

  return (
    <div className="voice-room">
      <header className="voice-room__header">
        {course && <Link className="voice-room__back" to={{ search: "" }}>‹ {t("overviewTitle")}</Link>}
        <h1>{overview ? t("overviewTitle") : room?.channel?.name ?? t("title")}</h1>
        {summary && <span className="voice-room__summary" role="status">{summary}</span>}
      </header>
      <div className="voice-room__body">{body()}</div>
      {room?.joinUrl && (
        <div className="voice-room__footer">
          {room.self.inVoice && <p>{t("controlHint")}</p>}
          <a href={room.joinUrl} target="_blank" rel="noreferrer"
            className={room.self.inVoice ? "voice-room__action" : "voice-room__action voice-room__action--join"}>
            {t(room.self.inVoice ? "openDiscord" : "join")}
          </a>
        </div>
      )}
    </div>
  );
}
