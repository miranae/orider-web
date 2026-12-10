import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { mockCallableInvocations, setCallableResult, setDocData } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import courseKo from "../../i18n/resources/ko/course.json";
import CourseEditPage from "./CourseEditPage";

vi.mock("react-router-dom", async importOriginal => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  useParams: () => ({ courseId: "course-1" }),
}));

describe("course edit sport tag (#2230)", () => {
  it("저장된 '자전거만'을 고른 상태로 열고, '둘 다'로 바꿔 저장하면 sports: null 을 보낸다", async () => {
    setDocData("courses/course-1", { name: "남한강 자전거길", description: "", creatorId: "test-uid", distance: 42000, elevationGain: 320, surface: "paved", sports: ["bike"] });
    setCallableResult("updateMyCourse", { data: { ok: true } });
    renderWithProviders(<CourseEditPage />, { route: "/ko/course/course-1/edit", authenticated: true });

    const group = await screen.findByRole("radiogroup", { name: courseKo["edit.sports"] });
    expect(within(group).getByRole("radio", { name: courseKo["edit.sports.bike"] })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(within(group).getByRole("radio", { name: courseKo["edit.sports.both"] }));
    fireEvent.click(screen.getByRole("button", { name: courseKo["edit.saveChanges"] }));

    await waitFor(() => expect(mockCallableInvocations.some((call) => call.name === "updateMyCourse")).toBe(true));
    expect(mockCallableInvocations.find((call) => call.name === "updateMyCourse")?.data).toMatchObject({ courseId: "course-1", sports: null, surface: "paved" });
  });

  it("태그가 없는 코스는 '둘 다'로 열린다", async () => {
    setDocData("courses/course-1", { name: "북한강 코스", description: "", creatorId: "test-uid", distance: 30000, elevationGain: 210 });
    renderWithProviders(<CourseEditPage />, { route: "/ko/course/course-1/edit", authenticated: true });
    const group = await screen.findByRole("radiogroup", { name: courseKo["edit.sports"] });
    expect(within(group).getByRole("radio", { name: courseKo["edit.sports.both"] })).toHaveAttribute("aria-checked", "true");
  });
});
