import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as errorLogger from "../../services/errorLogger";
import { getCurrentUser, mockCallableInvocations, setCallableImplementation, simulateLogout } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import strings from "../../i18n/resources/ko/event.json";
import { RaceGoingCard } from "./RaceGoingCard";

const t = (key: keyof typeof strings, vars: Record<string, string | number> = {}) =>
  Object.entries(vars).reduce((s, [k, v]) => s.replace(`{{${k}}}`, String(v)), strings[key]);

const HALF_RACE = { id: "r1", status: "open" as const, distances: [{ label: "하프", distanceKm: 21.1 }, { label: "10K", distanceKm: 10 }] };
const SUMMARY = {
  total: 6,
  byDistance: [{ label: "하프", count: 4 }, { label: "10K", count: 2 }],
  mine: null,
  people: [
    { uid: "u1", displayName: "김민준", photoUrl: null, distanceLabel: "하프", relation: "friend" },
    { uid: "u2", displayName: "이서연", photoUrl: null, distanceLabel: "10K", relation: "club" },
  ],
  hiddenCount: 4,
};

describe("RaceGoingCard", () => {
  it("수·거리별 수·친구/클럽 이름과 그 밖의 수를 보인다", async () => {
    setCallableImplementation("getRaceGoing", () => ({ data: SUMMARY }));
    renderWithProviders(<RaceGoingCard race={HALF_RACE} />, { authenticated: true });

    expect(await screen.findByText(t("race.going.count", { count: 6 }))).toBeInTheDocument();
    expect(screen.getByText(t("race.going.byDistance", { label: "하프", count: 4 }))).toBeInTheDocument();
    expect(screen.getByText("김민준")).toBeInTheDocument();
    expect(screen.getByText(strings["race.going.relation.friend"])).toBeInTheDocument();
    expect(screen.getByText(strings["race.going.relation.club"])).toBeInTheDocument();
    expect(screen.getByText(t("race.going.hidden", { count: 4 }))).toBeInTheDocument();
    expect(screen.getByText(strings["race.going.note"])).toBeInTheDocument();
  });

  it("종목을 골라 저장하고, 내 표시와 취소가 보인다", async () => {
    setCallableImplementation("getRaceGoing", () => ({ data: SUMMARY }));
    setCallableImplementation("setRaceGoing", (input) => {
      const { going, distanceLabel } = input as { going: boolean; distanceLabel: string | null };
      return { data: going ? { ...SUMMARY, total: 7, mine: { distanceLabel } } : SUMMARY };
    });
    renderWithProviders(<RaceGoingCard race={HALF_RACE} />, { authenticated: true });

    fireEvent.click(await screen.findByRole("button", { name: strings["race.going.button"] }));
    expect(screen.getByText(strings["race.going.pickLegend"])).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: strings["race.going.confirm"] });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "하프" }));
    fireEvent.click(confirm);

    expect(await screen.findByText(t("race.going.mineWith", { distance: "하프" }))).toBeInTheDocument();
    expect(mockCallableInvocations.at(-1)).toEqual({ name: "setRaceGoing", data: { raceId: "r1", going: true, distanceLabel: "하프" } });

    fireEvent.click(screen.getByRole("button", { name: strings["race.going.undo"] }));
    expect(await screen.findByRole("button", { name: strings["race.going.button"] })).toBeInTheDocument();
    expect(mockCallableInvocations.at(-1)).toEqual({ name: "setRaceGoing", data: { raceId: "r1", going: false, distanceLabel: null } });
  });

  it("종목이 하나면 고르지 않고 바로 저장한다", async () => {
    setCallableImplementation("getRaceGoing", () => ({ data: { ...SUMMARY, byDistance: [] } }));
    setCallableImplementation("setRaceGoing", () => ({ data: { ...SUMMARY, mine: { distanceLabel: "그란폰도" } } }));
    renderWithProviders(<RaceGoingCard race={{ id: "r2", status: "open", distances: [{ label: "그란폰도", distanceKm: 208 }] }} />, { authenticated: true });

    fireEvent.click(await screen.findByRole("button", { name: strings["race.going.button"] }));
    expect(await screen.findByText(t("race.going.mineWith", { distance: "그란폰도" }))).toBeInTheDocument();
    expect(screen.queryByText(strings["race.going.pickLegend"])).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings["race.going.change"] })).not.toBeInTheDocument();
  });

  it("끝난 대회는 버튼 없이 달린 수와 내 기록만 보인다", async () => {
    setCallableImplementation("getRaceGoing", () => ({ data: { ...SUMMARY, mine: { distanceLabel: "하프" } } }));
    renderWithProviders(<RaceGoingCard race={{ ...HALF_RACE, status: "ended" }} />, { authenticated: true });

    expect(await screen.findByText(t("race.going.countEnded", { count: 6 }))).toBeInTheDocument();
    expect(screen.getByText(t("race.going.mineEndedWith", { distance: "하프" }))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings["race.going.button"] })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings["race.going.undo"] })).not.toBeInTheDocument();
  });

  it("로그인하지 않았으면 로그인 버튼으로 보인다", async () => {
    setCallableImplementation("getRaceGoing", () => ({ data: { ...SUMMARY, people: [], hiddenCount: 6 } }));
    renderWithProviders(<RaceGoingCard race={HALF_RACE} />);

    expect(await screen.findByRole("button", { name: strings["race.going.signIn"] })).toBeInTheDocument();
  });

  it("로그아웃 즉시 이전 계정의 이름과 내 참가 표시를 지우고 늦은 저장 응답도 버린다", async () => {
    const memberSummary = { ...SUMMARY, mine: { distanceLabel: "하프" } };
    const publicSummary = { ...SUMMARY, total: 7, people: [], hiddenCount: 7 };
    let finishPublic!: (response: { data: typeof publicSummary }) => void;
    let finishSave!: (response: { data: typeof memberSummary }) => void;
    const publicResponse = new Promise<{ data: typeof publicSummary }>((resolve) => { finishPublic = resolve; });
    const saveResponse = new Promise<{ data: typeof memberSummary }>((resolve) => { finishSave = resolve; });
    setCallableImplementation("getRaceGoing", () => getCurrentUser() ? { data: memberSummary } : publicResponse);
    setCallableImplementation("setRaceGoing", () => saveResponse);
    renderWithProviders(<RaceGoingCard race={HALF_RACE} />, { authenticated: true });

    const undo = await screen.findByRole("button", { name: strings["race.going.undo"] });
    expect(screen.getByText("김민준")).toBeInTheDocument();
    fireEvent.click(undo);
    expect(mockCallableInvocations.at(-1)?.name).toBe("setRaceGoing");

    act(() => simulateLogout());
    expect(screen.queryByText("김민준")).not.toBeInTheDocument();
    expect(screen.queryByText(t("race.going.mineWith", { distance: "하프" }))).not.toBeInTheDocument();
    await act(async () => { finishPublic({ data: publicSummary }); });
    expect(await screen.findByRole("button", { name: strings["race.going.signIn"] })).toBeInTheDocument();

    await act(async () => { finishSave({ data: memberSummary }); });
    expect(screen.getByText(t("race.going.count", { count: 7 }))).toBeInTheDocument();
    expect(screen.queryByText("김민준")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings["race.going.undo"] })).not.toBeInTheDocument();
  });

  it("저장에 실패하면 기록하고 알린다", async () => {
    const log = vi.spyOn(errorLogger, "logClientError").mockImplementation(() => Promise.resolve());
    setCallableImplementation("getRaceGoing", () => ({ data: SUMMARY }));
    setCallableImplementation("setRaceGoing", () => { throw Object.assign(new Error("unavailable"), { code: "functions/unavailable" }); });
    renderWithProviders(<RaceGoingCard race={{ id: "r2", status: "open", distances: [] }} />, { authenticated: true });

    fireEvent.click(await screen.findByRole("button", { name: strings["race.going.button"] }));
    expect(await screen.findByRole("alert")).toHaveTextContent(strings["race.going.saveError"]);
    expect(log).toHaveBeenCalledWith("races.going.save", expect.anything(), { raceId: "r2", going: true }, expect.anything());
    log.mockRestore();
  });
});
