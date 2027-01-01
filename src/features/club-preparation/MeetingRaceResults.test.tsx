import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MeetingRaceResults from "./MeetingRaceResults";

const m = vi.hoisted(() => ({ call: vi.fn(), services: { functions: {}, firestore: {}, auth: { currentUser: null } } }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => m.call }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => m.services }));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../../services/publicProfiles", () => ({
  getPublicUserProfiles: async () => new Map([["a", { nickname: "가" }], ["b", { nickname: "나" }]]),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: { rank: number }) => values ? `${key}:${values.rank}` : key }),
}));

describe("MeetingRaceResults", () => {
  beforeEach(() => { m.call.mockReset(); });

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
    await waitFor(() => expect(m.call).toHaveBeenCalled());
    expect(view.container.textContent).toBe("");
  });
});
