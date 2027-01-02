import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import "../features/indoor-leaderboard/resources";
import SignInRequired from "../components/SignInRequired";
import TabNav from "../components/TabNav";
import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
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

/** 서버가 조회 횟수를 제한해, 본 조건의 성공 결과는 이 시간 동안 다시 부르지 않는다. */
const BOARD_TTL_MS = 60_000;
type BoardCache = {
  hashes: Map<string, Promise<string>>;
  boards: Map<string, { until: number; board: Promise<Board> }>;
};

/** 실패한 해시와 순위는 버린다. 순위만 실패하면 해시(코스 본문)는 다시 받지 않는다. */
function loadBoard(cache: BoardCache, services: FirebaseServices, course: ServerIndoorCourse, query: BoardQuery): Promise<Board> {
  const id = JSON.stringify(query);
  const saved = cache.boards.get(id);
  if (saved && Date.now() < saved.until) return saved.board;
  let hash = cache.hashes.get(course.id);
  if (!hash) {
    hash = loadIndoorCourseHash(course, services);
    cache.hashes.set(course.id, hash);
    void hash.catch(() => cache.hashes.delete(course.id));
  }
  const entry = { until: Infinity, board: hash.then(courseHash => readIndoorLeaderboard(services, query, courseHash)) };
  cache.boards.set(id, entry);
  void entry.board.then(() => { entry.until = Date.now() + BOARD_TTL_MS; }, () => cache.boards.delete(id));
  return entry.board;
}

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
  // `list` 가 null 이면 조회 실패다. 서비스가 바뀌면 이전 목록은 쓰지 않는다.
  const [catalog, setCatalog] = useState<{ services: FirebaseServices; list: ServerIndoorCourse[] | null }>();
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  // 범위를 바꾸면 순위 칸이 다시 마운트되므로 여기에 보관한다. 계정이 바뀌면 함께 비워진다.
  // 서비스가 바뀌면 이전 서비스의 해시·순위를 재사용하지 않는다.
  const caches = useRef(new WeakMap<FirebaseServices, BoardCache>());
  let cache = caches.current.get(services);
  if (!cache) {
    cache = { hashes: new Map(), boards: new Map() };
    caches.current.set(services, cache);
  }

  useEffect(() => {
    let current = true;
    setCatalog(undefined);
    // 저장소에 든 코스 사본은 앱의 점열과 다를 수 있어 서버 목록만 쓴다.
    void loadIndoorCatalog(services).then(loaded => {
      if (!current) return;
      const official = loaded.courses.filter((course): course is ServerIndoorCourse => "contentId" in course);
      setCatalog({ services, list: official.length ? official : null });
    });
    return () => { current = false; };
  }, [services, catalogAttempt]);

  const courses = catalog?.services === services ? catalog.list : undefined;
  if (courses === null) return <Failure message={t("catalogFailed")} onRetry={() => setCatalogAttempt(value => value + 1)} />;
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
      ? <ClubBoard uid={uid} cache={cache} course={course} query={{ courseId: course.id, segmentId, powerSource, scope }}
          clubId={params.get("club")} onClub={value => change("club", value)} />
      : <BoardView cache={cache} course={course} query={{ courseId: course.id, segmentId, powerSource, scope }} />}
  </>;
}

function ClubBoard({ uid, cache, course, query, clubId, onClub }: {
  uid: string;
  cache: BoardCache;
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
      <BoardView cache={cache} course={course} query={{ ...query, clubId: club.id }} />
    </> : !error && !incomplete && <Text as="p" variant="body">{t("noClub")}</Text>}
  </>;
}

function BoardView({ cache, course, query }: { cache: BoardCache; course: ServerIndoorCourse; query: BoardQuery }) {
  const { t, i18n } = useTranslation("indoorLeaderboard");
  const services = useFirebaseServices();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([query, attempt]);
  const [result, setResult] = useState<{ services: FirebaseServices; key: string; board?: Board; code?: string }>();

  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    void loadBoard(cache, services, course, query)
      .then(board => { if (current) setResult({ services, key, board }); })
      .catch(failure => {
        if (!current) return;
        const code = firebaseDiagnosticCode(failure);
        setResult({ services, key, code });
        logClientError("IndoorLeaderboard.load", new Error("Indoor leaderboard failed"),
          { code, courseId: course.id }, services, viewer);
      });
    return () => { current = false; };
    // `key` 가 조회 조건 전부다.
  }, [key, services]);

  if (result?.services !== services || result.key !== key) return <Text as="p" variant="body" role="status">{t("loading")}</Text>;
  const { board } = result;
  if (!board) return <Failure message={t(result.code === "functions/resource-exhausted" ? "rateLimited" : "loadFailed")} onRetry={() => setAttempt(value => value + 1)} />;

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
