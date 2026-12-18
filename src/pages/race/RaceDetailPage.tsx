import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Alert, Card, Chip, buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { localeTag } from "../../utils/localeDate";
import { fetchRace, formatRaceDate, formatRaceDistance, type RaceItem } from "../../features/race/raceApi";
import { RACE_STATUS_CHIP } from "../../features/race/RaceList";
import { RaceGoingCard } from "../../features/race/RaceGoingCard";
import "../../features/race/RaceList.css";

const LONG_DATE: Intl.DateTimeFormatOptions = { year: "numeric", month: "long", day: "numeric", weekday: "short" };

function registrationLabel(date: string | null, time: string | null, locale: string): string | null {
  if (!date) return null;
  return formatRaceDate(date, locale, LONG_DATE) + (time ? ` ${time}` : "");
}

/** 외부 대회 상세(#2203). 상태는 서버가 계산해 준 값을 그대로 쓴다. */
export default function RaceDetailPage() {
  const { raceId } = useParams<{ raceId: string }>();
  const { t } = useTranslation("event");
  const services = useFirebaseServices();
  const [state, setState] = useState<{ race: RaceItem | null; loading: boolean; error: unknown; notFound: boolean }>({
    race: null, loading: true, error: null, notFound: false,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!raceId) return;
    let cancelled = false;
    setState({ race: null, loading: true, error: null, notFound: false });
    fetchRace(services.functions, raceId)
      .then((race) => { if (!cancelled) setState({ race, loading: false, error: null, notFound: race === null }); })
      .catch((error: unknown) => {
        if (cancelled) return;
        const code = (error as { code?: string } | null)?.code;
        if (code === "functions/not-found" || code === "not-found") {
          setState({ race: null, loading: false, error: null, notFound: true });
          return;
        }
        void logClientError("races.detail", error, { raceId }, services);
        setState({ race: null, loading: false, error, notFound: false });
      });
    return () => { cancelled = true; };
  }, [services, raceId, attempt]);

  if (state.loading) return <div className="py-4"><LoadingSkeleton kind="list" count={3} /></div>;
  if (state.error) return <ErrorState title={t("race.loadError")} onRetry={() => setAttempt((value) => value + 1)} />;
  if (state.notFound || !state.race) {
    return <EmptyState title={t("race.notFound")} actions={[{ label: t("race.backToList"), variant: "primary", href: "/explore/events" }]} />;
  }

  const race = state.race;
  const locale = localeTag();
  const dateLabel = formatRaceDate(race.startDate, locale, LONG_DATE)
    + (race.endDate ? ` – ${formatRaceDate(race.endDate, locale, LONG_DATE)}` : "");
  const open = registrationLabel(race.registrationOpenDate, race.registrationOpenTime, locale);
  const close = registrationLabel(race.registrationCloseDate, race.registrationCloseTime, locale);
  const facts: Array<[string, string]> = [
    [t("race.field.date"), dateLabel],
    [t("race.field.region"), [race.regions.join(" "), race.venue].filter(Boolean).join(" · ")],
    [t("race.field.distances"), race.distances.map((e) => (e.distanceKm === null ? e.label : `${e.label} ${formatRaceDistance(e.distanceKm)}km`)).join(" · ")],
    [t("race.field.registration"), open || close ? `${open ?? "?"} – ${close ?? "?"}` : t("race.status.unknown")],
    [t("race.field.lastVerified"), race.lastVerifiedAt === null
      ? ""
      : new Date(race.lastVerifiedAt).toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Seoul" })],
  ];

  return (
    <div className="race-detail">
      <Link to="/explore/events" className="text-[length:var(--fs-sm)]" style={{ color: "var(--ink-2)" }}>← {t("race.backToList")}</Link>
      <PageHeader title={race.name} subtitle={t("race.external")} />
      <div className="race-card__chips">
        <Chip variant={RACE_STATUS_CHIP[race.status]} dot>{t(`race.status.${race.status}`)}</Chip>
        {race.sports.map((sport) => <Chip key={sport} variant="default">{t(`race.sport.${sport}`)}</Chip>)}
      </div>
      <Card padding="card">
        <dl className="race-detail__facts">
          {facts.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} style={{ display: "contents" }}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Alert variant="warning" role="note">{t("race.verifyNotice")}</Alert>
      {race.officialUrl && (
        <a className={buttonClass({ variant: "primary" })} href={race.officialUrl} target="_blank" rel="noopener noreferrer" style={{ alignSelf: "flex-start" }}>
          {t("race.officialLink")} <ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
        </a>
      )}
      <RaceGoingCard race={race} />
    </div>
  );
}
