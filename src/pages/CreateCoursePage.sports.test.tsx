import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { mockCallableInvocations, setCallableResult } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import courseKo from "../i18n/resources/ko/course.json";
import CreateCoursePage from "./CreateCoursePage";

vi.mock("../components/course/RouteBuilderMap", () => ({ default: () => <div>Builder map</div> }));
vi.mock("../components/RouteMap", () => ({ default: () => null }));
vi.mock("../components/ElevationChart", () => ({ default: () => null }));

const GPX = '<gpx><trk><trkseg><trkpt lat="37.5" lon="127"><ele>20</ele></trkpt><trkpt lat="37.51" lon="127.01"><ele>30</ele></trkpt></trkseg></trk></gpx>';

async function openGpxForm() {
  const view = renderWithProviders(<CreateCoursePage />, { authenticated: true, route: "/ko/course/create?mode=gpx" });
  await screen.findByRole("button", { name: "GPX 업로드" });
  fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [new File([GPX], "route.gpx", { type: "application/gpx+xml" })] } });
  const group = await screen.findByRole("radiogroup", { name: courseKo["edit.sports"] });
  fireEvent.change(screen.getByPlaceholderText(courseKo["form.courseNamePlaceholder"]), { target: { value: "강변 러닝 코스" } });
  return group;
}

function gpxCall() {
  return mockCallableInvocations.find((call) => call.name === "createCourseFromGpx")?.data as Record<string, unknown> | undefined;
}

describe("create course sport tag (#2230)", () => {
  it("기본은 '둘 다'이고 그대로 등록하면 sports: null(칸 없음)을 보낸다", async () => {
    setCallableResult("createCourseFromGpx", { data: { courseId: "new-1" } });
    const group = await openGpxForm();
    expect(within(group).getByRole("radio", { name: courseKo["edit.sports.both"] })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: courseKo["button.register"] }));
    await waitFor(() => expect(gpxCall()).toBeDefined());
    expect(gpxCall()).toMatchObject({ name: "강변 러닝 코스", sports: null });
  });

  it("'러닝만'을 고르면 sports: ['run'] 을 보낸다", async () => {
    setCallableResult("createCourseFromGpx", { data: { courseId: "new-2" } });
    const group = await openGpxForm();
    fireEvent.click(within(group).getByRole("radio", { name: courseKo["edit.sports.run"] }));
    fireEvent.click(screen.getByRole("button", { name: courseKo["button.register"] }));
    await waitFor(() => expect(gpxCall()).toBeDefined());
    expect(gpxCall()).toMatchObject({ sports: ["run"] });
  });
});
