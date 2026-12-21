import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { DelegatedMeetingList } from "./DelegatedMeetings";

const api = vi.hoisted(() => ({ listMyDelegatedClubMeetings: vi.fn() }));
vi.mock("./useClubMeetingsApi", () => ({ useClubMeetingsApi: () => api }));

it("waits for load more on an empty page and preserves the cursor on focus", async () => {
  const expiresAtMs = Date.now() + 60_000;
  const nextCursor = { eventId: "expired", expiresAtMs };
  api.listMyDelegatedClubMeetings.mockResolvedValueOnce({ meetings: [], nextCursor })
    .mockResolvedValueOnce({ meetings: [{ eventId: "ride", expiresAtMs, title: "아침 라이딩" }], nextCursor: null });
  render(<MemoryRouter><DelegatedMeetingList /></MemoryRouter>);
  const more = await screen.findByRole("button", { name: "더 보기" });
  await act(async () => fireEvent.focus(window));
  expect(api.listMyDelegatedClubMeetings).toHaveBeenCalledTimes(1);
  fireEvent.click(more);
  await waitFor(() => expect(api.listMyDelegatedClubMeetings).toHaveBeenLastCalledWith(nextCursor));
  expect(await screen.findByRole("link", { name: "아침 라이딩" })).toBeInTheDocument();
});
