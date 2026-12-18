import { fireEvent, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { setCallableImplementation } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import CourseSegmentSearch from "./CourseSegmentSearch";

describe("CourseSegmentSearch", () => {
  it("retries a failed search with the same keyword", async () => {
    const search = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      data: { items: [{ id: "segment-1", name: "Seoul climb", distance: 1000, averageGrade: 3 }], cursor: null, hasMore: false },
    });
    setCallableImplementation("getPublicSegmentMetadata", search);
    renderWithProviders(<StrictMode><CourseSegmentSearch query="Seoul climb" /></StrictMode>);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(search).toHaveBeenCalledExactlyOnceWith({ mode: "search", keyword: "seoul" });
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByRole("link", { name: /Seoul climb/ })).toHaveAttribute("href", "/ko/segment/segment-1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1]).toEqual(search.mock.calls[0]);
  });
});
