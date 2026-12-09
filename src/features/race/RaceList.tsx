import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, ExternalLink } from "lucide-react";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import TabNav from "../../components/TabNav";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { Button, Card, Chip, DropdownSelect, Text, type ChipVariant } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { localeTag } from "../../utils/localeDate";
import {
  fetchRaces, filterRaces, formatRaceDate, formatRaceDistance, raceProvince, sortRacesByDate,
  RACE_STATUS_TABS, type RaceItem, type RaceStatus, type RaceStatusTab,
} from "./raceApi";

export const RACE_STATUS_CHIP: Record<RaceStatus, ChipVariant> = {
  upcoming: "accent",
  open: "success",
  closing_soon: "warning",
  closed: "default",
  unknown: "default",
  ended: "default",
};

/** 다가오는 대회를 한 번 읽는다. 대회 구분과 "전체"의 미리 보기가 같은 결과를 쓴다. */
export function useRaces() {
  const services = useFirebaseServices();
  const [state, setState] = useState<{ races: RaceItem[]; loading: boolean; error: unknown }>({ races: [], loading: true, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    fetchRaces(services.functions)
      .then((races) => { if (!cancelled) setState({ races: sortRacesByDate(races), loading: false, error: null }); })
      .catch((error: unknown) => {
        if (cancelled) return;
        void logClientError("races.list", error, undefined, services);
        setState({ races: [], loading: false, error });
      });
    return () => { cancelled = true; };
  }, [services, attempt]);

  return { ...state, retry: () => setAttempt((value) => value + 1) };
}

export function RaceCard({ race }: { race: RaceItem }) {
  const { t } = useTranslation("event");
  const locale = localeTag();
  const dateLabel = formatRaceDate(race.startDate, locale)
    + (race.endDate ? ` – ${formatRaceDate(race.endDate, locale)}` : "");
  const where = [race.regions.join(" "), race.venue].filter(Boolean).join(" · ");
  const distances = race.distances
    .map((entry) => (entry.distanceKm === null ? entry.label : `${entry.label} ${formatRaceDistance(entry.distanceKm)}km`))
    .join(" · ");

  return (
    <Card data-testid="race-card" padding="card" className="race-card">
      <div className="race-card__chips">
        <Chip variant="default">{t("race.external")}</Chip>
        <Chip variant={RACE_STATUS_CHIP[race.status]} dot>{t(`race.status.${race.status}`)}</Chip>
        {race.sports.map((sport) => <Chip key={sport} variant="default">{t(`race.sport.${sport}`)}</Chip>)}
      </div>
      <Link to={`/race/${race.id}`} className="race-card__title">{race.name}</Link>
      <div className="race-card__meta">
        <time dateTime={race.startDate}>{dateLabel}</time>
        {where && <span>{where}</span>}
      </div>
      {distances && <div className="race-card__distances">{distances}</div>}
      {race.officialUrl && (
        <a className="race-card__official" href={race.officialUrl} target="_blank" rel="noopener noreferrer">
          {t("race.officialLink")}<ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
        </a>
      )}
    </Card>
  );
}

/** "전체" 구분 위쪽의 다가오는 대회 몇 개. 대회가 없으면 아무것도 그리지 않는다. */
export function RacePreview({ races, onShowAll, limit = 3 }: { races: RaceItem[]; onShowAll: () => void; limit?: number }) {
  const { t } = useTranslation("event");
  if (races.length === 0) return null;
  return (
    <section className="race-preview" aria-label={t("race.previewTitle")}>
      <div className="race-preview__head">
        <Text as="h2" variant="title">{t("race.previewTitle")}</Text>
        <Button size="sm" variant="secondary" onClick={onShowAll}>{t("race.showAll", { count: races.length })}</Button>
      </div>
      <div className="race-list">
        {races.slice(0, limit).map((race) => <RaceCard key={race.id} race={race} />)}
      </div>
    </section>
  );
}

/** "대회" 구분 — 대회 상태 탭과 시·도로 거르는 목록. */
export function RaceSection({ races, loading, error, onRetry }: { races: RaceItem[]; loading: boolean; error: unknown; onRetry: () => void }) {
  const { t } = useTranslation("event");
  const [status, setStatus] = useState<RaceStatusTab>("ALL");
  const [province, setProvince] = useState("ALL");
  const provinces = useMemo(
    () => Array.from(new Set(races.map(raceProvince).filter((p): p is string => !!p))).sort((a, b) => a.localeCompare(b, localeTag())),
    [races],
  );
  const filtered = useMemo(() => filterRaces(races, status, province), [races, status, province]);

  if (loading) return <LoadingSkeleton kind="list" count={4} />;
  if (error) return <ErrorState title={t("race.loadError")} onRetry={onRetry} />;

  return (
    <div className="race-section space-y-4">
      <Text as="p" variant="body" tone="secondary">{t("race.notice")}</Text>
      <div className="event-filter-toolbar">
        <div className="event-status-filters">
          <TabNav aria-label={t("filter.statusLabel")} activeTab={status}
            tabs={RACE_STATUS_TABS.map((tab) => ({ id: tab, label: tab === "ALL" ? t("race.status.all") : t(`race.status.${tab}`) }))}
            onChange={(id) => setStatus(id as RaceStatusTab)} />
        </div>
        {provinces.length > 1 && (
          <DropdownSelect label={t("race.regionLabel")} value={province} onChange={setProvince}
            options={[{ value: "ALL", label: t("race.allRegions") }, ...provinces.map((p) => ({ value: p, label: p }))]} />
        )}
        <div className="event-result-count">{filtered.length} / {races.length}</div>
      </div>
      {races.length === 0 ? (
        <EmptyState icon={<CalendarDays size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />} title={t("race.empty")} />
      ) : filtered.length === 0 ? (
        <EmptyState icon={<CalendarDays size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />} title={t("empty.noMatch")}
          actions={[{ label: t("button.resetFilters"), variant: "primary", onClick: () => { setStatus("ALL"); setProvince("ALL"); } }]} />
      ) : (
        <div className="race-list">
          {filtered.map((race) => <RaceCard key={race.id} race={race} />)}
        </div>
      )}
    </div>
  );
}
