import { useEffect, useState, type FormEvent } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { ErrorState } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Alert, Button, Card, Field, Input, Stack, Text } from "../../theme/components";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { readIndoorRaceDraft, toLocalInput, type IndoorRaceConfig, type IndoorRaceDraft } from "./indoorRaceConfig";

type Loaded = { eventId: string; race: { config: IndoorRaceConfig; serverTimeMs: number } | null };

const SUBMIT_ERRORS: Record<string, string> = {
  "functions/invalid-argument": "invalid",
  "functions/failed-precondition": "notAllowed",
  "functions/permission-denied": "hostOnly",
  "functions/resource-exhausted": "rateLimited",
};

/** 주최자의 실내 경기 설정. 설정은 한 번뿐이고, 출발한 뒤에는 결과 카드만 남아 아무것도 그리지 않는다. */
export default function MeetingRaceSetup({ eventId, hasCourse, defaultStartMs, defaultDistanceKm, onConfigured }: {
  eventId: string;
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

  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    setFailedEvent("");
    void httpsCallable<{ eventId: string }, NonNullable<Loaded["race"]>>(services.functions, "getClubMeetingIndoorRace")({ eventId })
      .then(({ data }) => { if (current) setLoaded({ eventId, race: data }); })
      .catch(failure => {
        if (!current) return;
        const code = firebaseDiagnosticCode(failure);
        // 설정한 경기가 없으면 설정 칸을 보인다.
        if (code === "functions/not-found") { setLoaded({ eventId, race: null }); return; }
        setFailedEvent(eventId);
        logClientError("MeetingRaceSetup.load", new Error("Race setup lookup failed"), { code }, services, viewer);
      });
    return () => { current = false; };
  }, [eventId, attempt, services]);

  if (failedEvent === eventId) return <ErrorState compact title={t("raceSetup.loadFailed")} onRetry={() => setAttempt(value => value + 1)} />;
  if (loaded?.eventId !== eventId) return null;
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
    try {
      await services.ensureAppCheckReady();
      if (services.auth.currentUser !== viewer) return;
      // 코스 id 는 서버가 저장된 모임 코스에서 만든 값이어야 한다.
      const { data: course } = await httpsCallable<{ eventId: string }, { courseId: string }>(
        services.functions, "getClubMeetingRideCourse")({ eventId });
      const config: IndoorRaceConfig = { ...read.values, courseId: course.courseId };
      await httpsCallable(services.functions, "configureClubMeetingIndoorRace")({ eventId, config });
      setLoaded({ eventId, race: { config, serverTimeMs: Date.now() } });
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
