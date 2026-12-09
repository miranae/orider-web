import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation, useNavigationType } from "react-router-dom";
import { installEventDiscoveryFixture } from "../__tests__/fixtures/eventDiscovery";
import { mockCallableInvocations, setCollectionDocs } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import labels from "../i18n/resources/ko/event.json";
import { track } from "../services/analytics";
import { setCallableImplementation } from "../__tests__/mocks/firebase";
import EventsPage from "./EventsPage";

vi.mock("../services/analytics", () => ({ track: vi.fn(), trackEmbedded: vi.fn().mockResolvedValue(undefined) }));

const eventRequests = () => mockCallableInvocations.filter(call => call.name === "listVisibleEventEnvelopes").map(call => call.data);

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address" data-navigation={useNavigationType()}>{pathname}{search}</output>;
}

function statusTab(name: string) {
  return within(screen.getByRole("tablist", { name: labels["filter.statusLabel"] })).getByRole("tab", { name });
}

beforeEach(() => {
  vi.mocked(track).mockClear();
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
  const view = renderWithProviders(<><EventsPage /><Address /></>, { route: "/ko/explore/events?q=ride" });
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
  expect(route).toBe("/ko/explore/events?q=ride&status=OPEN&type=TOUR&region=Seoul&date=MONTH&difficulty=BEGINNER");
  view.unmount();

  renderWithProviders(<><EventsPage /><Address /></>, { route: route.toLowerCase() });
  expect(await screen.findByText("Matching ride")).toBeVisible();
  expect(screen.getByTestId("E3-1-2")).toHaveTextContent("1 / 6");
  expect(statusTab(labels["status.open"])).toHaveAttribute("aria-selected", "true");
  fireEvent.click(statusTab(labels["status.live"]));
  fireEvent.click(screen.getByRole("button", { name: labels["button.resetFilters"] }));
  expect(screen.getByTestId("address")).toHaveTextContent("/ko/explore/events?q=ride");
  expect(screen.getByTestId("E3-1-2")).toHaveTextContent("6 / 6");
  expect(eventRequests()).toEqual(Array.from({ length: 2 }, () => ({ publicOnly: true, statuses: ["OPEN", "LIVE", "FINISHED"], limit: 250, keyword: "ride" })));
});

it("replaces the embedded history entry and preserves the tab selector and q", async () => {
  renderWithProviders(
    <EmbeddedNavigationContext.Provider value={vi.fn()}><EventsPage /><Address /></EmbeddedNavigationContext.Provider>,
    { route: "/ko/embed/explore?hubPage=events&q=ride" },
  );
  await screen.findByText("Matching ride");
  fireEvent.click(statusTab(labels["status.finished"]));
  const address = screen.getByTestId("address");
  expect(address).toHaveAttribute("data-navigation", "REPLACE");
  expect(address).toHaveTextContent("/ko/embed/explore?hubPage=events&q=ride&status=FINISHED");
});

it("restores URL search and sends only submitted first words while requiring all remaining prefixes", async () => {
  const person = userEvent.setup();
  renderWithProviders(<><EventsPage /><Address /></>, { route: "/ko/explore/events?q=RiDe%2C+SEO+mat&region=Busan" });
  const form = within(screen.getByTestId("E3-1-3"));
  const input = form.getByRole("searchbox");
  expect(input).toHaveValue("RiDe, SEO mat");
  await screen.findByTestId("E3-2.empty");
  expect(eventRequests()).toEqual([expect.objectContaining({ keyword: "ride", publicOnly: true })]);
  // search_results is sent from a passive effect after the empty state commits, so wait for the call itself.
  await waitFor(() => expect(track).toHaveBeenCalledWith("search_results", {
    category: "event", source: "page", count: 0, zero: true, has_more: false, q_len: 13, page_location: location.origin,
  }));

  fireEvent.click(screen.getByText(labels["filter.more"], { exact: false }));
  fireEvent.click(screen.getByRole("combobox", { name: labels["filter.region"] }));
  expect(screen.getByRole("option", { name: "Busan" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("option", { name: labels["filter.allRegions"] }));
  expect(await screen.findByText("Matching ride")).toBeVisible();
  expect(screen.queryByText("Finished ride")).not.toBeInTheDocument();
  expect(eventRequests()).toHaveLength(1);

  await person.clear(input);
  await person.type(input, "BUSAN");
  expect(screen.getByText("Matching ride")).toBeVisible();
  expect(eventRequests()).toHaveLength(1);
  await person.keyboard("{Enter}");
  expect(await screen.findByText("Busan ride")).toBeVisible();
  expect(eventRequests().at(-1)).toEqual(expect.objectContaining({ keyword: "busan" }));
  expect(screen.getByTestId("address")).toHaveTextContent("?q=BUSAN");

  fireEvent.change(input, { target: { value: "ALL" } });
  fireEvent.click(form.getByRole("button"));
  await screen.findByTestId("E3-2.empty");
  expect(eventRequests().at(-1)).toEqual(expect.objectContaining({ keyword: "all" }));
  expect(screen.getByTestId("address")).toHaveTextContent("?q=ALL");

  fireEvent.change(input, { target: { value: "" } });
  fireEvent.click(form.getByRole("button"));
  expect(await screen.findByText("January ride")).toBeVisible();
  expect(eventRequests().at(-1)).not.toHaveProperty("keyword");
  expect(screen.getByTestId("address")).toHaveTextContent(/^\/ko\/explore\/events$/);
});

it("keeps continuation available after client AND filtering and resets the cursor for a new search", async () => {
  setCallableImplementation("listVisibleEventEnvelopes", value => {
    const { keyword, cursor } = value as { keyword?: string; cursor?: string };
    const match = cursor || keyword === "seoul";
    const info = { name: match ? "Seoul Ride" : "Busan Ride", region: match ? "Seoul" : "Busan", status: "OPEN", visibility: "PUBLIC" };
    return { data: { rows: [{ id: match ? "seoul" : "busan", data: { info } }], nextCursor: match ? null : "first-page" } };
  });
  renderWithProviders(<EventsPage />, { route: "/ko/explore/events?q=ride+seoul" });
  await screen.findByTestId("E3-2.empty");
  fireEvent.click(screen.getByRole("button", { name: labels["message.next"] }));
  expect(await screen.findByText("Seoul Ride")).toBeVisible();
  expect(eventRequests().at(-1)).toEqual(expect.objectContaining({ keyword: "ride", cursor: "first-page" }));

  const form = within(screen.getByTestId("E3-1-3"));
  fireEvent.change(form.getByRole("searchbox"), { target: { value: "seoul" } });
  fireEvent.click(form.getByRole("button"));
  await waitFor(() => expect(eventRequests().at(-1)).toEqual({ publicOnly: true, statuses: ["OPEN", "LIVE", "FINISHED"], limit: 250, keyword: "seoul" }));
  expect(await screen.findByText("Seoul Ride")).toBeVisible();
  expect(vi.mocked(track).mock.calls.filter(([event]) => event === "search_results")).toEqual([
    ["search_results", expect.objectContaining({ count: 0, zero: false, has_more: true })],
    ["search_results", expect.objectContaining({ count: 1, zero: false, has_more: false })],
  ]);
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
