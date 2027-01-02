import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { FirebaseServicesProvider, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import i18n from "../i18n";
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

  it("does not ask again for conditions already shown", async () => {
    m.board.mockResolvedValue({ entries: [entry], me: null, truncated: false });
    renderWithProviders(<IndoorLeaderboardPage />);
    await screen.findByText(/Rider A/);
    const [all, , club] = screen.getAllByRole("tab").slice(-3);
    fireEvent.click(club!);
    await waitFor(() => expect(m.board).toHaveBeenCalledTimes(2));
    await screen.findByText(/Rider A/);
    fireEvent.click(all!);
    await screen.findByText(/Rider A/);
    expect(m.board).toHaveBeenCalledTimes(2);
    expect(m.hash).toHaveBeenCalledTimes(1);
  });

  it("retries only the ranking when the ranking request fails", async () => {
    m.board.mockRejectedValueOnce({ code: "functions/internal" })
      .mockResolvedValue({ entries: [entry], me: null, truncated: false });
    renderWithProviders(<IndoorLeaderboardPage />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: i18n.t("indoorLeaderboard:retry") }));
    await screen.findByText(/Rider A/);
    expect(m.board).toHaveBeenCalledTimes(2);
    expect(m.hash).toHaveBeenCalledTimes(1);
  });

  it("tells a rate limit apart from other failures", async () => {
    m.board.mockRejectedValue({ code: "functions/resource-exhausted" });
    renderWithProviders(<IndoorLeaderboardPage />);
    expect((await screen.findByRole("alert")).textContent).toContain(i18n.t("indoorLeaderboard:rateLimited"));
  });

  it("does not show a late ranking from replaced services for the same user", async () => {
    const services = () => ({ auth: { currentUser: null }, functions: {} }) as unknown as FirebaseServices;
    const [first, second] = [services(), services()];
    let resolveFirst!: (board: unknown) => void;
    m.board.mockImplementation((used: unknown) => used === first
      ? new Promise(resolve => { resolveFirst = resolve; })
      : Promise.resolve({ entries: [{ ...entry, nickname: "Rider B" }], me: null, truncated: false }));
    const page = (value: FirebaseServices) => <FirebaseServicesProvider services={value}><IndoorLeaderboardPage /></FirebaseServicesProvider>;
    const view = renderWithProviders(page(first));
    await waitFor(() => expect(m.board).toHaveBeenCalledTimes(1));
    view.rerender(page(second));
    await screen.findByText(/Rider B/);
    await act(async () => resolveFirst({ entries: [entry], me: null, truncated: false }));
    expect(screen.queryByText(/Rider A/)).toBeNull();
    expect(screen.getByText(/Rider B/)).toBeTruthy();
    expect(m.board).toHaveBeenLastCalledWith(second, expect.anything(), "h");
  });

  it("does not ask for a ranking when the course route cannot be confirmed", async () => {
    m.hash.mockRejectedValue(new Error("indoor-course/geometry-mismatch"));
    renderWithProviders(<IndoorLeaderboardPage />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(m.board).not.toHaveBeenCalled();
  });
});
