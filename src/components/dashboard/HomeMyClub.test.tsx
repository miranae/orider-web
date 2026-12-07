import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { RetainedPageContext } from "../../contexts/RetainedPageContext";
import { useMyClubSeen } from "../../hooks/useMyClubHome";
import type { MyClubHome, MyClubSeenScope } from "../../services/myClubHome";
import { mockCallableInvocations, setCallableImplementation, simulateLogin } from "../../__tests__/mocks/firebase";
import HomeMyClub from "./HomeMyClub";

const GET = "getMyClubHome";
const UPDATE = "updateMyClubHome";
const clubs = [{ groupId: "a", name: "Morning Riders" }, { groupId: "b", name: "Night Riders" }];
const summary: Extract<MyClubHome, { state: "ok" }> = {
  state: "ok", clubs, selectedGroupId: "a", selection: "upcoming",
  nextMeeting: { eventId: "live", title: "River ride", startTime: Date.now() - 3 * 60 * 60_000, indoor: false, status: "LIVE", registered: true },
  latestFinished: { eventId: "finished", title: "Weekend ride", endTime: Date.now(), resultReady: false },
  unread: { posts: 8, meetings: 2 },
};

function requests(name: string) {
  return mockCallableInvocations.filter(call => call.name === name).map(call => call.data);
}

function Seen({ scope }: { scope?: MyClubSeenScope }) {
  useMyClubSeen(scope ? "rider" : undefined, "a", scope ?? "posts");
  return null;
}

function InviteDestination() {
  return <p>{useParams().code}</p>;
}

function show() {
  const client = new QueryClient();
  const view = (active = true, scope?: MyClubSeenScope, uid = "rider") => (
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/ko"]}>
          <Routes>
            <Route path="/:lang" element={<>
              <RetainedPageContext.Provider value={active}><HomeMyClub key={uid} uid={uid} /></RetainedPageContext.Provider>
              <Seen scope={scope} />
            </>} />
            <Route path="/:lang/club/join/:code" element={<InviteDestination />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  );
  const result = render(view());
  return { client, show: (...args: Parameters<typeof view>) => result.rerender(view(...args)) };
}

beforeEach(() => {
  simulateLogin({ uid: "rider", isAnonymous: false });
  setCallableImplementation(GET, () => ({ data: summary }));
  setCallableImplementation(UPDATE, () => ({ data: {} }));
});

it("renders server-selected club links, live meeting, result status, and capped unread count", async () => {
  show();
  expect(await screen.findByTestId("F1-1")).toHaveAttribute("href", "/ko/club/a");
  const meeting = screen.getByTestId("F1-3");
  expect(meeting).toHaveAttribute("href", "/ko/club/a/meetings/live");
  expect(within(meeting).getByText("River ride")).toBeVisible();
  expect(within(meeting).getByText("진행 중")).toBeVisible();
  expect(meeting).toHaveTextContent("신청 완료");
  expect(screen.getByTestId("F1-4")).toHaveAttribute("href", "/ko/club/a/meetings/finished#results");
  expect(within(screen.getByTestId("F1-4")).getByText("결과 정리 중")).toBeVisible();
  expect(screen.getByTestId("F1-5")).toHaveAttribute("href", "/ko/club/a/news");
  expect(screen.getByTestId("F1-5")).toHaveTextContent("9+");
  expect(requests(GET)).toHaveLength(1);
});

it("waits for selection to save, then refreshes the summary from the server", async () => {
  let selected = "a";
  let finish!: () => void;
  setCallableImplementation(UPDATE, () => new Promise(resolve => {
    finish = () => { selected = "b"; resolve({ data: {} }); };
  }));
  setCallableImplementation(GET, () => ({ data: { ...summary, selectedGroupId: selected } }));
  show();
  fireEvent.click(await screen.findByRole("combobox", { name: "클럽 바꾸기" }));
  fireEvent.click(await screen.findByRole("option", { name: "Night Riders" }));
  await waitFor(() => expect(requests(UPDATE)).toEqual([{ action: "select", groupId: "b" }]));
  expect(requests(GET)).toHaveLength(1);
  expect(screen.getByText("Morning Riders", { selector: "h2" })).toBeVisible();
  await act(async () => finish());
  expect(await screen.findByRole("heading", { name: "Night Riders" })).toBeVisible();
  expect(requests(GET)).toHaveLength(2);
});

it("keeps one read across home re-entry and focus until 60 seconds pass, without polling", async () => {
  const { show: visit } = show();
  await screen.findByTestId("F1-1");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 59_000);
  try {
    visit(false);
    visit(true);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(requests(GET)).toHaveLength(1);
    clock.mockReturnValue(now + 61_000);
    expect(requests(GET)).toHaveLength(1);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(requests(GET)).toHaveLength(2);
  } finally {
    clock.mockRestore();
  }
});

