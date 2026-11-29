import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Notification } from "@shared/types";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import TopNav from "./TopNav";

const item = { id: "n1", type: "kudos", fromUserId: "f1", fromNickname: "조용우", fromProfileImage: null, activityId: "a1", segmentId: null,
  message: "조용우님이 응원했습니다.", read: false, createdAt: Date.now() } as Notification;

it("데스크톱 알림 행은 호버·포커스 때 삭제 버튼을 보이고, 누르면 드롭다운을 닫지 않고 그 알림만 삭제한다", async () => {
  const user = userEvent.setup();
  const onDelete = vi.fn(); const onClick = vi.fn();
  renderWithProviders(<TopNav active={null} notifications={[item]} onNotificationClick={onClick} onNotificationDelete={onDelete} />, { authenticated: true });
  const bells = await screen.findAllByRole("button", { name: "알림" });
  await user.click(bells[bells.length - 1]);
  const button = screen.getByTestId("notification_delete");
  expect(button).toHaveAccessibleName("알림 삭제");
  expect(button).toHaveClass("opacity-0", "group-hover:opacity-100", "group-focus-within:opacity-100");
  expect(button.closest(".group")).not.toBeNull();
  await user.click(button);
  expect(onDelete).toHaveBeenCalledWith(item);
  expect(onClick).not.toHaveBeenCalled();
  expect(screen.getByText("조용우님이 응원했습니다.")).toBeInTheDocument();
});
