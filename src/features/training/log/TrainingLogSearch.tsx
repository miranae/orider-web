import { Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LocalizedLink } from "../../../components/LocalizedLink";
import { ErrorState } from "../../../components/redesign";
import { useEmbeddedMode } from "../../../embedded/EmbeddedNavigationContext";
import { useLocalizedNavigate } from "../../../hooks/useLocalizedNavigate";
import { Button, Input, List, ListRow, Spinner, Stack, Text, listActionClass } from "../../../theme/components";
import { ICON_SIZE } from "../../../theme/tokens/icon";
import type { TrainingLogSearch } from "./useTrainingLogSearch";

export function TrainingLogSearchField({ search }: { search: TrainingLogSearch }) {
  const { t } = useTranslation("activity");
  return <Input
    data-testid="P1-1-2"
    type="text"
    role="searchbox"
    enterKeyHint="search"
    value={search.value}
    onChange={event => search.change(event.target.value)}
    {...search.compositionProps}
    aria-label={t("mobileLog.searchPlaceholder")}
    placeholder={t("mobileLog.searchPlaceholder")}
    leadingIcon={<Search size={ICON_SIZE.sm} />}
    endAction={search.value ? <Button variant="ghost" size="sm" iconOnly aria-label={t("mobileLog.clearSearch")}
      onClick={() => search.change("")}><X size={ICON_SIZE.sm} aria-hidden="true" /></Button> : undefined}
  />;
}

export function TrainingLogSearchResults({ search }: { search: TrainingLogSearch }) {
  const { t, i18n } = useTranslation("activity");
  const embedded = useEmbeddedMode();
  const navigate = useLocalizedNavigate();
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "Asia/Seoul" });
  return <section data-testid="P1-4" aria-label={t("mobileLog.searchResults")}>
    <Stack gap="var(--space-3)">
      {search.rows.length > 0 && <List>
        {search.rows.map(activity => {
          const path = `/activity/${encodeURIComponent(activity.id)}`;
          return <li key={activity.id}>
            <LocalizedLink to={path} className={listActionClass()} onClick={embedded ? event => {
              if (event.defaultPrevented) return;
              event.preventDefault();
              navigate(path);
            } : undefined}>
              <ListRow title={activity.description} meta={dateFormat.format(activity.startTime)} chevron />
            </LocalizedLink>
          </li>;
        })}
      </List>}
      {search.error && <ErrorState compact title={t("common:error.title")} onRetry={search.retry} />}
      {search.pending && <span role="status" aria-label={t("common:button.loading")}><Spinner size="sm" /></span>}
      {!search.rows.length && !search.pending && !search.error && !search.hasMore &&
        <Text as="p" variant="bodySmall" role="status">{t("common:empty.noResults")}</Text>}
      {search.hasMore && !search.error && <div>
        <Button size="sm" variant="secondary" disabled={search.pending} onClick={search.loadMore}>{t("common:button.more")}</Button>
      </div>}
    </Stack>
  </section>;
}
