import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import "../features/indoor-leaderboard/resources";
import SignInRequired from "../components/SignInRequired";
import TabNav from "../components/TabNav";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import {
  indoorCourseText, loadIndoorCatalog, loadIndoorCourseHash, type ServerIndoorCourse,
} from "../features/club-preparation/indoorCourseCatalog";
import { mt } from "../features/club-preparation/meetingText";
import {
  BOARD_POWERS, BOARD_SCOPES, BOARD_SEGMENTS, readIndoorLeaderboard, type Board, type BoardEntry, type BoardQuery,
} from "../features/indoor-leaderboard/leaderboard";
import { useMyGroups } from "../hooks/useGroup";
import { logClientError } from "../services/errorLogger";
import { Alert, Button, Card, DropdownSelect, List, ListRow, Stack, Text } from "../theme/components";
import { formatActivityDuration } from "../utils/activitySummaryFormat";
import { firebaseDiagnosticCode } from "../utils/firebaseErrors";

/** 실내 코스·구간 순위(orider-g1-web#5432). */
export default function IndoorLeaderboardPage() {
  const { t } = useTranslation("indoorLeaderboard");
  const { user, loading } = useAuth();
  const viewer = user && !user.isAnonymous ? user : null;
  return (
    <div className="mx-auto max-w-2xl p-4">
      <Stack gap="var(--dim-section-gap)">
        <Text as="h1" variant="pageTitle" tone="primary">{t("title")}</Text>
        {loading ? <Text as="p" variant="body" role="status">{t("loading")}</Text>
          : viewer ? <Rankings key={viewer.uid} uid={viewer.uid} />
            : <SignInRequired description={t("signIn")} />}
      </Stack>
    </div>
  );
}

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation("indoorLeaderboard");
  return <Stack gap="var(--space-2)">
    <Alert variant="warning">{message}</Alert>
    <Button size="sm" touchHeight onClick={onRetry}>{t("retry")}</Button>
  </Stack>;
}

const pickFrom = <T extends string>(values: readonly T[], value: string | null): T =>
  values.find(item => item === value) ?? values[0]!;

function Rankings({ uid }: { uid: string }) {
  const { t, i18n } = useTranslation("indoorLeaderboard");
  const services = useFirebaseServices();
  const [params, setParams] = useSearchParams();
  const [courses, setCourses] = useState<ServerIndoorCourse[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setCatalogFailed(false);
    // 저장소에 든 코스 사본은 앱의 점열과 다를 수 있어 서버 목록만 쓴다.
    void loadIndoorCatalog(services).then(catalog => {
      if (!current) return;
      const official = catalog.courses.filter((course): course is ServerIndoorCourse => "contentId" in course);
      if (official.length) setCourses(official);
      else setCatalogFailed(true);
    });
    return () => { current = false; };
  }, [services, catalogAttempt]);

  if (catalogFailed) return <Failure message={t("catalogFailed")} onRetry={() => setCatalogAttempt(value => value + 1)} />;
  if (!courses) return <Text as="p" variant="body" role="status">{t("loading")}</Text>;

  const course = courses.find(item => item.id === params.get("course")) ?? courses[0]!;
  const segmentId = pickFrom(BOARD_SEGMENTS, params.get("segment"));
  const powerSource = pickFrom(BOARD_POWERS, params.get("power"));
  const scope = pickFrom(BOARD_SCOPES, params.get("scope"));
  const change = (key: string, value: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    next.set(key, value);
    return next;
  }, { replace: true });
  const tabs = (key: string, label: string, active: string, values: readonly string[], prefix: string) => (
    <TabNav appearance="segmented" aria-label={label} activeTab={active} onChange={id => change(key, id)}
      tabs={values.map(value => ({ id: value, label: t(`${prefix}.${value}`) }))} />
  );

  return <>
    <DropdownSelect label={t("course")} value={course.id} onChange={value => change("course", value)}
      options={courses.map(item => ({ value: item.id, label: indoorCourseText(item, i18n.language, mt).name }))} />
    {tabs("segment", t("segmentLabel"), segmentId, BOARD_SEGMENTS, "segment")}
    {tabs("power", t("powerLabel"), powerSource, BOARD_POWERS, "power")}
    {tabs("scope", t("scopeLabel"), scope, BOARD_SCOPES, "scope")}
    <Text as="p" variant="bodySmall" tone="tertiary">{t(segmentId === "course" ? "hint.course" : "hint.segment")}</Text>
    {scope === "club"
      ? <ClubBoard uid={uid} course={course} query={{ courseId: course.id, segmentId, powerSource, scope }}
          clubId={params.get("club")} onClub={value => change("club", value)} />
      : <BoardView course={course} query={{ courseId: course.id, segmentId, powerSource, scope }} />}
  </>;
}

