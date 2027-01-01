import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import IndoorLeaderboardPage from "./IndoorLeaderboardPage";

const m = vi.hoisted(() => ({ board: vi.fn(), hash: vi.fn() }));
vi.mock("../contexts/AuthContext", async original => ({
  ...await original<typeof import("../contexts/AuthContext")>(),
  useAuth: () => ({ user: { uid: "me", isAnonymous: false }, loading: false }),
}));
vi.mock("../hooks/useGroup", () => ({
  useMyGroups: () => ({ groups: [{ id: "club1", name: "Club" }], loading: false, error: null, incomplete: false, retry: vi.fn() }),
}));
vi.mock("../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../features/club-preparation/indoorCourseCatalog", () => ({
  loadIndoorCatalog: async () => ({ courses: [{ id: "builtin_a", contentId: "a" }], unlisted: new Set(), reachable: true }),
  indoorCourseText: () => ({ name: "A", description: "" }),
  loadIndoorCourseHash: m.hash,
}));
vi.mock("../features/indoor-leaderboard/leaderboard", async original => ({
  ...await original<typeof import("../features/indoor-leaderboard/leaderboard")>(),
  readIndoorLeaderboard: m.board,
}));

const entry = { rank: 1, userId: "a", elapsedMs: 65_000, finishedAt: 1_800_000_000_000, isMe: false, nickname: "Rider A" };

describe("IndoorLeaderboardPage", () => {
  beforeEach(() => { m.board.mockReset(); m.hash.mockReset().mockResolvedValue("h"); });

  it("asks with the conditions in the address and shows my rank outside the list", async () => {
    m.board.mockResolvedValue({ entries: [entry], me: { ...entry, rank: 31, userId: "me", isMe: true, nickname: undefined }, truncated: false });
    renderWithProviders(<IndoorLeaderboardPage />, { route: "/?segment=first_km_v1&power=estimated&scope=club" });
    expect(await screen.findByText(/Rider A/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(m.board).toHaveBeenCalledWith(expect.anything(),
      { courseId: "builtin_a", segmentId: "first_km_v1", powerSource: "estimated", scope: "club", clubId: "club1" }, "h");
  });

  it("does not ask for a ranking when the course route cannot be confirmed", async () => {
    m.hash.mockRejectedValue(new Error("indoor-course/geometry-mismatch"));
    renderWithProviders(<IndoorLeaderboardPage />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(m.board).not.toHaveBeenCalled();
  });
});
