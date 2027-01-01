import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { getPublicUserProfiles } from "../../services/publicProfiles";
import { Card } from "../../theme/components";
import { formatActivityDuration } from "../../utils/activitySummaryFormat";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";

type RaceEntry = { userId: string; status?: string; rank: number | null; finishAtMs?: number; reviewRequired?: boolean };
type Race = { config: { startAtMs: number }; serverTimeMs: number; entries: RaceEntry[] };

/** 실내 모임 경기의 순위·기록. 경기가 없거나 출발 전이면 아무것도 그리지 않는다. */
export default function MeetingRaceResults({ eventId, ended, refreshKey }: { eventId: string; ended: boolean; refreshKey: string }) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const [loaded, setLoaded] = useState<{ eventId: string; race: Race; names: Map<string, string> }>();
  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    async function load() {
      const { data: race } = await httpsCallable<{ eventId: string }, Race>(services.functions, "getClubMeetingIndoorRace")({ eventId });
      if (!current || race.serverTimeMs < race.config.startAtMs) return;
      // 이름을 못 읽어도 순위와 기록은 보여 준다.
      const profiles = await getPublicUserProfiles(race.entries.map(entry => entry.userId), services.firestore, services)
        .catch(error => {
          logClientError("MeetingRaceResults.names", new Error("Race rider names failed"), { code: firebaseDiagnosticCode(error) }, services, viewer);
          return new Map<string, { nickname: string }>();
        });
      if (current) setLoaded({ eventId, race, names: new Map([...profiles].map(([id, profile]) => [id, profile.nickname])) });
    }
    void load().catch(error => {
      const code = firebaseDiagnosticCode(error);
      // 경기를 설정하지 않은 모임은 정상이다.
      if (current && code !== "functions/not-found") logClientError("MeetingRaceResults.load", new Error("Race result lookup failed"), { code }, services, viewer);
    });
    return () => { current = false; };
  }, [eventId, refreshKey, services]);

  if (loaded?.eventId !== eventId) return null;
  const { race, names } = loaded;
  const entries = [...race.entries].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  const stateOf = (entry: RaceEntry) => entry.status === "DISQUALIFIED" ? "disqualified"
    : entry.rank == null ? (ended ? "notFinished" : "racing")
      : entry.reviewRequired ? "review" : entry.status === "CONFIRMED" ? "confirmed" : "provisional";
  return <Card>
    <h2>{t("raceResults.title")}</h2>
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
