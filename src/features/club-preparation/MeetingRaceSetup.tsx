import { useEffect, useRef, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { ErrorState } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Alert, Button, Card, Field, Input, Stack, Text } from "../../theme/components";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { readIndoorRaceDraft, toLocalInput, type IndoorRaceConfig, type IndoorRaceDraft } from "./indoorRaceConfig";
import { afterDelay } from "./raceTimer";

type Loaded = { services: ReturnType<typeof useFirebaseServices>; eventId: string; race: { config: IndoorRaceConfig; serverTimeMs: number } | null };

const SUBMIT_ERRORS: Record<string, string> = {
  "functions/invalid-argument": "invalid",
  "functions/failed-precondition": "notAllowed",
  "functions/permission-denied": "hostOnly",
  "functions/resource-exhausted": "rateLimited",
};

/** 주최자의 실내 경기 설정. 설정은 한 번뿐이고, 출발한 뒤에는 결과 카드만 남아 아무것도 그리지 않는다. */
export default function MeetingRaceSetup({ eventId, refreshKey, hasCourse, defaultStartMs, defaultDistanceKm, onConfigured }: {
  eventId: string;
  /** 모임 변경 신호. 바뀌면 설정을 한 번 다시 읽는다. */
  refreshKey: string;
  hasCourse: boolean;
  defaultStartMs: number;
  defaultDistanceKm: number | undefined;
  onConfigured: () => void;
}) {
  const { t, i18n } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const [loaded, setLoaded] = useState<Loaded>();
  const [failedEvent, setFailedEvent] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<IndoorRaceDraft>(() => ({
    start: defaultStartMs > Date.now() ? toLocalInput(defaultStartMs) : "",
    finishKm: defaultDistanceKm ? String(defaultDistanceKm) : "",
    minWeightKg: "20",
    maxWeightKg: "250",
  }));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // 저장 전에 시작한 조회의 늦은 응답이 저장한 설정을 덮지 않게 한다.
  const saves = useRef(0);

  useEffect(() => {
    let active = true;
    const savesAtStart = saves.current;
    const isLatest = () => active && saves.current === savesAtStart;
    const viewer = services.auth.currentUser;
    setFailedEvent("");
    void httpsCallable<{ eventId: string }, NonNullable<Loaded["race"]>>(services.functions, "getClubMeetingIndoorRace")({ eventId })
      .then(({ data }) => { if (isLatest()) setLoaded({ services, eventId, race: data }); })
      .catch(failure => {
        if (!isLatest()) return;
        const code = firebaseDiagnosticCode(failure);
        // 설정한 경기가 없으면 설정 칸을 보인다.
        if (code === "functions/not-found") { setLoaded({ services, eventId, race: null }); return; }
        setFailedEvent(eventId);
        logClientError("MeetingRaceSetup.load", new Error("Race setup lookup failed"), { code }, services, viewer);
      });
    return () => { active = false; };
  }, [eventId, refreshKey, attempt, services]);

  // 화면을 열어 둔 채 출발 시각이 지나면 설정 카드를 없앤다.
  useEffect(() => {
    const race = loaded?.race;
    if (!race || race.serverTimeMs >= race.config.startAtMs) return;
    return afterDelay(race.config.startAtMs - race.serverTimeMs, () =>
      setLoaded({ ...loaded, race: { ...race, serverTimeMs: race.config.startAtMs } }));
  }, [loaded]);

  // 다시 읽기만 실패한 때에는 보이던 화면과 입력을 그대로 둔다.
  if (loaded?.services !== services || loaded.eventId !== eventId) {
    return failedEvent === eventId ? <ErrorState compact title={t("raceSetup.loadFailed")} onRetry={() => setAttempt(value => value + 1)} /> : null;
  }
  const { race } = loaded;

  if (race) {
    const { config } = race;
    if (race.serverTimeMs >= config.startAtMs) return null;
    return <Card>
      <h2>{t("raceSetup.title")}</h2>
      <Text as="p" variant="body">{t("raceSetup.summary", {
        start: new Date(config.startAtMs).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" }),
        distance: config.finishMeters / 1000,
        min: config.minWeightKg,
        max: config.maxWeightKg,
      })}</Text>
    </Card>;
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const read = readIndoorRaceDraft(draft, Date.now());
    if ("error" in read) { setError(read.error); return; }
    setError("");
    setSaving(true);
    const viewer = services.auth.currentUser;
    // 응답을 기다리는 동안 계정이 바뀌거나 호스트 승인이 철회되면 쓰지 않는다.
    const current = () => !!viewer && services.auth.currentUser === viewer
      && (services.scope === "embedded" ? services.isSessionApproved?.(viewer) === true : services.isSessionApproved?.(viewer) !== false);
    try {
      if (!current()) return;
      await services.ensureAppCheckReady();
      if (!current()) return;
      // 코스 id 는 서버가 저장된 모임 코스에서 만든 값이어야 한다.
      const { data: course } = await httpsCallable<{ eventId: string }, { courseId: string }>(
        services.functions, "getClubMeetingRideCourse")({ eventId });
      if (!current()) return;
      const config: IndoorRaceConfig = { ...read.values, courseId: course.courseId };
      await httpsCallable(services.functions, "configureClubMeetingIndoorRace")({ eventId, config });
      if (!current()) return;
      saves.current += 1;
      setLoaded({ services, eventId, race: { config, serverTimeMs: Date.now() } });
      onConfigured();
    } catch (failure) {
      const code = firebaseDiagnosticCode(failure);
      setError(SUBMIT_ERRORS[code] ?? "saveFailed");
      logClientError("MeetingRaceSetup.save", new Error("Race setup failed"), { code }, services, viewer);
    } finally {
      setSaving(false);
    }
  };

  const field = (key: keyof IndoorRaceDraft, label: string, type: "datetime-local" | "number") => (
    <Field label={label} htmlFor={`race-${key}`}>
      <Input id={`race-${key}`} type={type} step={type === "number" ? "any" : undefined} value={draft[key]} disabled={saving}
        onChange={event => { setError(""); setDraft(value => ({ ...value, [key]: event.target.value })); }} />
    </Field>
  );

  return <Card>
    <h2>{t("raceSetup.title")}</h2>
    {!hasCourse ? <Text as="p" variant="body">{t("raceSetup.noCourse")}</Text> : (
      <form noValidate onSubmit={event => void submit(event)}>
        <Stack gap="var(--space-3)">
          <Text as="p" variant="body">{t("raceSetup.description")}</Text>
          {field("start", t("raceSetup.start"), "datetime-local")}
          {field("finishKm", t("raceSetup.distance"), "number")}
          {field("minWeightKg", t("raceSetup.minWeight"), "number")}
          {field("maxWeightKg", t("raceSetup.maxWeight"), "number")}
          {error && <Alert variant="warning">{t(`raceSetup.error.${error}`)}</Alert>}
          <Button type="submit" touchHeight loading={saving}>{t("raceSetup.submit")}</Button>
        </Stack>
      </form>
    )}
  </Card>;
}
