import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import "../features/voice-room/resources";
import "../features/indoor-leaderboard/resources";
import { indoorCourseText, loadIndoorCatalog, type IndoorCatalog } from "../features/club-preparation/indoorCourseCatalog";
import { mt } from "../features/club-preparation/meetingText";
import { useVoiceRoom, type CourseOverview, type VoiceRoom, type VoiceRoomRider } from "../features/voice-room/useVoiceRoom";
import { useAuth } from "../contexts/AuthContext";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { LocalizedLink } from "../components/LocalizedLink";
import SignInRequired from "../components/SignInRequired";
import TabNav from "../components/TabNav";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { stripLangPrefix } from "../i18n/detector";
import { Alert, Button, Card, Stack, Text, buttonClass } from "../theme/components";
import "./VoiceRoomPage.css";

// 지도 묶음은 코스를 볼 때만 받는다.
const CourseSpectateMap = lazy(() => import("../features/voice-room/CourseSpectateMap"));
const LIVE_PATH = "/explore/courses/live";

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

const OVERVIEW_LIMIT = 10;
type CourseFilter = "all" | "riding";

/** 같은 코스의 방(경로·바퀴 구성)을 하나로 합친다. 음성 수를 하나라도 모르면 모른다. */
function countByCourse(items: CourseOverview["courses"]) {
  const counts = new Map<string, { riderCount: number; voiceCount: number | null }>();
  for (const { courseId, riderCount, voiceCount } of items) {
    const sum = counts.get(courseId) ?? { riderCount: 0, voiceCount: 0 };
    counts.set(courseId, {
      riderCount: sum.riderCount + riderCount,
      voiceCount: sum.voiceCount === null || voiceCount === null ? null : sum.voiceCount + voiceCount,
    });
  }
  return counts;
}

