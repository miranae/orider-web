import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setCallableImplementation, setCollectionDocs } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import GoalSetupPage from "./GoalSetupPage";

const course = { name: "불러온 코스", distance: 10000, elevationGain: 100, regions: [], creatorId: "someone", deletedAt: null, hidden: false, likeCount: 1 };

describe("GoalSetupPage course search", () => {
  it("finds a course that is not loaded yet and keeps it selected after the search is cleared", async () => {
    setCollectionDocs("courses", [{ id: "loaded", ...course }]);
    const request = vi.fn(async () => ({ data: { rows: [{ id: "remote", data: { ...course, name: "남산 업힐" } }], nextCursor: null } }));
    setCallableImplementation("listPublicCourses", request);
    const { container } = renderWithProviders(<GoalSetupPage />, { authenticated: true, route: "/ko/goal-setup?sport=bike" });
    // 화면 전체를 findByRole 로 훑으면 게이트 부하에서 5초를 넘겨, 요소를 바로 찾고 역할은 그 요소에서 확인한다.
    const input = await waitFor(() => {
      const found = container.querySelector('input[type="search"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(input).toHaveRole("searchbox");
    const courseButton = (name: RegExp) => screen.getByText(name).closest("button")!;

    fireEvent.change(input, { target: { value: "남산" } });
    expect(screen.queryByText(/검색 결과가 없습니다/)).not.toBeInTheDocument();
    await screen.findByText(/남산 업힐/);
    fireEvent.click(courseButton(/남산 업힐/));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ keyword: "남산" }));

    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => expect(courseButton(/불러온 코스/)).toBeInTheDocument());
    expect(courseButton(/남산 업힐/)).toBeInTheDocument();
    expect(screen.getByText("다음 →").closest("button")).toBeEnabled();
  });

  it("reports a failed search and finds the course on retry", async () => {
    setCollectionDocs("courses", [{ id: "loaded", ...course }]);
    const request = vi.fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue({ data: { rows: [{ id: "remote", data: { ...course, name: "남산 업힐" } }], nextCursor: null } });
    setCallableImplementation("listPublicCourses", request);
    renderWithProviders(<GoalSetupPage />, { authenticated: true, route: "/ko/goal-setup?sport=bike" });

    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "남산" } });
    fireEvent.click(await screen.findByRole("button", { name: "다시 시도" }));

    expect(await screen.findByRole("button", { name: /남산 업힐/ })).toBeInTheDocument();
  });

  it("finds my private course by the middle of a word even when it is not loaded", async () => {
    setCollectionDocs("courses", [{ id: "loaded", ...course }]);
    setCallableImplementation("listPublicCourses", async () => ({ data: { rows: [], nextCursor: null } }));
    renderWithProviders(<GoalSetupPage />, { authenticated: true, route: "/ko/goal-setup?sport=bike" });
    const input = await screen.findByRole("searchbox");
    setCollectionDocs("courses", [{ id: "private", ...course, name: "우리동네순환길", creatorId: "test-uid", visibility: "private" }]);

    fireEvent.change(input, { target: { value: "순환" } });

    expect(await screen.findByRole("button", { name: /우리동네순환길/ })).toBeInTheDocument();
  });
});
