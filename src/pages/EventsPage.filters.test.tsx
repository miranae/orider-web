import { fireEvent, screen, within } from "@testing-library/react";
import { useLocation, useNavigationType } from "react-router-dom";
import { installEventDiscoveryFixture } from "../__tests__/fixtures/eventDiscovery";
import { mockCallableInvocations, setCollectionDocs } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import labels from "../i18n/resources/ko/event.json";
import EventsPage from "./EventsPage";

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address" data-navigation={useNavigationType()}>{pathname}{search}</output>;
}

function statusTab(name: string) {
  return within(screen.getByRole("tablist", { name: labels["filter.statusLabel"] })).getByRole("tab", { name });
}

beforeEach(() => {
  installEventDiscoveryFixture();
  vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 8).getTime());
  const matching = { status: "OPEN", type: "TOUR", visibility: "PUBLIC", startTime: new Date(2026, 11, 12).getTime(), region: "Seoul", difficulty: "BEGINNER" };
  setCollectionDocs("events", [
    { id: "matching", info: { ...matching, name: "Matching ride" } },
    { id: "status", info: { ...matching, name: "Finished ride", status: "FINISHED" } },
    { id: "type", info: { ...matching, name: "Granfondo ride", type: "GRANFONDO" } },
    { id: "region", info: { ...matching, name: "Busan ride", region: "Busan" } },
    { id: "date", info: { ...matching, name: "January ride", startTime: new Date(2027, 0, 2).getTime() } },
    { id: "difficulty", info: { ...matching, name: "Expert ride", difficulty: "EXPERT" } },
  ]);
});

afterEach(() => vi.restoreAllMocks());

it("restores all five filters from a changed address and keeps q through edits and reset", async () => {
  const view = renderWithProviders(<><EventsPage /><Address /></>, { route: "/ko/explore/events?q=unused" });
  await screen.findByText("January ride");
  fireEvent.click(statusTab(labels["status.open"]));
  fireEvent.click(screen.getByText(labels["filter.more"], { exact: false }));
  fireEvent.click(within(screen.getByTestId("E3-1")).getByRole("button", { name: labels["type.tour"] }));
  fireEvent.click(screen.getByRole("combobox", { name: labels["filter.region"] }));
  fireEvent.click(screen.getByRole("option", { name: "Seoul" }));
  fireEvent.click(screen.getByRole("button", { name: labels["filter.date.month"] }));
  fireEvent.click(screen.getByRole("combobox", { name: labels["filter.difficulty"] }));
  fireEvent.click(screen.getByRole("option", { name: labels["difficulty.beginner"] }));
  const address = screen.getByTestId("address");
  expect(address).toHaveAttribute("data-navigation", "PUSH");
  const route = address.textContent!;
  expect(route).toBe("/ko/explore/events?q=unused&status=OPEN&type=TOUR&region=Seoul&date=MONTH&difficulty=BEGINNER");
  view.unmount();

  renderWithProviders(<><EventsPage /><Address /></>, { route: route.toLowerCase() });
  expect(await screen.findByText("Matching ride")).toBeVisible();
  expect(screen.getByTestId("E3-1-2")).toHaveTextContent("1 / 6");
  expect(statusTab(labels["status.open"])).toHaveAttribute("aria-selected", "true");
  fireEvent.click(statusTab(labels["status.live"]));
  fireEvent.click(screen.getByRole("button", { name: labels["button.resetFilters"] }));
  expect(screen.getByTestId("address")).toHaveTextContent("/ko/explore/events?q=unused");
  expect(screen.getByTestId("E3-1-2")).toHaveTextContent("6 / 6");
  expect(mockCallableInvocations.filter(call => call.name === "listVisibleEventEnvelopes").map(call => call.data))
    .toEqual(Array.from({ length: 2 }, () => expect.not.objectContaining({ q: expect.anything() })));
});

it("replaces the embedded history entry and preserves the tab selector and q", async () => {
  renderWithProviders(
    <EmbeddedNavigationContext.Provider value={vi.fn()}><EventsPage /><Address /></EmbeddedNavigationContext.Provider>,
    { route: "/ko/embed/explore?hubPage=events&q=unused" },
  );
  await screen.findByText("Matching ride");
  fireEvent.click(statusTab(labels["status.finished"]));
  const address = screen.getByTestId("address");
  expect(address).toHaveAttribute("data-navigation", "REPLACE");
  expect(address).toHaveTextContent("/ko/embed/explore?hubPage=events&q=unused&status=FINISHED");
});

it("keeps the latest same-page search when the menu updates history before the router renders", async () => {
  const previous = window.location.href;
  const previousState: unknown = window.history.state;
  window.history.replaceState(null, "", "/ko/explore/events");
  const view = renderWithProviders(<><EventsPage /><Address /></>, { route: "/ko/explore/events" });
  try {
    await screen.findByText("Matching ride");
    window.history.replaceState(window.history.state, "", "/ko/explore/events?q=latest");
    fireEvent.click(statusTab(labels["status.live"]));
    expect(screen.getByTestId("address")).toHaveTextContent("/ko/explore/events?q=latest&status=LIVE");
  } finally {
    view.unmount();
    window.history.replaceState(previousState, "", previous);
  }
});
