import { fireEvent, screen, waitFor } from "@testing-library/react";
import { setCallableImplementation, setDocData } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import courseKo from "../i18n/resources/ko/course.json";
import CreateCoursePage from "./CreateCoursePage";
vi.mock("../components/course/RouteBuilderMap", () => ({ default: () => <div>Builder map</div> }));
vi.mock("../components/RouteMap", () => ({
  default: ({ highlightRange }: { highlightRange?: { startIndex: number; endIndex: number } }) =>
    highlightRange ? <output aria-label="Map range">{highlightRange.startIndex}–{highlightRange.endIndex}</output> : null,
}));
vi.mock("../components/ElevationChart", () => ({ default: () => null }));

it("leads the 'select an activity first' message to my activity list without adding a button", async () => {
  renderWithProviders(<CreateCoursePage />, { authenticated: true, route: "/ko/course/create?mode=section" });
  const link = await screen.findByRole("link", { name: "활동을 선택한 후 코스를 만들 수 있습니다." });
  expect(link).toHaveAttribute("href", "/ko/athlete/me/activities");
});

it("reloads activity streams when the load-failure message is tapped, but keeps 'no GPS' as plain text", async () => {
  setDocData("activities/ride-1", { userId: "test-uid", description: "코스 활동", startTime: 1700000000000 });
  let calls = 0;
  setCallableImplementation("getActivityStreamsForSegment", () => {
    calls += 1;
    if (calls === 1) throw new Error("offline");
    return { data: { latlng: [] } };
  });
  renderWithProviders(<CreateCoursePage />, { authenticated: true, route: "/ko/course/create?activityId=ride-1" });
  const failure = await screen.findByText("스트림 로드 실패: offline");
  expect(failure.closest("button")).not.toBeNull();
  fireEvent.click(failure);
  await waitFor(() => expect(calls).toBe(2));
  const noGps = await screen.findByText("이 활동에 GPS 데이터가 없습니다");
  expect(noGps.closest("button")).toBeNull();
});

it("keeps the saved course range when arrow keys are used in the sport picker", async () => {
  setDocData("activities/ride-1", { userId: "test-uid", description: "코스 활동", startTime: 1700000000000 });
  setCallableImplementation("getActivityStreamsForSegment", () => ({
    data: {
      latlng: [[37.5, 127], [37.51, 127.01], [37.52, 127.02]],
      distance: [0, 1000, 2000],
      altitude: [20, 30, 40],
      time: [0, 120, 240],
    },
  }));
  renderWithProviders(<CreateCoursePage />, { authenticated: true, route: "/ko/course/create?mode=section&activityId=ride-1" });
  const sport = await screen.findByRole("combobox", { name: courseKo["edit.sports"] });
  const range = screen.getByRole("status", { name: "Map range" });
  expect(range).toHaveTextContent("0–2");
  // The range shortcut attaches to window in a passive effect after the streams render; under load
  // findByRole can resolve before that effect runs. Each press either moves the start once or is
  // dropped before the listener exists, so retry until it is live, then check the picker keys.
  await waitFor(() => {
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(range).toHaveTextContent("1–2");
  });
  fireEvent.keyDown(sport, { key: "ArrowRight" });
  fireEvent.keyDown(sport, { key: "ArrowLeft", shiftKey: true });
  expect(range).toHaveTextContent("1–2");
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(range).toHaveTextContent("0–2");
});
