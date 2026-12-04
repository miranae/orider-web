import i18n from "i18next";
import enRecap from "../i18n/resources/en/recap.json";
import enCommon from "../i18n/resources/en/common.json";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FirebaseServicesProvider, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockActivity, createMockSummary } from "../__tests__/fixtures/mockData";
const mocks = vi.hoisted(() => ({ user: { uid: "owner" }, activities: [] as import("@shared/types").Activity[], error: false, retry: vi.fn(), lifetimeRead: vi.fn(async () => [] as import("@shared/types").Activity[]), draw: vi.fn((_recap: unknown, _labels: unknown, _ratio: unknown) => ({})), encode: vi.fn<() => Promise<Blob>>(), save: vi.fn() }));
vi.mock("../hooks/yearActivitiesRead", () => ({ readLifetimeActivities: mocks.lifetimeRead, createYearReadSession: (uid: string) => ({ uid }), YEAR_READ_BUDGET: {} }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user, profile: { nickname: "Owner" } }) }));
vi.mock("../hooks/useYearActivities", () => ({ useYearActivities: (_uid: string, selectedYear?: number) => ({ year: selectedYear ?? 2025, years: [2025, 2024], activities: mocks.activities, loading: false, error: mocks.error, retry: mocks.retry }) }));
vi.mock("../hooks/useRunRecords", () => ({ useRunRecords: () => ({ run: undefined }) }));
vi.mock("../hooks/useMilestones", () => ({ useMilestones: () => ({ achieved: new Map(), loading: false, markCelebrated: vi.fn() }) }));
vi.mock("../components/fitness/LifetimeMilestonesGrid", () => ({ default: ({scopeLabel}: {scopeLabel: string}) => <p data-testid="lifetime-scope">{scopeLabel}</p> }));
vi.mock("../components/recap/recapShareCanvas", () => ({ drawRecapShareCard: mocks.draw, canvasToPngBlob: mocks.encode }));
vi.mock("file-saver", () => ({ saveAs: mocks.save }));
import YearRecapPage from "./YearRecapPage";
function show(query = "", services?: FirebaseServices) {
  mocks.draw.mockClear();
  mocks.activities = [
    createMockActivity({ type: "Ride", startTime: Date.UTC(2025, 1, 1), summary: createMockSummary({ distance: 10000 }) }),
    createMockActivity({ type: "Run", startTime: Date.UTC(2025, 1, 2), summary: createMockSummary({ distance: 5000 }) }),
    createMockActivity({ type: "Swim", startTime: Date.UTC(2025, 1, 3), summary: createMockSummary({ distance: 1000 }) }),
  ];
  return render(<MemoryRouter initialEntries={[`/ko/athlete/me/records?year=2025${query}`]}>{services
    ? <FirebaseServicesProvider services={services}><YearRecapPage /></FirebaseServicesProvider>
    : <YearRecapPage />}</MemoryRouter>);
}
async function sharedRecap() {
  fireEvent.click(within(screen.getByTestId("P2-4-2")).getByRole("button", { name: /정사각/ }));
  await waitFor(() => expect(mocks.draw).toHaveBeenCalled());
  return mocks.draw.mock.calls[0]![0] as unknown as { totalDistanceMeters: number; totalCount: number; breakdown: Array<{ discipline: string }> };
}
beforeEach(() => {
  mocks.error = false; mocks.retry.mockClear(); mocks.lifetimeRead.mockReset().mockResolvedValue([]);
  mocks.encode.mockReset().mockResolvedValue(new Blob(["image"], { type: "image/png" }));
  mocks.save.mockClear();
});

it("does not export the recap when the app revokes approval during encoding", async () => {
  let approved = true;
  let finishEncoding!: (blob: Blob) => void;
  mocks.encode.mockImplementationOnce(() => new Promise(resolve => { finishEncoding = resolve; }));
  show("", { scope: "embedded", auth: { currentUser: mocks.user }, isSessionApproved: () => approved } as unknown as FirebaseServices);
  await sharedRecap();
  approved = false;
  await act(async () => finishEncoding(new Blob(["private recap"], { type: "image/png" })));
  expect(mocks.save).not.toHaveBeenCalled();
});

