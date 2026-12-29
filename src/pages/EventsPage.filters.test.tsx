import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation, useNavigationType } from "react-router-dom";
import { installEventDiscoveryFixture } from "../__tests__/fixtures/eventDiscovery";
import { mockCallableInvocations, setCallableImplementation, setCollectionDocs } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import labels from "../i18n/resources/ko/event.json";
import { track } from "../services/analytics";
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
  expect(screen.getByTestId("E3-1-2")).toHaveTextContent("1 / 5");
  expect(statusTab(labels["status.open"])).toHaveAttribute("aria-selected", "true");
  fireEvent.click(statusTab(labels["status.live"]));
  fireEvent.click(screen.getByRole("button", { name: labels["button.resetFilters"] }));
  expect(screen.getByTestId("address")).toHaveTextContent("/ko/explore/events?q=ride");
  expect(screen.getByTestId("E3-1-2")).toHaveTextContent("5 / 5");
  expect(eventRequests()).toEqual(Array.from({ length: 2 }, () => ({ publicOnly: true, publicList: "upcoming", limit: 250, keyword: "ride" })));
});

it("shows one event per row on the embedded tablet", async () => {
  const original = window.matchMedia;
  window.matchMedia = query => ({ ...original(query), matches: query.includes("min-height: 32rem") });
  try {
    renderWithProviders(
      <EmbeddedNavigationContext.Provider value={vi.fn()}><EventsPage /></EmbeddedNavigationContext.Provider>,
      { route: "/ko/embed/explore?page=events&q=ride" },
    );
    expect(await screen.findByTestId("E3-2")).toHaveStyle({ gridTemplateColumns: "minmax(0, 1fr)" });
  } finally { window.matchMedia = original; }
});

it("replaces the embedded history entry and preserves the tab selector and q", async () => {
  renderWithProviders(
    <EmbeddedNavigationContext.Provider value={vi.fn()}><EventsPage /><Address /></EmbeddedNavigationContext.Provider>,
    { route: "/ko/embed/explore?hubPage=events&q=ride" },
  );
  await screen.findByText("Matching ride");
  fireEvent.click(statusTab(labels["discovery.past"]));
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
  await waitFor(() => expect(eventRequests().at(-1)).toEqual({ publicOnly: true, publicList: "upcoming", limit: 250, keyword: "seoul" }));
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

it("opens past events on demand and keeps search continuations scoped to the selected list", async () => {
  const now = Date.now();
  const row = (id: string, name: string, status: string, startTime: number) => ({
    id, data: { info: { name, status, startTime, visibility: "PUBLIC" } },
  });
  setCallableImplementation("listVisibleEventEnvelopes", value => {
    const { publicList, cursor } = value as { publicList: string; cursor?: string };
    if (publicList === "upcoming") {
      return { data: { rows: cursor
        ? [row("later", "Later ride", "OPEN", now + 30_000)]
        : [row("closest", "Closest ride", "OPEN", now + 10_000), row("live", "Live ride", "LIVE", now + 20_000)],
      nextCursor: cursor ? null : "upcoming-cursor" } };
    }
    return { data: { rows: cursor
      ? [row("earliest", "Earliest ride", "FINISHED", now - 30_000)]
      : [row("recent", "Recent ride", "FINISHED", now - 10_000), row("older", "Older ride", "FINISHED", now - 20_000)],
    nextCursor: cursor ? null : "past-cursor" } };
  });
  renderWithProviders(<EventsPage />, { route: "/ko/explore/events?q=ride" });
  const next = () => screen.findByRole("button", { name: labels["message.next"] });
  const cards = () => screen.getAllByTestId("E3-2-1");
  const request = (publicList: "upcoming" | "past", cursor?: string) => ({
    publicOnly: true, publicList, limit: 250, keyword: "ride", ...(cursor ? { cursor } : {}),
  });

  await screen.findByText("Closest ride");
  expect(cards()[0]).toHaveTextContent("Closest ride");
  expect(eventRequests()).toEqual([request("upcoming")]);
  fireEvent.click(await next());
  expect(await screen.findByText("Later ride")).toBeVisible();

  fireEvent.click(statusTab(labels["discovery.past"]));
  await screen.findByText("Recent ride");
  expect(cards()[0]).toHaveTextContent("Recent ride");
  expect(cards()[1]).toHaveTextContent("Older ride");
  fireEvent.click(await next());
  expect(await screen.findByText("Earliest ride")).toBeVisible();

  fireEvent.click(statusTab(labels["discovery.upcoming"]));
  expect(await screen.findByText("Closest ride")).toBeVisible();
  expect(eventRequests()).toEqual([
    request("upcoming"), request("upcoming", "upcoming-cursor"),
    request("past"), request("past", "past-cursor"), request("upcoming"),
  ]);
});
