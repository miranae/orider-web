import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import Avatar from "../../components/Avatar";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Alert, Button, Card, Chip } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { fetchRaceGoing, saveRaceGoing, type RaceGoingSummary } from "./raceGoing";
import type { RaceItem } from "./raceApi";

type Load = { summary: RaceGoingSummary | null; loading: boolean; error: boolean };
type RaceGoingCardProps = { race: Pick<RaceItem, "id" | "status" | "distances"> };

/**
 * 대회 상세의 "나가요" 카드. 대회 접수가 아니라 Orider 안의 표시다 — 접수는 공식 페이지에서 한다.
 * 이름은 친구·같은 클럽 사람만 서버가 보내 주고, 나머지는 수로만 보인다.
 */
export function RaceGoingCard({ race }: RaceGoingCardProps) {
  const { user, signIn } = useAuth();
  const uid = user?.uid ?? null;
  // 참가 정보와 진행 중인 요청의 화면 상태를 대회·계정에 묶는다.
  return <RaceGoingCardForViewer key={JSON.stringify([race.id, uid])} race={race} uid={uid} signIn={signIn} />;
}

function RaceGoingCardForViewer({ race, uid, signIn }: RaceGoingCardProps & {
  uid: string | null;
  signIn: () => Promise<void>;
}) {
  const { t } = useTranslation("event");
  const services = useFirebaseServices();
  const [load, setLoad] = useState<Load>({ summary: null, loading: true, error: false });
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const ended = race.status === "ended";
  const choices = race.distances.map((d) => d.label);

  useEffect(() => {
    let cancelled = false;
    setLoad((prev) => ({ ...prev, loading: true, error: false }));
    fetchRaceGoing(services.functions, race.id)
      .then((summary) => { if (!cancelled) setLoad({ summary, loading: false, error: false }); })
      .catch((error: unknown) => {
        if (cancelled) return;
        void logClientError("races.going.load", error, { raceId: race.id }, services);
        setLoad({ summary: null, loading: false, error: true });
      });
    return () => { cancelled = true; };
  }, [services, race.id, attempt]);

  async function save(going: boolean, distanceLabel: string | null) {
    setSaving(true);
    setSaveError(false);
    try {
      const summary = await saveRaceGoing(services.functions, race.id, going, distanceLabel);
      setLoad({ summary, loading: false, error: false });
      setPicking(false);
    } catch (error) {
      void logClientError("races.going.save", error, { raceId: race.id, going }, services);
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  function start() {
    if (!uid) {
      void signIn().catch(() => {});
      return;
    }
    if (choices.length > 1) {
      setPicked(load.summary?.mine?.distanceLabel ?? null);
      setPicking(true);
      return;
    }
    void save(true, choices[0] ?? null);
  }

  const summary = load.summary;
  const mine = summary?.mine ?? null;

  return (
    <Card padding="card" className="race-going" aria-labelledby="race-going-title">
      <div className="race-going__head">
        <h2 id="race-going-title" className="race-going__title">{t("race.going.title")}</h2>
        {summary && summary.total > 0 && (
          <span className="race-going__count">
            {t(ended ? "race.going.countEnded" : "race.going.count", { count: summary.total })}
          </span>
        )}
      </div>

      {load.loading && !summary && <p className="race-going__muted">{t("race.going.loading")}</p>}
      {load.error && (
        <div className="race-going__row">
          <span className="race-going__muted">{t("race.going.loadError")}</span>
          <Button variant="ghost" size="sm" onClick={() => setAttempt((n) => n + 1)}>{t("race.going.retry")}</Button>
        </div>
      )}

      {summary && summary.byDistance.length > 0 && (
        <div className="race-card__chips" aria-label={t("race.going.byDistanceLabel")}>
          {summary.byDistance.map((row) => (
            <Chip key={row.label} variant="default">{t("race.going.byDistance", { label: row.label, count: row.count })}</Chip>
          ))}
        </div>
      )}

      {summary && summary.total === 0 && !ended && <p className="race-going__muted">{t("race.going.empty")}</p>}

      {summary && mine && !picking && (
        <div className="race-going__mine">
          <span className="race-going__mine-label">
            <Check size={ICON_SIZE.sm} aria-hidden="true" />
            {ended
              ? (mine.distanceLabel ? t("race.going.mineEndedWith", { distance: mine.distanceLabel }) : t("race.going.mineEnded"))
              : (mine.distanceLabel ? t("race.going.mineWith", { distance: mine.distanceLabel }) : t("race.going.mine"))}
          </span>
          {!ended && <span className="race-going__actions">
            {choices.length > 1 && (
              <Button variant="ghost" size="sm" onClick={start} disabled={saving}>{t("race.going.change")}</Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => void save(false, null)} disabled={saving}>{t("race.going.undo")}</Button>
          </span>}
        </div>
      )}

      {summary && !ended && !mine && !picking && (
        <Button variant="primary" onClick={start} loading={saving} style={{ alignSelf: "flex-start" }}>
          {uid ? t("race.going.button") : t("race.going.signIn")}
        </Button>
      )}

      {picking && (
        <fieldset className="race-going__pick">
          <legend>{t("race.going.pickLegend")}</legend>
          <div className="race-card__chips">
            {choices.map((choice) => (
              <Chip key={choice} selectable selected={picked === choice} onClick={() => setPicked(choice)}>{choice}</Chip>
            ))}
          </div>
          <div className="race-going__actions">
            <Button variant="primary" size="sm" disabled={!picked} loading={saving} onClick={() => void save(true, picked)}>
              {t("race.going.confirm")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPicking(false)} disabled={saving}>{t("race.going.cancelPick")}</Button>
          </div>
          <p className="race-going__muted">{t("race.going.privacy")}</p>
        </fieldset>
      )}

      {saveError && <Alert variant="danger" role="alert">{t("race.going.saveError")}</Alert>}

      {summary && summary.people.length > 0 && (
        <ul className="race-going__people" aria-label={t("race.going.peopleLabel")}>
          {summary.people.map((person) => (
            <li key={person.uid} className="race-going__person">
              <Avatar name={person.displayName} imageUrl={person.photoUrl} userId={person.uid} size="sm" tapTarget={false} />
              <span className="race-going__name">{person.displayName}</span>
              {person.distanceLabel && <span className="race-going__muted">{person.distanceLabel}</span>}
              <Chip variant={person.relation === "friend" ? "accent" : "default"}>{t(`race.going.relation.${person.relation}`)}</Chip>
            </li>
          ))}
        </ul>
      )}
      {summary && summary.hiddenCount > 0 && (
        <p className="race-going__muted">{t("race.going.hidden", { count: summary.hiddenCount })}</p>
      )}

      {!ended && <p className="race-going__note">{t("race.going.note")}</p>}
    </Card>
  );
}
