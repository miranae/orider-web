import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as errorLogger from "../services/errorLogger";
import { installEventDiscoveryFixture } from "../__tests__/fixtures/eventDiscovery";
import { mockCallableInvocations, setCallableImplementation } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import strings from "../i18n/resources/ko/event.json";
import EventsPage from "./EventsPage";

const race = (id: string, name: string, status: string, regions: string[]) => ({
  id, name, sports: ["run"], startDate: "2027-04-11", endDate: null, regions, venue: null,
  distances: [{ label: "하프", distanceKm: 21.0975 }], registrationOpenDate: null, registrationCloseDate: null,
  registrationOpenTime: null, registrationCloseTime: null, officialUrl: `https://example.com/${id}`, lastVerifiedAt: 1, status,
});

beforeEach(() => {
  installEventDiscoveryFixture();
  setCallableImplementation("listRaces", () => ({ data: { items: [
    race("a", "봄 하프 마라톤", "open", ["경기도", "안산시"]),
    race("b", "강원 그란폰도", "closing_soon", ["강원특별자치도"]),
    race("c", "가을 10K", "upcoming", ["경기도"]),
    race("d", "지난 대회", "ended", ["경기도"]),
  ] } }));
});

describe("이벤트 화면의 대회 구분", () => {
  it("기본 '전체'에서는 다가오는 대회를 미리 보여 주고, '대회 모두 보기'로 대회 구분에 간다", async () => {
    renderWithProviders(<EventsPage />, { route: "/ko/explore/events" });
    const preview = await screen.findByRole("region", { name: strings["race.previewTitle"] });
    expect(within(preview).getAllByTestId("race-card")).toHaveLength(3);
    expect(within(preview).queryByText("지난 대회")).not.toBeInTheDocument();
    expect(within(preview).getAllByText(strings["race.external"]).length).toBeGreaterThan(0);

    fireEvent.click(within(preview).getByRole("button", { name: "대회 3개 모두 보기" }));
    expect(await screen.findByText(strings["race.notice"])).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: strings["race.previewTitle"] })).not.toBeInTheDocument();
    expect(mockCallableInvocations.filter((call) => call.name === "listRaces")).toHaveLength(1);
  });

  it("대회 구분은 대회 상태로 거르고(지난 대회·'종료' 탭 없음), 공식 링크는 새 창으로 연다", async () => {
    renderWithProviders(<EventsPage />, { route: "/ko/explore/events" });
    fireEvent.click(await screen.findByRole("tab", { name: strings["race.kind.races"] }));
    await screen.findByRole("tab", { name: strings["race.status.closing_soon"] });
    expect(screen.queryByRole("tab", { name: "종료" })).not.toBeInTheDocument();
    expect(screen.queryByText("지난 대회")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("tab", { name: strings["race.status.closing_soon"] }));

    const cards = screen.getAllByTestId("race-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByRole("link", { name: "강원 그란폰도" })).toHaveAttribute("href", expect.stringContaining("/race/b"));
    const official = within(cards[0]!).getByRole("link", { name: strings["race.officialLink"] });
    expect(official).toHaveAttribute("href", "https://example.com/b");
    expect(official).toHaveAttribute("target", "_blank");
  });

  it("'Orider 이벤트'에서는 대회를 보이지 않는다", async () => {
    renderWithProviders(<EventsPage />, { route: "/ko/explore/events" });
    await screen.findByRole("region", { name: strings["race.previewTitle"] });
    fireEvent.click(screen.getByRole("tab", { name: strings["race.kind.events"] }));
    expect(screen.queryAllByTestId("race-card")).toHaveLength(0);
  });

  it("대회를 못 읽어도 '전체'의 이벤트 화면은 그대로 쓴다", async () => {
    setCallableImplementation("listRaces", () => { throw new Error("listRaces offline"); });
    const log = vi.spyOn(errorLogger, "logClientError").mockImplementation(() => {});
    try {
      renderWithProviders(<EventsPage />, { route: "/ko/explore/events" });
      expect(await screen.findByRole("tab", { name: strings["race.kind.events"] })).toBeInTheDocument();
      await vi.waitFor(() => expect(log.mock.calls.some(([source]) => source === "races.list")).toBe(true));
      expect(screen.queryByRole("region", { name: strings["race.previewTitle"] })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("tab", { name: strings["race.kind.races"] }));
      expect(await screen.findByText(strings["race.loadError"])).toBeInTheDocument();
    } finally { log.mockRestore(); }
  });
});
