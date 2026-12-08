import { useTranslation } from "react-i18next";
import { segmentMetric } from "../../features/segments/segmentMetric";
import { useSegmentSearch } from "../../hooks/useSegmentSearch";
import { LocalizedLink } from "../LocalizedLink";
import { Button, Text } from "../../theme/components";

export default function CourseSegmentSearch({ query }: { query: string }) {
  const { t } = useTranslation("common");
  const { error, loading, loadingMore, items, hasMore, retry, loadMore } = useSegmentSearch(query);
  return <section className="p-3 space-y-2">
    <Text as="h2" variant="subtitle">{t("nav.segments")}</Text>
    {error != null && <div role="alert"><Text>{t("course:segmentSearch.loadFailed")}</Text><Button size="sm" variant="secondary" onClick={hasMore ? loadMore : retry}>{t("course:segmentSearch.retry")}</Button></div>}
    {loading && <Text role="status">{t("course:segmentSearch.loading")}</Text>}
    {items.map(({ id, name, distance, averageGrade }) => <LocalizedLink data-testid="E1-1-2" className="block" key={id} to={`/segment/${id}`}><Text>{name} · {segmentMetric(distance, 1, 1000)} km · {segmentMetric(typeof averageGrade === "number" ? averageGrade : undefined, 1)}%</Text></LocalizedLink>)}
    {hasMore && error == null && <Button size="sm" variant="secondary" loading={loadingMore} onClick={loadMore}>{t("button.more")}</Button>}
    <LocalizedLink data-testid="E1-1-3" to={`/explore/segments?q=${encodeURIComponent(query)}`}>{t("discover.viewAll")}</LocalizedLink>
  </section>;
}