/** 대상은 공식 실내 코스다. 코스 현황 주소에서는 코스 주소로, 그 밖에는 쿼리만 바꿔 같은 화면(앱 웹뷰 포함) 안에서 이동한다. */
function Overview({ overview, catalog, filter, onFilter, live }: {
  overview: CourseOverview;
  catalog: IndoorCatalog | null;
  filter: CourseFilter;
  onFilter: (filter: CourseFilter) => void;
  live: boolean;
}) {
  const { t, i18n } = useTranslation("voiceRoom");
  const counts = countByCourse(overview.courses);
  // 정렬이 안정적이라 인원이 같으면 목록 순서를 지킨다.
  const rows = (catalog?.courses ?? [])
    .map(course => ({ course, ...(counts.get(course.id) ?? { riderCount: 0, voiceCount: overview.voiceStatus === "ok" ? 0 : null }) }))
    .filter(row => filter === "all" || row.riderCount > 0)
    .sort((a, b) => b.riderCount - a.riderCount)
    .slice(0, OVERVIEW_LIMIT);
  return (
    <>
      {overview.voiceStatus === "unlinked" && <UnlinkedCard />}
      <TabNav appearance="segmented" aria-label={t("overviewTitle")} activeTab={filter}
        onChange={id => onFilter(id as CourseFilter)}
        tabs={[{ id: "all", label: t("filterAll") }, { id: "riding", label: t("filterRiding") }]} />
      {!catalog ? <Text as="p" variant="bodyLarge" role="status">{t("loading")}</Text>
        : rows.length === 0 ? <>
          <Text as="p" variant="bodyLarge">{t("overviewEmpty")}</Text>
          <Text as="p" variant="bodyLarge">{t("empty")}</Text>
        </> : (
          <ul className="voice-room__list">
            {rows.map(({ course, riderCount, voiceCount }) => {
              const { name, description } = indoorCourseText(course, i18n.language, mt);
              const status = [
                t("overviewNow", { total: riderCount }),
                ...(voiceCount !== null ? [t("voiceCount", { total: voiceCount })] : []),
              ].join(" · ");
              const RowLink = live ? LocalizedLink : Link;
              return (
                <li key={course.id}>
                  <RowLink className="voice-room__row voice-room__course"
                    to={live ? `${LIVE_PATH}/${encodeURIComponent(course.id)}` : { search: `?${new URLSearchParams({ course: course.id })}` }}>
                    {"coverUrl" in course && course.coverUrl &&
                      <img className="voice-room__cover" src={course.coverUrl} alt="" loading="lazy" />}
                    <span className="voice-room__who">
                      <span className="voice-room__name">{name}</span>
                      <span className="voice-room__status">{description}</span>
                      <span className="voice-room__status">{status}</span>
                    </span>
                    <span className="voice-room__icons" aria-hidden="true">›</span>
                  </RowLink>
                </li>
              );
            })}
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
  const course = useParams().courseId || params.get("course") || null;
  const live = stripLangPrefix(useLocation().pathname).startsWith(LIVE_PATH);
  const query = new URLSearchParams();
  let spectateScope: { geometry?: string; length?: number; loop?: boolean } = {};
  if (course) {
    query.set("course", course);
    // geometry·length·loop 는 셋이 함께일 때만 방을 가리킨다.
    const scope = ["geometry", "length", "loop"].map(key => [key, params.get(key) ?? ""] as const);
    if (scope.every(([, value]) => value)) {
      scope.forEach(([key, value]) => query.set(key, value));
      spectateScope = { geometry: query.get("geometry")!, length: Number(query.get("length")), loop: query.get("loop") === "true" };
    }
  }
  // 주행 중에는 조건 없는 조회가 본인 방을 주므로, 코스 상세에서 돌아갈 때는 현황을 주소에 밝힌다.
  const wantsOverview = !course && (live || params.get("view") === "overview");
  const { available, room, overview, failed, busy, refresh } = useVoiceRoom(viewer, query.toString(), wantsOverview);
  const services = useFirebaseServices();
  const [filter, setFilter] = useState<CourseFilter>("all");
  const [catalog, setCatalog] = useState<IndoorCatalog | null>(null);
  const needsCatalog = overview !== null;
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    if (!needsCatalog) return undefined;
    let current = true;
    void loadIndoorCatalog(services).then(value => { if (current) setCatalog(value); });
    return () => { current = false; };
  }, [needsCatalog, services, catalogAttempt]);

  const refreshAll = () => {
    refresh();
    setRefreshCount(count => count + 1);
    // 목록을 못 읽어 저장소 목록을 보이는 동안에는 새로고침에서 다시 읽는다.
    if (catalog && !catalog.reachable) setCatalogAttempt(attempt => attempt + 1);
  };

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
        {failed && <Alert variant="warning">{t("error")}</Alert>}
        {/* 지도는 부가 요소다. 불러오지 못해도 라이더 목록과 참여 버튼은 남긴다. */}
        {course?.startsWith("builtin_") && (
          <ErrorBoundary key={course} fallback={() => null}>
            <Suspense fallback={null}>
              <CourseSpectateMap courseId={course} {...spectateScope} viewer={viewer} attempt={refreshCount} />
            </Suspense>
          </ErrorBoundary>
        )}
        {live && course?.startsWith("builtin_") && (
          <LocalizedLink to={`/indoor-leaderboard?${new URLSearchParams({ course })}`}
            className={buttonClass({ variant: "outline", touchHeight: true, wrap: true })}>
            {t("indoorLeaderboard:open")}
          </LocalizedLink>
        )}
        {overview
          ? <Overview overview={overview} catalog={catalog} filter={filter} onFilter={setFilter} live={live} />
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
        {course && (live
          ? <LocalizedLink className="voice-room__back" to={LIVE_PATH}>‹ {t("overviewTitle")}</LocalizedLink>
          : <Link className="voice-room__back" to={{ search: "?view=overview" }}>‹ {t("overviewTitle")}</Link>)}
        <h1>{overview ? t("overviewTitle") : room?.channel?.name ?? t("title")}</h1>
        {summary && <span className="voice-room__summary" role="status">{summary}</span>}
        {available && viewer && <Button size="sm" touchHeight loading={busy} onClick={refreshAll}>{t("refresh")}</Button>}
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
