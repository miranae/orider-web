import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { ErrorState } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { getPublicUserProfiles } from "../../services/publicProfiles";
import { Button, Card } from "../../theme/components";
import { formatActivityDuration } from "../../utils/activitySummaryFormat";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { afterDelay } from "./raceTimer";

type RaceEntry = { userId: string; status?: string; rank: number | null; finishAtMs?: number; reviewRequired?: boolean };
type Race = { config: { startAtMs: number }; serverTimeMs: number; entries: RaceEntry[] };

/** 실내 모임 경기의 순위·기록. 경기가 없거나 출발 전이면 아무것도 그리지 않고, 출발 시각에 다시 읽는다. */
export default function MeetingRaceResults({ eventId, ended, refreshKey }: { eventId: string; ended: boolean; refreshKey: string }) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const [loaded, setLoaded] = useState<{ services: typeof services; eventId: string; race: Race; names: Map<string, string> }>();
  const [attempt, setAttempt] = useState(0);
  const requestKey = JSON.stringify([eventId, refreshKey, attempt]);
  const [settledKey, setSettledKey] = useState("");
  const [failedKey, setFailedKey] = useState("");
  useEffect(() => {
    let current = true;
    let cancelReload: (() => void) | undefined;
    const viewer = services.auth.currentUser;
    async function load() {
      const { data: race } = await httpsCallable<{ eventId: string }, Race>(services.functions, "getClubMeetingIndoorRace")({ eventId });
      if (!current) return;
      if (race.serverTimeMs < race.config.startAtMs) {
        setLoaded(undefined);
        cancelReload = afterDelay(race.config.startAtMs - race.serverTimeMs, () => setAttempt(value => value + 1));
        return;
      }
      // 이름을 못 읽어도 순위와 기록은 보여 준다.
      const profiles = await getPublicUserProfiles(race.entries.map(entry => entry.userId), services.firestore, services)
        .catch(error => {
          logClientError("MeetingRaceResults.names", new Error("Race rider names failed"), { code: firebaseDiagnosticCode(error) }, services, viewer);
          return new Map<string, { nickname: string }>();
        });
      if (current) setLoaded(previous => ({ services, eventId, race, names: new Map([
        // 다시 읽다가 이름 조회만 실패해도 이미 보이던 이름은 남긴다.
        ...(previous?.services === services && previous.eventId === eventId ? previous.names : []),
        ...[...profiles].map(([id, profile]) => [id, profile.nickname] as const),
      ]) }));
    }
    void load().catch(error => {
      const code = firebaseDiagnosticCode(error);
      if (!current) return;
      // 조회 자격이 없거나 경기가 없으면 이전 이름·기록을 남기지 않는다.
      if (code === "functions/not-found" || code === "functions/permission-denied") setLoaded(undefined);
      // 경기를 설정하지 않은 모임은 정상이다.
      if (code === "functions/not-found") return;
      setFailedKey(requestKey);
      logClientError("MeetingRaceResults.load", new Error("Race result lookup failed"), { code }, services, viewer);
    }).finally(() => { if (current) setSettledKey(requestKey); });
    return () => { current = false; cancelReload?.(); };
  }, [eventId, refreshKey, requestKey, services]);

  const retry = () => setAttempt(value => value + 1);
  const failed = failedKey === requestKey;
  if (loaded?.services !== services || loaded.eventId !== eventId) return failed ? <ErrorState compact title={t("raceResults.loadFailed")} onRetry={retry} /> : null;
  const { race, names } = loaded;
  const entries = [...race.entries].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  const stateOf = (entry: RaceEntry) => entry.status === "DISQUALIFIED" ? "disqualified"
    : entry.rank == null ? (ended ? "notFinished" : "racing")
      // reviewRequired 는 판정 뒤에도 true 로 남으므로 확정을 먼저 본다.
      : entry.status === "CONFIRMED" ? "confirmed" : entry.reviewRequired ? "review" : "provisional";
  return <Card>
    <h2>{t("raceResults.title")}</h2>
    <Button variant="ghost" size="sm" touchHeight loading={settledKey !== requestKey} onClick={retry}>
      {t("clubMeetingPageCopy.refresh_results")}
    </Button>
    {failed && <p role="alert">{t("raceResults.loadFailed")}</p>}
    {entries.length === 0 ? <p>{t("raceResults.empty")}</p> : <ol aria-label={t("raceResults.title")}>
      {entries.map(entry => <li key={entry.userId}>
        {entry.rank != null && <>{t("raceResults.rank", { rank: entry.rank })}{" · "}</>}
        <strong>{names.get(entry.userId) || t("raceResults.unknownRider")}</strong>
        {entry.rank != null && entry.finishAtMs != null && <> · {formatActivityDuration((entry.finishAtMs - race.config.startAtMs) / 1000)}</>}
        {" · "}{t(`raceResults.${stateOf(entry)}`)}
      </li>)}
    </ol>}
  </Card>;
}
