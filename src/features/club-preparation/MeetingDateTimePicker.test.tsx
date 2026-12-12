// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetingDateTimePicker from "./MeetingDateTimePicker";
import MeetingForm from "./MeetingForm";
import { newClubMeeting } from "./meetingCopy";
import { addMeetingDays, meetingTimeLabel, meetingToday, shiftMeetingTime } from "./meetingSchedule";
import type { Meeting, State } from "./domain";

vi.mock("./CoursePreparation", () => ({ default: () => null }));
vi.mock("./CoursePreview", () => ({ default: () => null, CourseSummary: () => null }));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2030-10-25T10:30:00+09:00"));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pick = (column: string, option: string) =>
  fireEvent.click(within(screen.getByRole("group", { name: column })).getByRole("button", { name: option }));
const confirm = () => screen.getByRole("button", { name: "정하기" });
const open = (date: string | undefined, time: string) => {
  const onChange = vi.fn();
  render(<MeetingDateTimePicker id="when" label="집결 일시" date={date} time={time} onChange={onChange} />);
  fireEvent.click(document.getElementById("when")!);
  return onChange;
};

describe("모임 일시 시계판", () => {
  it("날짜와 시각을 골라 「정하기」를 눌러야 값이 바뀐다", () => {
    const onChange = open("2030-10-27", "08:00");
    fireEvent.click(screen.getByRole("button", { name: /10월 26일/, pressed: false }));
    pick("오전·오후", "오후");
    pick("시", "7");
    pick("분", "35");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(confirm());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ date: "2030-10-26", time: "19:35" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("먼 날짜는 한 주씩 넘겨 고르고 지난 주로는 못 간다", () => {
    const onChange = open("2030-10-25", "20:00");
    expect(screen.queryByRole("button", { name: /10월 24일/ })).toBeNull();
    expect(screen.getByRole("button", { name: "이전 날짜" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "다음 날짜" }));
    fireEvent.click(screen.getByRole("button", { name: "다음 날짜" }));
    fireEvent.click(screen.getByRole("button", { name: /11월 9일/ }));
    fireEvent.click(confirm());
    expect(onChange).toHaveBeenCalledWith({ date: "2030-11-09", time: "20:00" });
  });

  it("날짜를 누르면 달력이 열리고, 고른 날의 주로 돌아온다", () => {
    const onChange = open("2030-10-27", "20:00");
    const toggle = screen.getByRole("button", { name: /10월 27일/, expanded: false });
    fireEvent.click(toggle);
    const calendar = screen.getByRole("group", { name: "날짜 선택" });
    expect(screen.queryByRole("group", { name: "시" })).toBeNull();
    expect(within(calendar).getByRole("button", { name: /10월 24일/ })).toBeDisabled();
    expect(within(calendar).getByRole("button", { name: "이전 달" })).toBeDisabled();
    fireEvent.click(within(calendar).getByRole("button", { name: "다음 달" }));
    fireEvent.click(within(calendar).getByRole("button", { name: "다음 달" }));
    expect(within(calendar).getAllByRole("button", { name: /12월/ })).toHaveLength(31);
    fireEvent.click(within(calendar).getByRole("button", { name: /12월 25일/ }));
    expect(screen.queryByRole("group", { name: "날짜 선택" })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(screen.getByRole("button", { name: /12월 25일/, pressed: true })).toBeTruthy();
    fireEvent.click(confirm());
    expect(onChange).toHaveBeenCalledWith({ date: "2030-12-25", time: "20:00" });
  });

  it("닫거나 Esc 로 나가면 값을 바꾸지 않고 칸으로 초점을 돌려준다", () => {
    const onChange = vi.fn();
    render(<MeetingDateTimePicker id="when" label="집결 일시" date="2030-10-27" time="08:00" onChange={onChange} />);
    const trigger = document.getElementById("when")!;
    trigger.focus();
    fireEvent.click(trigger);
    pick("시", "9");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it("시를 고르면 분으로 넘어가고, 시 칸을 누르면 되돌아온다", () => {
    open(undefined, "08:00");
    pick("시", "9");
    expect(screen.queryByRole("group", { name: "시" })).toBeNull();
    pick("분", "30");
    fireEvent.click(screen.getByRole("button", { name: "시 9" }));
    expect(within(screen.getByRole("group", { name: "시" })).getByRole("button", { name: "9" })).toHaveAttribute("aria-pressed", "true");
  });

  it("12시는 정오·자정으로 읽고 오후는 시를 바꿔도 지킨다", () => {
    const onChange = open(undefined, "13:00");
    pick("시", "12");
    fireEvent.click(confirm());
    expect(onChange).toHaveBeenLastCalledWith({ time: "12:00" });
    cleanup();
    const midnight = open(undefined, "12:00");
    pick("오전·오후", "오전");
    fireEvent.click(confirm());
    expect(midnight).toHaveBeenLastCalledWith({ time: "00:00" });
  });

  it("지난 시각은 정할 수 없다", () => {
    open("2030-10-25", "12:00");
    pick("오전·오후", "오전");
    pick("시", "9");
    expect(screen.getByText("이미 지난 시각이에요.")).toBeTruthy();
    expect(confirm()).toBeDisabled();
  });

  it("날짜가 비어 있으면 앞으로 올 수 있는 날을 먼저 보여준다", () => {
    const onChange = open("", "08:00");
    fireEvent.click(confirm());
    expect(onChange).toHaveBeenCalledWith({ date: "2030-10-26", time: "08:00" });
  });

  it("5분 단위가 아닌 저장된 시각을 그대로 지킨다", () => {
    const onChange = open("2030-10-27", "06:37");
    pick("시", "7");
    fireEvent.click(confirm());
    expect(onChange).toHaveBeenCalledWith({ date: "2030-10-27", time: "07:37" });
  });
});

describe("모임 작성 화면의 일시", () => {
  const meeting: Meeting = { ...newClubMeeting(), title: "번개", place: "반포", venue: "outdoor" };
  const state: State = { version: 1, now: 0, kinds: [{ id: "flash", name: "번개", active: true }], members: [], meetings: [] };
  const renderForm = (initial: Meeting) =>
    render(<MeetingForm state={state} initial={initial} draftNamespace="user.club" onSave={vi.fn()} onClose={vi.fn()} />);

  it("날짜를 고르지 않으면 미리보기로 넘어가지 않고 일시 칸으로 간다", () => {
    renderForm(meeting);
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    expect(screen.queryByRole("button", { name: "모집 시작" })).toBeNull();
    expect(document.activeElement).toBe(document.getElementById("meeting-date"));
    expect(document.getElementById("meeting-date")).toHaveAttribute("aria-invalid", "true");
  });

  it.each(["", "   "])("집결 장소 없이는 미리보기로 넘어가지 않는다 (%j)", (place) => {
    renderForm({ ...meeting, date: "2030-10-27", place });
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    expect(screen.queryByRole("button", { name: "모집 시작" })).toBeNull();
    expect(document.activeElement).toBe(document.getElementById("meeting-place"));
    expect(document.getElementById("meeting-place")).toHaveAttribute("aria-invalid", "true");
  });

  it("집결 시각을 옮기면 합류 시각도 같은 만큼 옮긴다", () => {
    renderForm({ ...meeting, date: "2030-10-27", joins: [
      { id: "main", place: "반포", time: "08:00" }, { id: "next", place: "잠수교", time: "08:20" },
    ] });
    fireEvent.click(document.getElementById("meeting-date")!);
    pick("시", "10");
    fireEvent.click(confirm());
    expect(document.getElementById("time-next")).toHaveTextContent("오전 10:20");
  });

  it("시각이 빈 예전 초안은 미리보기로 넘기지 않고 그 칸으로 간다", () => {
    renderForm({ ...meeting, date: "2030-10-27", joins: [
      { id: "main", place: "반포", time: "08:00" }, { id: "next", place: "잠수교", time: "" },
    ] });
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    expect(document.activeElement).toBe(document.getElementById("time-next"));
    cleanup();
    localStorage.clear();
    renderForm({ ...meeting, date: "2030-10-27", time: "" });
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    expect(document.activeElement).toBe(document.getElementById("meeting-date"));
  });

  it("일시를 고르기 전에는 실내로 바꾸면 저녁에서 시작한다", () => {
    renderForm({ ...meeting, venue: undefined });
    fireEvent.click(screen.getByRole("radio", { name: /실내/ }));
    fireEvent.click(document.getElementById("meeting-date")!);
    expect(screen.getByRole("dialog")).toHaveTextContent("오후 8:00");
  });

  it("이미 고른 일시는 실내로 바꿔도 지킨다", () => {
    renderForm({ ...meeting, venue: undefined, date: "2030-10-27" });
    fireEvent.click(screen.getByRole("radio", { name: /실내/ }));
    expect(document.getElementById("meeting-date")).toHaveTextContent("오전 8:00");
  });
});

describe("일시 계산", () => {
  it("한국 날짜로 오늘을 세고 달을 넘긴다", () => {
    expect(meetingToday(Date.parse("2030-10-30T16:00:00Z"))).toBe("2030-10-31");
    expect(addMeetingDays("2030-10-31", 1)).toBe("2030-11-01");
  });
  it("합류 간격은 되돌려도 그대로고, 옮길 수 없는 시각은 지어내지 않는다", () => {
    expect(shiftMeetingTime("08:20", "08:00", "10:00")).toBe("10:20");
    expect(shiftMeetingTime("08:00", "20:00", "08:00")).toBe("08:00");
    const late = shiftMeetingTime("09:30", "08:00", "23:30");
    expect(late).toBe("09:30");
    expect(shiftMeetingTime(late, "23:30", "08:00")).toBe("09:30");
    expect(shiftMeetingTime("09:00", "", "08:00")).toBe("09:00");
    expect(shiftMeetingTime("", "08:00", "10:00")).toBe("");
  });
  it("시각 표기", () => {
    expect(meetingTimeLabel("00:05", "오전", "오후")).toBe("오전 12:05");
    expect(meetingTimeLabel("13:05", "AM", "PM", "en")).toBe("1:05 PM");
  });
});
