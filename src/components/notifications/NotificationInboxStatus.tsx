import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Button, IconButton, Stack, Text, cn } from "../../theme/components";

// 목록 위: 첫 불러오기·빈 상태·실패만. 30초 백그라운드 갱신 중엔 목록을 그대로 두고 문구를 띄우지 않는다.
// 빈 페이지라도 커서가 남아 있으면(숨긴 행만 읽은 경우) "알림 없음" 대신 아래 더 보기만 둔다.
export function NotificationInboxStatus({ loading, failed, empty, onRetry, hasMore = false, deleteFailed = false }: {
  empty: boolean; loading: boolean; failed: boolean; onRetry: () => void; hasMore?: boolean; deleteFailed?: boolean;
}) {
  const { t } = useTranslation("common");
  const showEmpty = empty && !loading && !failed && !hasMore;
  const showLoading = empty && loading;
  if (!showEmpty && !showLoading && !failed && !deleteFailed) return null;
  return <div style={{ padding: "var(--space-4)", textAlign: showEmpty || showLoading ? "center" : undefined }}>
    <Stack gap="var(--space-2)">
      {showEmpty && <Text tone="tertiary">{t("label.noNotifications")}</Text>}
      {showLoading && <Text role="status" tone="tertiary">{t("notif.loading")}</Text>}
      {deleteFailed && <Text role="alert">{t("notif.deleteFailed")}</Text>}
      {failed && <><Text role="alert">{t("notif.failed")}</Text><Stack direction="row" wrap><Button size="sm" variant="outline" onClick={onRetry}>{t("notif.retry")}</Button></Stack></>}
    </Stack>
  </div>;
}

// 목록 아래: 이전 알림 더 보기
export function NotificationInboxMore({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
  const { t } = useTranslation("common");
  if (!hasMore) return null;
  return <div style={{ padding: "var(--space-2) var(--space-4)" }}>
    <Button size="sm" variant="ghost" disabled={loading} onClick={onMore}>{t("notif.more")}</Button>
  </div>;
}

// 행 끝 삭제 버튼. revealOnHover 이면 데스크톱에서 행에 마우스를 올리거나 포커스할 때만 보인다
// (터치 기기는 항상 보인다). 감싸는 행에 Tailwind `group` 이 있어야 한다.
export function NotificationDeleteButton({ onDelete, revealOnHover = false }: { onDelete: () => void; revealOnHover?: boolean }) {
  const { t } = useTranslation("common");
  return <IconButton data-testid="notification_delete" aria-label={t("notif.delete")} variant="ghost" size="sm"
    icon={<Trash2 />} onClick={onDelete}
    className={cn("shrink-0", revealOnHover && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100")} />;
}
