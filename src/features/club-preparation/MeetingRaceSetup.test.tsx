import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetingRaceSetup from "./MeetingRaceSetup";
import { toLocalInput } from "./indoorRaceConfig";

const m = vi.hoisted(() => ({
  call: vi.fn(),
  services: {
    functions: {}, auth: { currentUser: null as object | null }, ensureAppCheckReady: async () => {},
    isSessionApproved: undefined as ((viewer: unknown) => boolean) | undefined,
  },
}));
vi.mock("firebase/functions", () => ({ httpsCallable: (_: unknown, name: string) => (data: unknown) => m.call(name, data) }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => m.services }));
vi.mock("../../components/redesign", () => ({ ErrorState: ({ title }: { title: string }) => <div role="alert">{title}</div> }));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "ko" } }) }));

const notFound = Object.assign(new Error("none"), { code: "functions/not-found" });

describe("MeetingRaceSetup", () => {
  const start = Math.floor(Date.now() / 60_000) * 60_000 + 3_600_000;
  const onConfigured = vi.fn();
  const setup = (hasCourse = true, refreshKey = "") => (
    <MeetingRaceSetup eventId="e1" refreshKey={refreshKey} hasCourse={hasCourse} defaultStartMs={start} defaultDistanceKm={20} onConfigured={onConfigured} />);
  const view = (hasCourse = true) => render(setup(hasCourse));
  const configured = (startAtMs: number, serverTimeMs: number) =>
    ({ data: { config: { startAtMs, finishMeters: 20_000, minWeightKg: 20, maxWeightKg: 250 }, serverTimeMs } });
  beforeEach(() => {
    m.call.mockReset(); onConfigured.mockReset();
    m.services.auth.currentUser = { uid: "host" };
    m.services.isSessionApproved = undefined;
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ["the host approval is revoked", () => { m.services.isSessionApproved = () => false; }],
    ["the account changes", () => { m.services.auth.currentUser = { uid: "other" }; }],
  ])("does not configure when %s while the course is read", async (_, revoke) => {
    let resolveCourse!: (value: unknown) => void;
    m.call.mockImplementation((name: string) => name === "getClubMeetingIndoorRace"
      ? Promise.reject(notFound) : new Promise(resolve => { resolveCourse = resolve; }));
    view();
    fireEvent.click(await screen.findByRole("button", { name: "raceSetup.submit" }));
    await waitFor(() => expect(m.call).toHaveBeenCalledWith("getClubMeetingRideCourse", { eventId: "e1" }));
    revoke();
    await act(async () => resolveCourse({ data: { courseId: "c" } }));
    expect(m.call.mock.calls.map(([name]) => name)).not.toContain("configureClubMeetingIndoorRace");
    expect(onConfigured).not.toHaveBeenCalled();
  });

  it("removes the card once the start time passes", async () => {
    vi.useFakeTimers();
    m.call.mockResolvedValue(configured(5000, 0));
    const { container } = view();
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(4999));
    expect(screen.getByText("raceSetup.summary")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(container.textContent).toBe("");
  });

  it("reads again on a change signal, keeping the input when that read fails", async () => {
    m.call.mockRejectedValueOnce(notFound).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(configured(start, 0));
    const screenView = view();
    const input = (await screen.findByRole("button"), document.getElementById("race-finishKm")!);
    fireEvent.change(input, { target: { value: "33" } });
    await act(async () => screenView.rerender(setup(true, "v2")));
    expect(screen.getByDisplayValue("33")).toBeTruthy();
    await act(async () => screenView.rerender(setup(true, "v3")));
    expect(screen.getByText("raceSetup.summary")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sends all eight config fields with the server course id", async () => {
    m.call.mockImplementation(async (name: string) => {
      if (name === "getClubMeetingIndoorRace") throw notFound;
      return { data: name === "getClubMeetingRideCourse" ? { courseId: "meeting_e1_abc" } : { configured: true } };
    });
    view();
    fireEvent.click(await screen.findByRole("button", { name: "raceSetup.submit" }));
    await waitFor(() => expect(onConfigured).toHaveBeenCalled());
    expect(m.call).toHaveBeenLastCalledWith("configureClubMeetingIndoorRace", { eventId: "e1", config: {
      version: 1, courseId: "meeting_e1_abc", startAtMs: new Date(toLocalInput(start)).getTime(), finishMeters: 20_000,
      checkpoints: [], measuredPowerRequired: true, minWeightKg: 20, maxWeightKg: 250,
    } });
    expect(screen.getByText("raceSetup.summary")).toBeTruthy();
  });

  it("explains a server refusal", async () => {
    m.call.mockImplementation(async (name: string) => {
      if (name === "getClubMeetingIndoorRace") throw notFound;
      if (name === "getClubMeetingRideCourse") return { data: { courseId: "c" } };
      throw Object.assign(new Error("no"), { code: "functions/failed-precondition" });
    });
    view();
    fireEvent.click(await screen.findByRole("button", { name: "raceSetup.submit" }));
    expect((await screen.findByRole("alert")).textContent).toContain("raceSetup.error.notAllowed");
    expect(onConfigured).not.toHaveBeenCalled();
  });

  it("shows why there is no form without a course", async () => {
    m.call.mockRejectedValue(notFound);
    view(false);
    expect(await screen.findByText("raceSetup.noCourse")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws nothing after the race has started", async () => {
    m.call.mockResolvedValue({ data: { config: { startAtMs: 1 }, serverTimeMs: 2 } });
    const { container } = view();
    await waitFor(() => expect(m.call).toHaveBeenCalled());
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});
