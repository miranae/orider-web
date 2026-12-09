import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as errorLogger from "../../services/errorLogger";
import { setCallableImplementation } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import strings from "../../i18n/resources/ko/event.json";
import RaceDetailPage from "./RaceDetailPage";

vi.mock("react-router-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  useParams: () => ({ raceId: "r1" }),
}));

describe("RaceDetailPage", () => {
  it("서버가 준 상태와 칸을 보이고, 공식 페이지 확인 안내와 링크를 단다", async () => {
    setCallableImplementation("getRace", (input) => {
      expect(input).toEqual({ raceId: "r1" });
      return { data: { race: {
        id: "r1", name: "예시 하프 마라톤", sports: ["run"], startDate: "2027-04-11", endDate: null,
        regions: ["경기도", "안산시"], venue: "예시 공원", distances: [{ label: "하프", distanceKm: 21.0975 }, { label: "가족 걷기", distanceKm: null }],
        registrationOpenDate: "2027-01-05", registrationCloseDate: "2027-03-10", registrationOpenTime: "10:00", registrationCloseTime: null,
        officialUrl: "https://example.com/race", lastVerifiedAt: Date.parse("2026-12-08T03:00:00Z"), status: "closing_soon",
      } } };
    });
    renderWithProviders(<RaceDetailPage />, { route: "/ko/race/r1" });

    expect(await screen.findByRole("heading", { name: "예시 하프 마라톤" })).toBeInTheDocument();
    expect(screen.getByText(strings["race.status.closing_soon"])).toBeInTheDocument();
    expect(screen.getByText("경기도 안산시 · 예시 공원")).toBeInTheDocument();
    expect(screen.getByText("하프 21.1km · 가족 걷기")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(strings["race.verifyNotice"]);
    expect(screen.getByRole("link", { name: strings["race.officialLink"] })).toHaveAttribute("href", "https://example.com/race");
  });

  it("https 가 아닌 공식 링크와 비어 있는 마지막 확인일은 그리지 않는다", async () => {
    setCallableImplementation("getRace", () => ({ data: { race: {
      id: "r1", name: "예시 하프 마라톤", sports: ["run"], startDate: "2027-04-11", endDate: null,
      regions: ["경기도"], venue: null, distances: [{ label: "하프", distanceKm: 21.0975 }],
      registrationOpenDate: null, registrationCloseDate: null, registrationOpenTime: null, registrationCloseTime: null,
      officialUrl: "javascript:alert(1)", status: "unknown",
    } } }));
    renderWithProviders(<RaceDetailPage />, { route: "/ko/race/r1" });

    expect(await screen.findByRole("heading", { name: "예시 하프 마라톤" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: strings["race.officialLink"] })).not.toBeInTheDocument();
    expect(screen.queryByText(strings["race.field.lastVerified"])).not.toBeInTheDocument();
    expect(screen.queryByText(/1970/)).not.toBeInTheDocument();
  });

  it("응답 모양이 틀리면 기록하고 불러오기 오류로 보인다", async () => {
    const log = vi.spyOn(errorLogger, "logClientError").mockImplementation(() => Promise.resolve());
    setCallableImplementation("getRace", () => ({ data: { race: { id: "r1", name: 3 } } }));
    renderWithProviders(<RaceDetailPage />, { route: "/ko/race/r1" });

    expect(await screen.findByText(strings["race.loadError"])).toBeInTheDocument();
    expect(screen.queryByText(strings["race.notFound"])).not.toBeInTheDocument();
    expect(log).toHaveBeenCalledWith("races.detail", expect.objectContaining({ name: "RaceContractError" }), { raceId: "r1" }, expect.anything());
    log.mockRestore();
  });

  it("없거나 숨긴 대회는 찾을 수 없다고 알린다", async () => {
    setCallableImplementation("getRace", () => { throw Object.assign(new Error("Race not found"), { code: "functions/not-found" }); });
    renderWithProviders(<RaceDetailPage />, { route: "/ko/race/r1" });
    expect(await screen.findByText(strings["race.notFound"])).toBeInTheDocument();
  });
});
