// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MeetingForm from "./MeetingForm";
import i18n from "../../i18n";
import { newClubMeeting } from "./meetingCopy";
import { draftScope, draftVersion, readDraft, writeDraft } from "./meetingDrafts";
import { rememberMeetingChoice } from "./meetingChoices";
import type { Meeting, State } from "./domain";
vi.mock("./CoursePreparation", () => ({ default: () => null }));
vi.mock("./CoursePreview", () => ({
  default: () => null,
  CourseSummary: () => null,
}));
const initial = {
  ...newClubMeeting(),
  id: "event",
  hostId: "user",
  title: "원래 모임",
  date: "2030-10-25",
  place: "클럽 집결지",
  venue: "outdoor" as const,
};
const state: State = {
  version: 1,
  now: 0,
  kinds: [{ id: "flash", name: "번개", active: true }],
  members: [{ id: "user", name: "실제 회원" }],
  meetings: [initial],
};
beforeEach(() => localStorage.clear());
afterEach(cleanup);
describe("실제 서버 저장을 기다리는 작성 초안", () => {
  it("중복 저장을 막고 오류 후에도 사용자 범위 초안과 편집 기준 revision을 보존한다", async () => {
    let reject!: (error: Error) => void;
    const save = vi.fn(
      () =>
        new Promise<void>((_resolve, failure) => {
          reject = failure;
        }),
    );
    const view = render(
      <MeetingForm
        state={state}
        initial={initial}
        initialRevision={4}
        draftNamespace="user.club"
        onSave={save}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("모임 이름 (필수)"), {
      target: { value: "수정하던 모임" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!,
    );
    fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
    fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![1]).toBe(4);
    await act(async () => reject(new Error("네트워크 실패")));
    expect(screen.getByRole("alert").textContent).toContain("네트워크 실패");
    expect(readDraft("user.club.edit-event").meeting?.title).toBe(
      "수정하던 모임",
    );
    view.unmount();
    const retry = vi.fn().mockResolvedValue(undefined);
    render(
      <MeetingForm
        state={state}
        initial={{ ...initial, place: "새 집결 장소" }}
        initialRevision={9}
        draftNamespace="user.club"
        onSave={retry}
        onClose={vi.fn()}
      />,
    );
    expect((screen.getByLabelText("모임 이름 (필수)") as HTMLInputElement).value).toBe(
      "수정하던 모임",
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!,
    );
    expect(screen.getByRole("button", { name: "변경 내용 저장" })).toBeDisabled();
    expect(readDraft("user.club.edit-event").baseRevision).toBe(4);
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "최신 버전으로 변경 내용 검토" }));
    expect(screen.getByLabelText("모임 이름 (필수)")).toHaveValue("수정하던 모임");
    expect(screen.getByLabelText("집결 장소 (필수)")).toHaveValue("새 집결 장소");
    fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
    await waitFor(() => expect(retry).toHaveBeenCalled());
    expect(retry.mock.calls[0]![1]).toBe(9);
    await waitFor(() =>
      expect(readDraft("user.club.edit-event").meeting).toBeUndefined(),
    );
  });
  it("기준본이 없는 이전 초안은 최신 revision으로 덮어쓸 수 없다", () => {
    writeDraft("user.club.edit-event", { ...initial, title: "이전 초안" }, 4);
    const save = vi.fn();
    render(<MeetingForm state={state} initial={{ ...initial, place: "새 집결 장소" }}
      initialRevision={9} draftNamespace="user.club" onSave={save} onClose={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "최신 버전으로 변경 내용 검토" }));
    expect(screen.getByRole("button", { name: "변경 내용 저장" })).toBeDisabled();
    expect(readDraft("user.club.edit-event")).toMatchObject({ baseRevision: 4, meeting: { title: "이전 초안" } });
    expect(save).not.toHaveBeenCalled();
  });

  it("영어 작성 화면도 같은 작성 데이터 계약을 사용한다", async () => {
    await i18n.changeLanguage("en");
    try {
      render(
        <MeetingForm
          state={state}
          initial={initial}
          draftNamespace="en-user.club"
          onSave={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByLabelText("Meeting title (required)")).toHaveValue("원래 모임");
      expect(
        screen.getAllByRole("button", { name: "Preview invitation" }),
      ).toHaveLength(1);
    } finally {
      await i18n.changeLanguage("ko");
    }
  });
  it("다른 사용자·클럽 초안을 복구하지 않는다", () => {
    const view = render(
      <MeetingForm
        state={state}
        initial={initial}
        draftNamespace="user.club"
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("모임 이름 (필수)"), {
      target: { value: "개인 초안" },
    });
    view.unmount();
    render(
      <MeetingForm
        state={state}
        initial={initial}
        draftNamespace="other.club"
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect((screen.getByLabelText("모임 이름 (필수)") as HTMLInputElement).value).toBe(
      "원래 모임",
    );
  });
  describe("입력하지 않은 새 모임 (#2629)", () => {
    const scope = "user.club.new-new";
    const open = (meeting: Meeting = newClubMeeting()) => render(
      <MeetingForm state={{ ...state, meetings: [], kinds: [...state.kinds, { id: "tour", name: "투어", active: true }] }}
        initial={meeting} draftNamespace="user.club" choicesUid="user" onSave={vi.fn()} onClose={vi.fn()} />,
    );
    const title = () => screen.getByLabelText("모임 이름 (필수)");
    const type = (value: string) => fireEvent.change(title(), { target: { value } });
    const notice = () => screen.queryByText(/작성하던 초안을 복구했어요/);

    it.each([
      ["기본값", {}],
      ["지난번에 고른 실내·투어", { venue: "indoor", kindId: "tour" }],
    ] as const)("%s 그대로 나가면 초안을 남기지 않고 복구 안내도 없다", (_name, choices) => {
      rememberMeetingChoice("user", choices);
      open().unmount();
      expect(draftVersion(scope)).toBeNull();
      open();
      expect(notice()).toBeNull();
    });

    it("입력하면 저장·복구하고, 복구한 내용을 모두 되돌리면 초안을 지운다", () => {
      const first = open();
      type("주말 번개");
      first.unmount();
      expect(readDraft(scope).meeting?.title).toBe("주말 번개");
      const second = open();
      expect(notice()).not.toBeNull();
      expect(title()).toHaveValue("주말 번개");
      type("");
      second.unmount();
      expect(draftVersion(scope)).toBeNull();
      open();
      expect(notice()).toBeNull();
    });

    it("실내·실외만 바꿔도 저장하고, 고른 값 그대로 다시 연다", () => {
      const first = open();
      fireEvent.click(screen.getByRole("radio", { name: /실내/ }));
      expect(readDraft(scope).meeting?.venue).toBe("indoor");
      first.unmount();
      open();
      expect(screen.getByRole("radio", { name: /실내/ })).toBeChecked();
    });

    it("예전에 저장된 기본값뿐인 초안은 안내 없이 지난 선택으로 연다", () => {
      writeDraft(scope, { ...newClubMeeting(), venue: "outdoor", courseInfoVersion: 1, courseStops: [] });
      rememberMeetingChoice("user", { venue: "indoor" });
      open();
      expect(notice()).toBeNull();
      expect(screen.getByRole("radio", { name: /실내/ })).toBeChecked();
      expect(draftVersion(scope)).toBeNull();
    });

    it.each([
      ["정원", { capacity: 13 }],
      ["시각", { time: "09:00" }],
      ["코스 경유지", { courseStops: ["북문"] }],
      ["지난 선택과 다른 종류", { kindId: "tour" }],
    ])("예전 초안에 %s만 달라도 잃지 않고 복구한다", (_name, change) => {
      writeDraft(scope, { ...newClubMeeting(), venue: "outdoor", ...change });
      open();
      expect(notice()).not.toBeNull();
      expect(readDraft(scope).meeting).toMatchObject(change);
    });

    it("입력하지 않은 화면은 다른 탭에서 쓴 초안을 지우지 않는다", () => {
      const idle = open();
      writeDraft(scope, { ...newClubMeeting(), venue: "outdoor", title: "다른 탭 초안" });
      idle.unmount();
      expect(readDraft(scope).meeting?.title).toBe("다른 탭 초안");
    });

    it("호출한 쪽이 미리 채운 새 모임은 지금처럼 바로 저장한다", () => {
      open({ ...newClubMeeting(), title: "미리 채운 모임" });
      expect(readDraft(scope).meeting?.title).toBe("미리 채운 모임");
    });

    it("기존 모임 수정은 열 때부터 편집 기준과 함께 저장한다", () => {
      render(<MeetingForm state={state} initial={initial} initialRevision={4} draftNamespace="user.club"
        onSave={vi.fn()} onClose={vi.fn()} />);
      expect(readDraft("user.club.edit-event")).toMatchObject({ baseRevision: 4, editBase: { title: initial.title } });
    });
  });
  describe("집결 시각 하한 (현재 시각 이하 거부)", () => {
    const now = Date.parse("2030-10-25T10:30:00+09:00");
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
    });
    afterEach(() => vi.useRealTimers());
    // 고르는 창은 지난 시각을 받지 않는다 — 저장해 둔 초안의 시각이 그사이 지난 경우를 재현한다.
    const renderForm = (existing: boolean, time: string, onSave = vi.fn()) => {
      const meeting: Meeting = { ...initial, time: "12:00", courseSource: { kind: "gpx", name: "남산.gpx" } };
      const scope = existing ? "limit-edit" : "limit-new";
      writeDraft(`${scope}.${draftScope(meeting, existing)}`, { ...meeting, time }, existing ? 4 : undefined);
      render(
        <MeetingForm
          state={existing ? state : { ...state, meetings: [] }}
          initial={meeting}
          initialRevision={existing ? 4 : undefined}
          draftNamespace={scope}
          onSave={onSave}
          onClose={vi.fn()}
        />,
      );
      return onSave;
    };
    const preview = () =>
      fireEvent.click(
        screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!,
      );
    it("새 모임은 현재 시각 정각으로 미리보기·게시할 수 없다", () => {
      const save = renderForm(false, "10:30");
      preview();
      expect(screen.getByRole("alert").textContent).toContain(
        "집결 시각이 이미 지났어요",
      );
      expect(screen.queryByRole("button", { name: "모집 시작" })).toBeNull();
      expect(save).not.toHaveBeenCalled();
    });
    it("1분 뒤 시각은 새 모임으로 게시할 수 있다", async () => {
      const save = renderForm(false, "10:31");
      preview();
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "모집 시작" }));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    });
    it("게시에 성공하면 화면이 그대로 남아도 「모집 시작」을 다시 켜지 않는다(#2362)", async () => {
      // 성공 뒤 상세로 넘어가지 못하고 미리보기에 남으면, 다시 누를 때마다 같은 모임이 하나씩 더 생겼다.
      const save = renderForm(false, "10:31", vi.fn().mockResolvedValue(undefined));
      preview();
      fireEvent.click(screen.getByRole("checkbox"));
      const publish = screen.getByRole("button", { name: "모집 시작" }) as HTMLButtonElement;
      fireEvent.click(publish);
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(publish.disabled).toBe(true), { timeout: 1000 });
      fireEvent.click(publish);
      expect(save).toHaveBeenCalledTimes(1);
    });
    it("게시에 실패하면 「모집 시작」을 다시 눌러 재시도할 수 있다", async () => {
      let reject!: (error: Error) => void;
      const pending = new Promise<void>((_resolve, failure) => { reject = failure; });
      const save = renderForm(false, "10:31", vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined));
      preview();
      const check = screen.getByRole("checkbox");
      fireEvent.click(check);
      const publish = screen.getByRole("button", { name: "모집 시작" });
      fireEvent.click(publish);
      expect(check).toBeDisabled();
      expect(publish).toBeDisabled();
      fireEvent.click(publish);
      expect(save).toHaveBeenCalledTimes(1);
      await act(async () => reject(new Error("일시적 오류")));
      expect(screen.getByRole("alert")).toHaveTextContent("일시적 오류");
      expect(check).toBeChecked();
      expect(check).toBeEnabled();
      expect(publish).toBeEnabled();
      fireEvent.click(publish);
      await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    });
    it("실내 모임은 코스 경로가 없으면 저장하지 않고 이유를 보인다", async () => {
      // 경로 없는 실내 모임은 출발 시각에 서버가 코스를 거부해 시작하지 못했다(2026-11-14).
      const indoor = { ...initial, time: "08:00", venue: "indoor" as const, courseTrack: undefined };
      const save = vi.fn().mockResolvedValue(undefined);
      render(<MeetingForm state={{ ...state, meetings: [indoor] }} initial={indoor} initialRevision={4}
        draftNamespace="indoor-no-course" onSave={save} onClose={vi.fn()} />);
      preview();
      // 미리보기로 넘어가기 전에 막는다(#1779).
      expect(screen.queryByRole("button", { name: "변경 내용 저장" })).toBeNull();
      expect((await screen.findAllByText("실내 모임은 코스 경로가 필요해요. 앱 실내 코스를 골라주세요.")).length).toBeGreaterThan(0);
      expect(save).not.toHaveBeenCalled();
    });
    it("지난 기존 모임의 일정을 유지한 설명 수정은 저장할 수 있다", async () => {
      const old = { ...initial, time: "08:00" };
      const save = vi.fn().mockResolvedValue(undefined);
      render(<MeetingForm state={{ ...state, meetings: [old] }} initial={old} initialRevision={4}
        draftNamespace="past-metadata" onSave={save} onClose={vi.fn()} />);
      fireEvent.change(screen.getByLabelText("모임 이름 (필수)"), { target: { value: "설명 변경 모임" } });
      preview();
      fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      expect(save.mock.calls[0][0]).toMatchObject({ title: "설명 변경 모임", time: "08:00" });
    });

    it("일정 변경도 현재 시각 정각이면 막는다", () => {
      const save = renderForm(true, "10:30");
      preview();
      expect(screen.getByRole("alert").textContent).toContain(
        "집결 시각이 이미 지났어요",
      );
      expect(
        screen.queryByRole("button", { name: "변경 내용 저장" }),
      ).toBeNull();
      expect(save).not.toHaveBeenCalled();
    });
    it("1분 뒤 시각으로 바꾸는 일정 변경은 저장한다", async () => {
      const save = renderForm(true, "10:31");
      preview();
      fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      expect(save.mock.calls[0]![0].time).toBe("10:31");
    });
  });
});
it.each(["outdoor", undefined] as const)(
  "다시 열 때 실외 집결 장소를 확인한 뒤에만 게시한다 (기존 종류: %s)",
  async venue => {
    const save = vi.fn().mockResolvedValue(undefined);
    const meeting: Meeting = { ...initial, venue, place: "Course start" };
    render(<MeetingForm state={{ ...state, meetings: [] }} initial={meeting} reopen
      draftNamespace="reopen.place" onSave={save} onClose={vi.fn()} />);
    if (!venue) fireEvent.click(screen.getByRole("radio", { name: /실외/ }));
    const preview = () => fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    preview();
    expect(screen.queryByRole("button", { name: "모집 시작" })).toBeNull();
    expect(save).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("집결 장소 (필수)"), { target: { value: "강변공원 북문" } });
    preview();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "모집 시작" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toMatchObject({ place: "강변공원 북문", joins: [{ place: "강변공원 북문" }] });
  },
);

