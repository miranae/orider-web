import { useTranslation } from "react-i18next";
import { Alert, Button, Text } from "../../theme/components";
import type { useCourseSearch } from "./useCourseSearch";

/** 코스 선택 목록의 검색 상태 — 검색 중·실패(재시도)·결과 없음을 섞지 않는다. */
export default function CourseSearchStatus({ search, query }: { search: ReturnType<typeof useCourseSearch>; query: string }) {
  const { t } = useTranslation("common");
  if (search.searching) return <Text as="p" role="status" variant="bodySmall" tone="secondary">{t("courseSearch.searching")}</Text>;
  if (search.failed) return <Alert variant="warning" title={t("courseSearch.failed")}>
    <Button size="sm" type="button" variant="outline" onClick={() => search.retry()}>{t("button.retry")}</Button>
  </Alert>;
  if (search.active && search.results.length === 0) return <Text as="p" role="status" variant="bodySmall" tone="secondary">{t("courseSearch.empty", { query: query.trim() })}</Text>;
  return null;
}
