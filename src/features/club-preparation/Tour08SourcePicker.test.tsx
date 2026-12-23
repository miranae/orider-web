import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClubMeetingSourceResult, GetClubMeetingSourceDraft } from "../../services/clubMeetingSourceContract";
import { logClientError } from "../../services/errorLogger";
import { Tour08SourcePicker } from "./Tour08SourcePicker";
import { selectTour08Departure } from "./tour08Recovery";
import { parseTour08Source } from "./tour08Source";

vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));

const product = "https://www.tour08.co.kr/home/goods_view/index.asp?ts=goods_day&strApart=E&strBpart=1&strCpart=1&goodsNum=6654";
const departureLink = "https://www.tour08.co.kr/home/goods_view/Day_ifrm_schedule.asp?strApart=E&strBpart=1&strCpart=1&goodsNum=6654&selNum=265727";
const source = { kind: "tour08", goodsNum: "6654", url: product } as const;
const list = {
  result: "selection_required",
  title: "백두대간 환상선 자전거투어",
  checkedAt: "2026-12-20T09:00:00.000Z",
  source,
  departures: [
    { selNum: "265726", date: "2026-12-26", reservationStatus: "open" },
    { selNum: "265727", date: "2026-12-27", reservationStatus: "closed" },
  ],
} satisfies ClubMeetingSourceResult;
const draft = {
  result: "draft",
  source: { ...source, selNum: "265727" },
  snapshot: {
    schemaVersion: 1,
    checkedAt: list.checkedAt,
    fields: {
      title: list.title,
      dates: ["2026-12-27"],
      reservationStatus: "closed",
      courseSummary: "무섬마을 경유 22 km · 상승 170 m",
    },
  },
  freshness: "fresh",
  warnings: [],
} satisfies ClubMeetingSourceResult;

function setup(getSourceDraft = vi.fn<GetClubMeetingSourceDraft>()) {
  const callbacks = { onReview: vi.fn(), onExisting: vi.fn(), onCancel: vi.fn() };
  const props = { userId: "operator", groupId: "club", getSourceDraft, ...callbacks };
  return { ...render(<Tour08SourcePicker {...props} />), props, getSourceDraft, ...callbacks };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const fill = (name: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const paste = (value: string) => fill("여행공방 상품 또는 회차 URL", value);

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Tour08 URL", () => {
  it.each([
    departureLink,
    departureLink.replace("Day_ifrm_schedule.asp", "Day_ifrm_day_cal2.asp"),
    product + "&selNum=265727",
  ])("normalizes the published departure URL %s", (url) => {
    expect(parseTour08Source(url)).toEqual({ goodsNum: "6654", url: product, selNum: "265727" });
  });

  it.each([
    product.replace("www.tour08.co.kr", "tour08.example.com"),
    product + "&goodsNum=6654",
    product.replace("6654", "9007199254740992"),
    product.replace("goods_day", "goods_list"),
    departureLink.replace("Day_ifrm_schedule.asp", "Day_ifrm_txt.asp"),
    departureLink.replace("&selNum=265727", ""),
  ])("rejects unsupported or ambiguous input %s", (url) => {
    expect(parseTour08Source(url)).toBeUndefined();
  });
});

it("keeps saved departure edits and separates drafts by product", () => {
  const edits = { "6654:": { timetable: "" }, "6654:265727": { timetable: "Saved departure" } };
  const recovery = { url: product, selected: "", edits };

  expect(selectTour08Departure(recovery, departureLink, "").edits).toEqual(edits);
  expect(selectTour08Departure(recovery, departureLink.replace("6654", "8687"), "").edits).toEqual(edits);
  expect(selectTour08Departure(recovery, product, "265726").edits).toEqual({
    "6654:265726": { timetable: "" },
    "6654:265727": { timetable: "Saved departure" },
  });
});

