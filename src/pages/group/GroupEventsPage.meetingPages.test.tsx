import { installEventDiscoveryFixture } from "../../__tests__/fixtures/eventDiscovery";
vi.mock("../../services/clubMeetings", () => {
  const api = { listClubMeetings: vi.fn() };
  return { ...api, createClubMeetingsApi: () => api };
});
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { setCollectionDocs } from "../../__tests__/mocks/firebase";
import { listClubMeetings, type ClubMeetingListItem } from "../../services/clubMeetings";
import GroupEventsPage from "./GroupEventsPage";

vi.mock("../../hooks/useGroup", () => ({
  useGroup: () => ({ group: { id: "club", name: "Club", creatorId: "owner", memberCount: 2 }, loading: false }),
  useGroupMemberRole: () => ({ role: "member", loading: false, error: null, retry: vi.fn() }),
}));

type Result = Awaited<ReturnType<typeof listClubMeetings>>;
const meeting = (eventId: string, offsetDays: number) => {
  const at = new Date(Date.now() + offsetDays * 86400000 + 9 * 3600000).toISOString();
  return { eventId, rideStatus: "OPEN", participantCount: 1, waitingCount: 0,
    meeting: { title: eventId, date: at.slice(0, 10), time: at.slice(11, 16), place: "집결지", status: "open", capacity: 10 } } as ClubMeetingListItem;
};
const page = (meetings: ClubMeetingListItem[], nextCursor: string | null = null): Result => ({ meetings, nextCursor });
const callableError = (code: string) => Object.assign(new Error(code), { code: `functions/${code}` });
const list = vi.mocked(listClubMeetings);
const calls = () => list.mock.calls.map(([, cursor, upcoming]) => ({ cursor, upcoming: !!upcoming }));
/** 새 조회와 기존 조회의 응답을 따로 준다. */
function respond(upcoming: (cursor?: string) => Promise<Result>, legacy: (cursor?: string) => Promise<Result> = async () => page([])) {
  list.mockImplementation((_groupId, cursor, isUpcoming) => isUpcoming ? upcoming(cursor) : legacy(cursor));
}
const show = () => renderWithProviders(<Routes><Route path="/:lang/club/:groupId/events" element={<GroupEventsPage />} /></Routes>,
  { route: "/ko/club/club/events", authenticated: true });
const more = () => screen.queryByRole("button", { name: "모임 더 보기" });
const link = (name: string) => screen.queryByRole("link", { name });
const tab = (name: string) => fireEvent.click(screen.getByRole("button", { name, exact: true }));

describe("club meeting pages", () => {
  beforeEach(() => { list.mockReset(); installEventDiscoveryFixture(); setCollectionDocs("events", []); });

  it("shows the empty state without a load-more button when the club only has past meetings", async () => {
    respond(async () => page([]), async () => page([meeting("지난 모임", -3)], "old"));
    show();
    expect(await screen.findByText("예정된 모임이나 대회가 없어요")).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(more()).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "첫 모임 열기" })).not.toBeInTheDocument();
    tab("지난 이벤트");
    expect(await screen.findByRole("link", { name: "지난 모임" })).toBeInTheDocument();
    expect(more()).toBeInTheDocument();
    expect(calls()).toEqual([{ cursor: undefined, upcoming: true }, { cursor: undefined, upcoming: false }]);
  });

  it("reads the next upcoming page only on request and keeps tab cursors apart", async () => {
    respond(async cursor => cursor ? page([meeting("다음 모임", 2)]) : page([meeting("첫 모임", 1)], "signed"),
      async () => page([meeting("지난 모임", -3)]));
    show();
    expect(await screen.findByRole("link", { name: "첫 모임" })).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(1);
    tab("지난 이벤트");
    expect(await screen.findByRole("link", { name: "지난 모임" })).toBeInTheDocument();
    expect(more()).not.toBeInTheDocument();
    tab("예정");
    fireEvent.click(more()!);
    expect(await screen.findByRole("link", { name: "다음 모임" })).toBeInTheDocument();
    expect(link("첫 모임")).toBeInTheDocument();
    expect(more()).not.toBeInTheDocument();
    expect(calls().slice(2)).toEqual([{ cursor: "signed", upcoming: true }]);
  });

  it("falls back to the legacy query once when the upcoming query is not ready and continues with its cursor", async () => {
    respond(async () => { throw callableError("failed-precondition"); },
      async cursor => cursor ? page([meeting("기존 다음", 2)]) : page([meeting("기존 첫", 1)], "legacy-id"));
    show();
    expect(await screen.findByRole("link", { name: "기존 첫" })).toBeInTheDocument();
    fireEvent.click(more()!);
    expect(await screen.findByRole("link", { name: "기존 다음" })).toBeInTheDocument();
    expect(calls()).toEqual([{ cursor: undefined, upcoming: true }, { cursor: undefined, upcoming: false }, { cursor: "legacy-id", upcoming: false }]);
  });

  it("restarts from the legacy first page without duplicates when the upcoming query stops mid-list", async () => {
    respond(async cursor => { if (cursor) throw callableError("failed-precondition"); return page([meeting("겹친 모임", 1)], "signed"); },
      async () => page([meeting("겹친 모임", 1), meeting("새 모임", 2)]));
    show();
    await screen.findByRole("link", { name: "겹친 모임" });
    fireEvent.click(more()!);
    expect(await screen.findByRole("link", { name: "새 모임" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "겹친 모임" })).toHaveLength(1);
    expect(calls().slice(1)).toEqual([{ cursor: "signed", upcoming: true }, { cursor: undefined, upcoming: false }]);
  });

  it.each([
    ["another error", "internal", 1],
    ["a failing fallback", "failed-precondition", 2],
  ])("reports %s as a load failure without more requests or an empty state", async (_name, code, count) => {
    respond(async () => { throw callableError(code); }, async () => { throw callableError("internal"); });
    show();
    expect(await screen.findByRole("button", { name: /다시/ })).toBeInTheDocument();
    expect(screen.queryByText("예정된 모임이나 대회가 없어요")).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(count);
  });

  it("keeps the rows and cursor so a failed next page can be requested again", async () => {
    let failures = 1;
    respond(async cursor => {
      if (!cursor) return page([meeting("첫 모임", 1)], "signed");
      if (failures--) throw callableError("unavailable");
      return page([meeting("다음 모임", 2)]);
    });
    show();
    await screen.findByRole("link", { name: "첫 모임" });
    fireEvent.click(more()!);
    await screen.findByRole("button", { name: /다시/ });
    expect(link("첫 모임")).toBeInTheDocument();
    await act(async () => fireEvent.click(more()!));
    expect(await screen.findByRole("link", { name: "다음 모임" })).toBeInTheDocument();
    expect(calls().slice(1)).toEqual([{ cursor: "signed", upcoming: true }, { cursor: "signed", upcoming: true }]);
  });
});