it("records seen independently by scope and refreshes the retained home after each write", async () => {
  let unread = { posts: 3, meetings: 2 };
  setCallableImplementation(GET, () => ({ data: { ...summary, unread } }));
  setCallableImplementation(UPDATE, data => {
    const { scope } = data as { scope: MyClubSeenScope };
    unread = { ...unread, [scope]: 0 };
    return { data: {} };
  });
  const { show: visit } = show();
  expect(await screen.findByTestId("F1-5")).toHaveTextContent("5");

  await act(async () => visit(false, "meetings"));
  expect(requests(GET)).toHaveLength(2);
  visit(true);
  await waitFor(() => expect(screen.getByTestId("F1-5")).toHaveTextContent("3"));

  visit(false, "meetings");
  await act(async () => visit(false, "posts"));
  expect(requests(GET)).toHaveLength(3);
  visit(true);
  await waitFor(() => expect(screen.queryByTestId("F1-5")).toBeNull());
  expect(requests(UPDATE)).toEqual([
    { action: "seen", groupId: "a", scope: "meetings" },
    { action: "seen", groupId: "a", scope: "posts" },
  ]);
  expect(requests(GET)).toHaveLength(3);
});

it("sends the invite code to the existing join route without calling a join mutation", async () => {
  setCallableImplementation(GET, () => ({ data: { state: "no_club" } }));
  show();
  const joinCard = await screen.findByTestId("F1-6");
  expect(within(joinCard).getByRole("link")).toHaveAttribute("href", "/ko/clubs");
  fireEvent.change(within(joinCard).getByRole("textbox"), { target: { value: " abcd-2345 " } });
  fireEvent.click(within(joinCard).getByRole("button"));
  expect(await screen.findByText("ABCD-2345")).toBeVisible();
  expect(requests("joinGroupByCode")).toHaveLength(0);
});

it.each([
  Object.assign(new Error("not-found"), { code: "functions/not-found" }),
  new Error("unknown-bundle-function"),
])("hides the card when the callable is missing (%s)", async error => {
  setCallableImplementation(GET, () => { throw error; });
  const { client } = show();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(requests(GET)).toHaveLength(1);
  expect(screen.queryByRole("region")).toBeNull();
});

it("lets the user retry a transient load error", async () => {
  setCallableImplementation(GET, () => { throw Object.assign(new Error("unavailable"), { code: "functions/unavailable" }); });
  show();
  const failed = await screen.findByTestId("F1-7");
  expect(await within(failed).findByRole("alert")).toBeVisible();
  setCallableImplementation(GET, () => ({ data: { ...summary, nextMeeting: null, unread: { posts: 0, meetings: 0 } } }));
  fireEvent.click(within(failed).getByRole("button"));
  expect(await screen.findByTestId("F1-3")).toBeVisible();
  expect(screen.queryByTestId("F1-5")).toBeNull();
  expect(requests(GET)).toHaveLength(2);
});

it("lists live and upcoming meetings in start order and skips past or cancelled ones", async () => {
  const now = Date.now();
  const day = (offset: number) => new Date(now + offset * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  const item = (eventId: string, offset: number, extra: Record<string, unknown> = {}) => ({
    eventId, groupId: "a", revision: 1, isHost: false, members: [], participantCount: 0, waitingCount: 0, rideStatus: "OPEN",
    meeting: { id: eventId, title: `Meeting ${eventId}`, date: day(offset), time: "07:00", venue: "outdoor", status: "open" }, ...extra,
  });
  setCallableImplementation("listClubMeetings", () => ({ data: { nextCursor: null, meetings: [
    item("m7", 7), item("m3", 3), item("cancelled", 2, { rideStatus: "CANCELLED" }), item("m1", 1), item("live", -1, { rideStatus: "LIVE" }),
    item("m2", 2), item("m5", 5), item("past", -3, { rideStatus: "FINISHED" }),
  ] } }));
  show();
  const list = await screen.findByRole("list", { name: "다가오는 모임" });
  await waitFor(() => expect([...list.querySelectorAll(".ds-list-row__title")].map(title => title.textContent))
    .toEqual(["live", "m1", "m2", "m3", "m5", "m7"].map(id => `Meeting ${id}`)));
  expect(requests("listClubMeetings")).toEqual([{ groupId: "a" }]);
});

it("does not read the meeting list when the summary has no next meeting", async () => {
  setCallableImplementation(GET, () => ({ data: { ...summary, nextMeeting: null } }));
  show();
  await screen.findByText("예정된 모임 없음");
  expect(requests("listClubMeetings")).toEqual([]);
});