describe("Tour08 source review", () => {
  it("sends only an explicit selection and hands the past sample's distinct schedule to common preview", async () => {
    const { getSourceDraft, onReview } = setup();
    getSourceDraft.mockResolvedValueOnce(list).mockResolvedValueOnce(draft);
    paste(product);
    click("여행공방 조회");
    const select = await screen.findByRole("combobox", { name: "출발 회차" });
    expect(select).toHaveValue("");
    expect(screen.getByRole("button", { name: "선택 회차 확인" })).toBeDisabled();
    expect(within(select).getByRole("option", { name: /265727.*예약 마감/ })).toBeEnabled();
    expect(getSourceDraft).toHaveBeenCalledExactlyOnceWith({ groupId: "club", url: product });
    fill("출발 회차", "265727");
    click("선택 회차 확인");
    expect(await screen.findByRole("link", { name: "여행공방에서 예약 및 결제" })).toHaveAttribute("href", product);
    expect(getSourceDraft).toHaveBeenLastCalledWith({ groupId: "club", url: product, selNum: "265727" });
    expect(screen.getByLabelText("라이딩 시작")).toHaveValue("");
    fill("확인한 일정표", "영주역 15:34 도착, 15:40 라이딩 시작, 18:10 영주역 복귀, 18:38 귀경 열차");
    fill("가는 열차 도착", "2026-12-27T15:34");
    fill("라이딩 시작", "2026-12-27T15:40");
    fill("라이딩 출발 장소", "영주역");
    fill("라이딩 복귀", "2026-12-27T18:10");
    fill("재집결 장소", "영주역");
    fill("귀경 열차 출발", "2026-12-27T18:38");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-28T00:00:00+09:00"));
    try {
      click("공통 미리보기로");
    } finally {
      vi.useRealTimers();
    }
    expect(onReview).toHaveBeenCalledExactlyOnceWith({
      draft,
      schedule: expect.objectContaining({
        startsAt: "2026-12-27T15:40:00+09:00",
        returnsAt: "2026-12-27T18:10:00+09:00",
        trainArrival: "2026-12-27T15:34",
        returnTrain: "2026-12-27T18:38",
        regroupPlace: "영주역",
        courseCandidate: draft.snapshot.fields.courseSummary,
      }),
    });
  });

  it.each(["list", "link"])("carries manual edits into a departure selected by %s", async route => {
    const picker = setup();
    picker.getSourceDraft.mockResolvedValueOnce({
      result: "unavailable", reason: "SELECTION_UNVERIFIED", retryable: true, manualCompletion: true,
    });
    paste(product);
    click("여행공방 조회");
    fireEvent.click(await screen.findByRole("button", { name: "일정 직접 입력" }));
    fill("상품 출발일", "2026-12-26");
    fill("확인한 일정표", "직접 작성한 일정");
    fill("추천 코스 후보", "북쪽 코스");
    fill("라이딩 시작", "2026-12-27T15:40");
    fill("라이딩 출발 장소", "영주역");
    fill("라이딩 복귀", "2026-12-27T18:10");
    fill("재집결 장소", "영주역");

    if (route === "list") {
      picker.getSourceDraft.mockResolvedValueOnce(list);
      click("다시 조회");
      await screen.findByRole("combobox");
      fill("출발 회차", "265727");
    } else {
      paste(departureLink.replace("265727", "2"));
      paste(departureLink);
    }
    picker.unmount();
    render(<Tour08SourcePicker {...picker.props} />);
    picker.getSourceDraft.mockResolvedValueOnce(draft);
    click("여행공방 조회");
    expect(await screen.findByLabelText("확인한 일정표")).toHaveValue("직접 작성한 일정");
    click("공통 미리보기로");
    expect(picker.onReview).toHaveBeenCalledWith({
      draft,
      schedule: expect.objectContaining({ departureDate: "2026-12-27", courseCandidate: "북쪽 코스", regroupPlace: "영주역" }),
    });

    paste(departureLink.replace("265727", "265726"));
    picker.getSourceDraft.mockResolvedValueOnce({
      ...draft, source: { ...draft.source, selNum: "265726" },
    });
    click("여행공방 조회");
    expect(await screen.findByLabelText("확인한 일정표")).toHaveValue("");
  });

  it("opens an already linked terminal meeting for the same normalized departure", async () => {
    const existing = { result: "existing", eventId: "meeting-265727", status: "CANCELLED" } as const;
    const { getSourceDraft, onExisting, onReview } = setup();
    getSourceDraft.mockResolvedValue(existing);
    paste(departureLink);
    click("여행공방 조회");
    await waitFor(() => expect(onExisting).toHaveBeenCalledExactlyOnceWith(existing, { ...parseTour08Source(product), selNum: "265727" }));
    expect(getSourceDraft).toHaveBeenCalledExactlyOnceWith({ groupId: "club", url: product, selNum: "265727" });
    expect(onReview).not.toHaveBeenCalled();
  });

  it("keeps unverified input across remount and retry, scoped to account, club and departure", async () => {
    const picker = setup();
    picker.getSourceDraft.mockResolvedValueOnce({
      result: "unavailable", reason: "SELECTION_UNVERIFIED", retryable: true, manualCompletion: true,
    }).mockResolvedValue(draft);
    paste(departureLink);
    click("여행공방 조회");
    fireEvent.click(await screen.findByRole("button", { name: "일정 직접 입력" }));
    fill("상품 출발일", "2026-12-27");
    fill("확인한 일정표", "영주역 복귀");
    fill("재집결 장소", "영주역");
    expect(screen.queryByRole("button", { name: "공통 미리보기로" })).toBeNull();
    picker.unmount();
    const next = render(<Tour08SourcePicker {...picker.props} />);
    expect(screen.getByLabelText("여행공방 상품 또는 회차 URL")).toHaveValue(departureLink);
    click("여행공방 조회");
    expect(await screen.findByLabelText("재집결 장소")).toHaveValue("영주역");
    expect(screen.getByLabelText("확인한 일정표")).toHaveValue("영주역 복귀");

    paste(departureLink.replace("265727", "265726"));
    picker.getSourceDraft.mockResolvedValueOnce({
      ...draft, source: { ...draft.source, selNum: "265726" },
      snapshot: { ...draft.snapshot, fields: { ...draft.snapshot.fields, dates: ["2026-12-26"] } },
    });
    click("여행공방 조회");
    expect(await screen.findByLabelText("재집결 장소")).toHaveValue("");
    next.rerender(<Tour08SourcePicker {...picker.props} userId="other-operator" />);
    expect(screen.getByLabelText("여행공방 상품 또는 회차 URL")).toHaveValue("");
    next.rerender(<Tour08SourcePicker {...picker.props} groupId="other-club" />);
    expect(screen.getByLabelText("여행공방 상품 또는 회차 URL")).toHaveValue("");
  });

  it("preserves the selected departure and edits when navigating back from the schedule", async () => {
    const { getSourceDraft, onReview } = setup();
    getSourceDraft.mockResolvedValueOnce(list).mockResolvedValue(draft);
    paste(product);
    click("여행공방 조회");
    await screen.findByRole("combobox");
    fill("출발 회차", "265727");
    click("선택 회차 확인");
    await screen.findByLabelText("확인한 일정표");
    fill("확인한 일정표", "익일 복귀");
    fill("라이딩 시작", "2026-12-27T23:30");
    fill("라이딩 출발 장소", "영주역");
    fill("라이딩 복귀", "2026-12-27T01:00");
    fill("재집결 장소", "영주역");
    click("공통 미리보기로");
    expect(screen.getByRole("alert")).toBeVisible();
    expect(onReview).not.toHaveBeenCalled();
    click("뒤로");
    expect(screen.getByRole("combobox")).toHaveValue("265727");
    click("선택 회차 확인");
    expect(await screen.findByLabelText("확인한 일정표")).toHaveValue("익일 복귀");
    fill("라이딩 복귀", "2026-12-28T01:00");
    click("공통 미리보기로");
    expect(onReview).toHaveBeenCalledOnce();
  });

  it("ignores a delayed linked meeting after the product URL changes", async () => {
    const picker = setup();
    let resolve!: (value: ClubMeetingSourceResult) => void;
    picker.getSourceDraft.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    paste(departureLink);
    click("여행공방 조회");
    paste(product.replace("6654", "8687"));
    await act(async () => resolve({ result: "existing", eventId: "old", status: "OPEN" }));
    expect(picker.onExisting).not.toHaveBeenCalled();
    expect(screen.getByLabelText("여행공방 상품 또는 회차 URL")).toHaveValue(product.replace("6654", "8687"));
  });

  it("reports unexpected lookup failures without sending the URL or the upstream message", async () => {
    const { getSourceDraft } = setup();
    getSourceDraft.mockRejectedValueOnce(new Error(departureLink));
    paste(departureLink);
    click("여행공방 조회");
    expect(await screen.findByRole("button", { name: "다시 조회" })).toBeVisible();
    expect(vi.mocked(logClientError).mock.lastCall?.slice(0, 3)).toEqual([
      "Tour08SourcePicker.lookup", new Error("Tour08 source lookup failed"), { reason: "lookupFailed" },
    ]);
  });

  it("reports and displays a storage read failure while allowing a new entry", () => {
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => "{");
    try {
      setup();
      expect(screen.getByRole("alert")).toBeVisible();
      expect(vi.mocked(logClientError).mock.lastCall?.slice(0, 3)).toEqual([
        "Tour08SourcePicker.readDraft", new Error("Tour08 draft storage read failed"), { errorName: "SyntaxError" },
      ]);
      paste(product);
      expect(screen.getByLabelText("여행공방 상품 또는 회차 URL")).toHaveValue(product);
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      read.mockRestore();
    }
  });

  it("does not hand off a draft for a different departure", async () => {
    const { getSourceDraft, onReview } = setup();
    getSourceDraft.mockResolvedValue(draft);
    paste(departureLink.replace("265727", "265726"));
    click("여행공방 조회");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByRole("button", { name: "공통 미리보기로" })).toBeNull();
    expect(onReview).not.toHaveBeenCalled();
  });
});