function ClubBoard({ uid, course, query, clubId, onClub }: {
  uid: string;
  course: ServerIndoorCourse;
  query: BoardQuery;
  clubId: string | null;
  onClub: (id: string) => void;
}) {
  const { t } = useTranslation("indoorLeaderboard");
  const { groups, loading, error, incomplete, retry } = useMyGroups(uid);
  if (loading) return <Text as="p" variant="body" role="status">{t("loading")}</Text>;
  const club = groups.find(group => group.id === clubId) ?? groups[0];
  return <>
    {(error != null || incomplete) && <Failure message={t("clubsFailed")} onRetry={retry} />}
    {club ? <>
      <DropdownSelect label={t("chooseClub")} value={club.id} onChange={onClub}
        options={groups.map(group => ({ value: group.id, label: group.name }))} />
      <BoardView course={course} query={{ ...query, clubId: club.id }} />
    </> : !error && !incomplete && <Text as="p" variant="body">{t("noClub")}</Text>}
  </>;
}

function BoardView({ course, query }: { course: ServerIndoorCourse; query: BoardQuery }) {
  const { t, i18n } = useTranslation("indoorLeaderboard");
  const services = useFirebaseServices();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([query, attempt]);
  const [result, setResult] = useState<{ key: string; board?: Board }>();
  const hash = useRef<{ courseId: string; value: Promise<string> }>(null);

  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    // 같은 코스의 본문은 조건을 바꿔도 다시 받지 않는다. 실패하면 버려 다시 받는다.
    if (hash.current?.courseId !== course.id) hash.current = { courseId: course.id, value: loadIndoorCourseHash(course, services) };
    void hash.current.value.then(courseHash => readIndoorLeaderboard(services, query, courseHash))
      .then(board => { if (current) setResult({ key, board }); })
      .catch(failure => {
        if (!current) return;
        hash.current = null;
        setResult({ key });
        logClientError("IndoorLeaderboard.load", new Error("Indoor leaderboard failed"),
          { code: firebaseDiagnosticCode(failure), courseId: course.id }, services, viewer);
      });
    return () => { current = false; };
    // `key` 가 조회 조건 전부다.
  }, [key, services]);

  if (result?.key !== key) return <Text as="p" variant="body" role="status">{t("loading")}</Text>;
  const { board } = result;
  if (!board) return <Failure message={t("loadFailed")} onRetry={() => setAttempt(value => value + 1)} />;

  const row = (entry: BoardEntry) => (
    <li key={entry.userId}>
      <ListRow
        title={`${t("rank", { rank: entry.rank })} · ${entry.isMe && !entry.nickname ? t("me") : entry.nickname || t("unknownRider")}${entry.isMe && entry.nickname ? ` (${t("me")})` : ""}`}
        meta={new Date(entry.finishedAt).toLocaleDateString(i18n.language)}
        trailing={formatActivityDuration(entry.elapsedMs / 1000)} />
    </li>
  );
  const outside = board.me && !board.entries.some(entry => entry.isMe) ? board.me : null;

  return <>
    {board.entries.length === 0 ? <Text as="p" variant="body">{t("empty")}</Text>
      : <Card><List aria-label={t("title")}>{board.entries.map(row)}</List></Card>}
    {outside && <Card title={t("myRank")}><List aria-label={t("myRank")}>{row(outside)}</List></Card>}
    {board.truncated && <Text as="p" variant="bodySmall" tone="tertiary">{t("truncated")}</Text>}
  </>;
}