describe("annual recap sport scope", () => {
  it.each(["", "&sport=tri"])("includes running and swimming in default/all totals and sharing %s", async query => {
    show(query);
    expect(screen.getByText("2025년 나의 활동")).toBeInTheDocument();
    expect(within(screen.getByTestId("P2-0-1")).getByRole("tab", { name: /통합/ })).toHaveAttribute("aria-selected", "true");
    const recap = await sharedRecap();
    expect(recap.totalDistanceMeters).toBe(16000);
    expect(recap.totalCount).toBe(3);
  });
  it("filters to running and returns to all through the visible tab", async () => {
    show("&sport=run");
    expect((await sharedRecap()).totalDistanceMeters).toBe(5000);
    fireEvent.click(within(screen.getByTestId("P2-0-1")).getByRole("tab", { name: /통합/ }));
    mocks.draw.mockClear();
    expect((await sharedRecap()).totalDistanceMeters).toBe(16000);
  });
});

it("keeps lifetime distances in a separate unopened disclosure", () => {
  show("&sport=run");
  const header = screen.getByRole("heading", {name: "연간 기록"});
  const running = screen.getByText("전체 기간 러닝 개인기록과 배지");
  expect(header.compareDocumentPosition(running) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(running.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("전체 기간 거리 기록").closest("details")).not.toHaveAttribute("open");
  expect(screen.queryByTestId("lifetime-scope")).not.toBeInTheDocument();
});

it("renders English sport activity counts from the recap namespace without leaking a translation key", async () => {
  i18n.addResourceBundle("en", "recap", enRecap);
  i18n.addResourceBundle("en", "common", enCommon);
  await i18n.changeLanguage("en");
  try {
    show();
    expect(screen.getAllByText(/1 activity ·/)).toHaveLength(3);
    expect(document.body.textContent).not.toContain("activityCount");
  } finally { await i18n.changeLanguage("ko"); }
});

it("shows a retryable read error instead of an empty year or share actions", () => {
  mocks.error = true;
  show();
  expect(screen.getByRole("alert")).toHaveTextContent("연간 기록을 불러오지 못했습니다");
  expect(screen.queryByTestId("P2.emptyYear")).not.toBeInTheDocument();
  expect(screen.queryByTestId("P2-4-2")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  expect(mocks.retry).toHaveBeenCalledOnce();
});

it("selects another calendar year through the dropdown without changing the sport", () => {
  show("&sport=run");
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(screen.getByRole("option", { name: "2024" }));
  expect(screen.getByText("2024년 나의 활동")).toBeInTheDocument();
  expect(within(screen.getByTestId("P2-0-1")).getByRole("tab", { name: /러닝/ })).toHaveAttribute("aria-selected", "true");
});

it("loads lifetime distances only on explicit disclosure opening and reuses them after changing year", async () => {
  show("&sport=run");
  expect(mocks.lifetimeRead).not.toHaveBeenCalled();
  const details = screen.getByText("전체 기간 거리 기록").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(screen.getByTestId("lifetime-scope")).toHaveTextContent("러닝·걷기·하이킹"));
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(screen.getByRole("option", { name: "2024" }));
  expect(mocks.lifetimeRead).toHaveBeenCalledTimes(1);
});

it("shows retry instead of lifetime achievements when the manual read is incomplete", async () => {
  mocks.lifetimeRead.mockRejectedValueOnce(new Error("year-read-budget-exceeded"));
  show();
  const details = screen.getByText("전체 기간 거리 기록").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(within(details).getByRole("alert")).toBeInTheDocument());
  expect(screen.queryByTestId("lifetime-scope")).not.toBeInTheDocument();
  fireEvent.click(within(details).getByRole("button", { name: "다시 시도" }));
  await waitFor(() => expect(screen.getByTestId("lifetime-scope")).toBeInTheDocument());
});

// 빈 해의 안내 문구 자체를 누르면 활동 가져오기 창으로 — 버튼을 새로 두지 않는다.
it("links the empty-year guidance to the activity import window", () => {
  mocks.activities = [];
  render(<MemoryRouter initialEntries={["/ko/athlete/me/records?year=2025"]}><YearRecapPage /></MemoryRouter>);
  const empty = screen.getByTestId("P2.emptyYear");
  expect(within(empty).getByRole("link", { name: "활동을 기록하면 연간 기록이 채워집니다." })).toHaveAttribute("href", "/ko/athlete/me/activities?import=1");
  expect(within(empty).queryByRole("button")).toBeNull();
});
