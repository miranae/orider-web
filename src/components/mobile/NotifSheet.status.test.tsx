import { cleanup, screen } from "@testing-library/react";
import type { Notification } from "@shared/types";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import NotifSheet from "./NotifSheet";
import { NotificationInboxMore, NotificationInboxStatus } from "../notifications/NotificationInboxStatus";

const item = { id: "n1", type: "friend_accept", fromUserId: "f1", fromNickname: "조용우", message: "조용우님과 친구가 되었습니다.", read: false, createdAt: Date.now() } as unknown as Notification;

function sheet(state: { items: Notification[]; loading: boolean; failed?: boolean; hasMore?: boolean }) {
  return renderWithProviders(<NotifSheet open onClose={() => undefined} onMarkAllRead={() => undefined} onNotificationClick={() => undefined}
    notifications={state.items}
    notificationStatus={<NotificationInboxStatus empty={!state.items.length} loading={state.loading} failed={state.failed ?? false} hasMore={state.hasMore} onRetry={() => undefined} />}
    notificationFooter={<NotificationInboxMore hasMore={state.hasMore ?? false} loading={state.loading} onMore={() => undefined} />} />);
}

it("목록이 있으면 갱신 중 문구·안내문 없이 목록을 보여주고, 이전 알림 더 보기는 목록 뒤에 둔다", () => {
  sheet({ items: [item], loading: true, hasMore: true });
  expect(screen.queryByText("알림을 확인하고 있어요.")).not.toBeInTheDocument();
  expect(screen.queryByText(/20개씩/)).not.toBeInTheDocument();
  const row = screen.getByText("조용우님과 친구가 되었습니다.");
  const more = screen.getByRole("button", { name: "이전 알림 더 보기" });
  expect(row.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("처음 불러오는 중에만 확인 중 문구를, 비어 있으면 알림 없음 문구를 보여준다", () => {
  const view = sheet({ items: [], loading: true });
  expect(screen.getByRole("status")).toHaveTextContent("알림을 확인하고 있어요.");
  view.unmount();
  sheet({ items: [], loading: false });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByText("알림이 없습니다")).toBeInTheDocument();
});

it("행마다 알림 삭제 버튼이 있고, 누르면 행 이동 없이 그 알림만 삭제를 요청한다", async () => {
  const onDelete = vi.fn(); const onClick = vi.fn();
  renderWithProviders(<NotifSheet open onClose={() => undefined} onMarkAllRead={() => undefined} onNotificationClick={onClick}
    onNotificationDelete={onDelete} notifications={[item]} />);
  const button = screen.getByTestId("notification_delete");
  expect(button).toHaveAccessibleName("알림 삭제");
  // 모바일 폭에서는 호버 없이도 보인다.
  expect(button.className).not.toContain("opacity-0");
  button.click();
  expect(onDelete).toHaveBeenCalledWith(item);
  expect(onClick).not.toHaveBeenCalled();
});

it("삭제 실패 문구는 조회 실패와 따로 보이고, 빈 페이지라도 커서가 남으면 알림 없음 대신 더 보기를 둔다", () => {
  renderWithProviders(<NotificationInboxStatus empty={false} loading={false} failed={false} deleteFailed onRetry={() => undefined} />);
  expect(screen.getByRole("alert")).toHaveTextContent("알림을 삭제하지 못했어요. 잠시 후 다시 시도해주세요.");
  expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
  cleanup();
  sheet({ items: [], loading: false, hasMore: true });
  expect(screen.queryByText("알림이 없습니다")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "이전 알림 더 보기" })).toBeInTheDocument();
});