describe("실내 / 실외 선택", () => {
  const legacy = { ...initial, venue: undefined };
  it("새 모임은 선택하기 전에는 미리보기로 넘어가지 않고 고른 값을 저장한다", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    // 실내 모임은 이어진 코스 경로가 있어야 저장된다 — 경로를 준비한 모임으로 본다.
    const fresh = { ...newClubMeeting(), title: "새 모임", date: "2030-10-25",
      courseSource: { kind: "builtin" as const, id: "builtin_hangang", name: "한강 자전거길" },
      courseTrack: { fileName: "코스", points: Array.from({ length: 60 }, (_, i) => ({ lat: 37.5 + i * 0.00018, lon: 127 })), segmentStarts: [0], distanceKm: 1.2, elevationGainM: 0 } };
    render(
      <MeetingForm
        state={{ ...state, meetings: [] }}
        initial={fresh}
        draftNamespace="venue.new"
        onSave={save}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    expect(screen.queryByRole("button", { name: "모집 시작" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /실내/ }));
    // 실내 모임은 모이는 곳이 없다 — 집결 장소·합류 안내를 묻지 않는다(#1779).
    expect(document.getElementById("meeting-place")).toBeNull();
    expect(screen.queryByText("합류·이동 안내")).toBeNull();
    expect(screen.getByLabelText("출발 일시 (필수)")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    // 요일을 함께 보여 날짜 착오를 확인할 수 있다. 2030-10-25 는 금요일.
    expect(screen.getByText(/실내 · 2030-10-25 \(금\) 08:00$/)).toBeTruthy();
    expect(screen.queryByText("집결 장소")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "모집 시작" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    // 서버가 필수로 받는 집결 장소는 고정 문구로 채운다.
    expect(save.mock.calls[0]![0]).toMatchObject({ venue: "indoor", place: "앱 실내 라이딩", joins: [{ id: "main", place: "앱 실내 라이딩" }] });
  });
  it("값이 없는 기존 모임을 수정하면 선택을 요구한다", () => {
    render(
      <MeetingForm
        state={{ ...state, meetings: [legacy] }}
        initial={legacy}
        initialRevision={2}
        draftNamespace="venue.legacy"
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/아직 실내·실외가 정해지지 않았어요/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    expect(screen.queryByRole("button", { name: "변경 내용 저장" })).toBeNull();
  });
  it("기존 값이 있는 모임을 수정하면 그 값을 유지해 저장한다", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <MeetingForm
        state={state}
        initial={initial}
        initialRevision={3}
        draftNamespace="venue.keep"
        onSave={save}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("radio", { name: /실외/ })).toBeChecked();
    fireEvent.click(screen.getAllByRole("button", { name: "모집글 미리보기" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toMatchObject({ venue: "outdoor" });
  });
});
