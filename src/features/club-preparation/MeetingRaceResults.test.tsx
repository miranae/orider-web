import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetingRaceResults from "./MeetingRaceResults";

const m = vi.hoisted(() => ({ call: vi.fn(), services: { functions: {}, firestore: {}, auth: { currentUser: null } } }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => m.call }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => m.services }));
vi.mock("../../components/redesign", () => ({
  ErrorState: ({ title, onRetry }: { title: string; onRetry: () => void }) => <div role="alert">{title}<button onClick={onRetry}>retry</button></div>,
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../../services/publicProfiles", () => ({
  getPublicUserProfiles: async () => new Map([["a", { nickname: "가" }], ["b", { nickname: "나" }]]),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: { rank: number }) => values ? `${key}:${values.rank}` : key }),
}));

describe("MeetingRaceResults", () => {
  beforeEach(() => { m.call.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  const response = (entries: object[], serverTimeMs = 900_000, startAtMs = 1000) =>
    ({ data: { config: { startAtMs }, serverTimeMs, entries } });

  it.each([["CONFIRMED", "confirmed"], ["PROVISIONAL", "review"]])("shows a %s record that needed review as %s", async (status, shown) => {
    m.call.mockResolvedValue(response([{ userId: "a", status, rank: 1, finishAtMs: 66_000, reviewRequired: true }]));
    render(<MeetingRaceResults eventId="e1" ended refreshKey="" />);
    expect((await screen.findByRole("listitem")).textContent).toContain(`raceResults.${shown}`);
  });

  it("reads again once the start time passes, even beyond the timer limit", async () => {
    vi.useFakeTimers();
    const wait = 2 ** 31 + 5000;
    m.call.mockResolvedValueOnce(response([], 0, wait)).mockResolvedValue(response([{ userId: "a", status: "RIDING", rank: null }], wait, wait));
    render(<MeetingRaceResults eventId="e1" ended={false} refreshKey="" />);
    await act(() => vi.advanceTimersByTimeAsync(wait - 1));
    expect(m.call).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("listitem")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(m.call).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("listitem").textContent).toContain("raceResults.racing");
  });

  it("drops the pending start-time read when unmounted", async () => {
    vi.useFakeTimers();
    m.call.mockResolvedValue(response([], 0, 5000));
    const view = render(<MeetingRaceResults eventId="e1" ended={false} refreshKey="" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads again on refresh and keeps the shown result if that fails", async () => {
    m.call.mockResolvedValueOnce(response([{ userId: "a", status: "RIDING", rank: null }]))
      .mockResolvedValueOnce(response([{ userId: "a", status: "CONFIRMED", rank: 1, finishAtMs: 66_000 }]))
      .mockRejectedValue(new Error("offline"));
    render(<MeetingRaceResults eventId="e1" ended={false} refreshKey="" />);
    const button = await screen.findByRole("button");
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("listitem").textContent).toContain("raceResults.confirmed"));
    expect(m.call).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(m.call).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("listitem").textContent).toContain("raceResults.confirmed");
    expect(screen.getByRole("alert").textContent).toContain("raceResults.loadFailed");
  });

  it.each(["functions/permission-denied", "functions/not-found"])("drops the shown names and records on %s", async code => {
    m.call.mockResolvedValueOnce(response([{ userId: "a", status: "CONFIRMED", rank: 1, finishAtMs: 66_000 }]))
      .mockRejectedValue(Object.assign(new Error("gone"), { code }));
    const view = render(<MeetingRaceResults eventId="e1" ended refreshKey="" />);
    await screen.findByRole("listitem");
    await act(async () => view.rerender(<MeetingRaceResults eventId="e1" ended refreshKey="changed" />));
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(view.container.textContent).not.toContain("1:05");
    expect(view.container.textContent).toBe(code === "functions/not-found" ? "" : "raceResults.loadFailedretry");
  });

  it("offers a retry when the first read fails", async () => {
    m.call.mockRejectedValueOnce(Object.assign(new Error("down"), { code: "functions/unavailable" }))
      .mockResolvedValue(response([{ userId: "a", status: "RIDING", rank: null }]));
    render(<MeetingRaceResults eventId="e1" ended={false} refreshKey="" />);
    expect((await screen.findByRole("alert")).textContent).toContain("raceResults.loadFailed");
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByRole("listitem")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("orders finishers by rank with their time and lists the rest after", async () => {
    m.call.mockResolvedValue({ data: { config: { startAtMs: 1000 }, serverTimeMs: 900_000, entries: [
      { userId: "c", status: "RIDING", rank: null },
      { userId: "b", status: "PROVISIONAL", rank: 2, finishAtMs: 126_000 },
      { userId: "a", status: "CONFIRMED", rank: 1, finishAtMs: 66_000 },
    ] } });
    render(<MeetingRaceResults eventId="e1" ended refreshKey="" />);
    const rows = await screen.findAllByRole("listitem");
    expect(rows.map(row => row.textContent)).toEqual([
      "raceResults.rank:1 · 가 · 1:05 · raceResults.confirmed",
      "raceResults.rank:2 · 나 · 2:05 · raceResults.provisional",
      "raceResults.unknownRider · raceResults.notFinished",
    ]);
  });

  it("shows nothing when the meeting has no race", async () => {
    m.call.mockRejectedValue(Object.assign(new Error("none"), { code: "functions/not-found" }));
    const view = render(<MeetingRaceResults eventId="e1" ended refreshKey="" />);
    await act(async () => {});
    expect(m.call).toHaveBeenCalled();
    expect(view.container.textContent).toBe("");
  });
});
