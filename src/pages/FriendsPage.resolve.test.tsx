import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDocsFromServer } from "firebase/firestore";
import FriendsPage from "./FriendsPage";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import * as errorLogger from "../services/errorLogger";

// 경고·알림 문구 자체를 누르면 해소한다 — 「다시 시도」 버튼을 새로 두지 않는다.
describe("친구 화면 경고 문구를 누르면 해결로", () => {
  it("친구 정보 읽기 실패 문구를 누르면 해당 목록을 다시 읽고, 실패는 기록한다", async () => {
    const logged = vi.spyOn(errorLogger, "logClientError");
    const original = vi.mocked(getDocsFromServer).getMockImplementation()!;
    let friendReads = 0;
    vi.mocked(getDocsFromServer).mockImplementation((request) => {
      if ((request as unknown as { _collectionPath: string })._collectionPath === "friends/test-uid/users" && ++friendReads === 1) {
        return Promise.reject(new Error("offline"));
      }
      return original(request);
    });
    renderWithProviders(<FriendsPage />, { authenticated: true });
    const failure = await screen.findByRole("button", { name: "친구 정보를 읽지 못했어요. 다시 시도해주세요." });
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    expect(logged).toHaveBeenCalledWith("useFriends.list", expect.any(Error), expect.anything(), expect.objectContaining({ firestore: expect.anything() }));
    fireEvent.click(failure);
    await waitFor(() => expect(screen.queryByTestId("P3.error")).toBeNull());
    expect(friendReads).toBe(2);
    vi.mocked(getDocsFromServer).mockImplementation(original);
    logged.mockRestore();
  });

  it("친구 코드 복사 실패 알림은 사실대로 말한다(공유가 아니라 복사 실패도 포함)", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderWithProviders(<FriendsPage />, { authenticated: true, profile: { friendCode: "ABC123" } });
    await screen.findByText("ABC123");
    fireEvent.click(screen.getByRole("button", { name: "복사" }));
    expect(await screen.findByText("공유하거나 복사하지 못했어요")).toBeInTheDocument();
  });
});
