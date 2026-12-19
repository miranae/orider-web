// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearMeetingRequestId,
  copyClubMeeting,
  meetingRequestId,
  newClubMeeting,
} from "./meetingCopy";
import type { Meeting } from "./domain";
beforeEach(() => localStorage.clear());
describe("실제 모임 새 작성", () => {
  it("새 작성은 로그인 역할과 시드 참석자를 미리 정하지 않는다", () => {
    const meeting = newClubMeeting();
    expect(meeting.hostId).toBeUndefined();
    expect(meeting.registrations).toEqual([]);
    expect(meeting.title).toBe("");
  });
  it("동일 초안 재시도는 요청 ID를 유지하고 사용자·클럽 범위를 나눈다", () => {
    const request = meetingRequestId("user", "club");
    expect(meetingRequestId("user", "club")).toBe(request);
    expect(meetingRequestId("other", "club")).not.toBe(request);
    expect(meetingRequestId("user", "other")).not.toBe(request);
    clearMeetingRequestId("user", "club");
    expect(meetingRequestId("user", "club")).not.toBe(request);
  });
});

describe("copyClubMeeting", () => {
  it("prepares a new indoor draft with only the reusable information", () => {
    const source: Meeting = {
      ...newClubMeeting(),
      id: "previous",
      hostId: "previous-host",
      title: "Winter club ride",
      kindId: "custom",
      kindName: "Training",
      date: "2026-11-15",
      time: "17:30",
      place: "Indoor ride",
      capacity: 35,
      venue: "indoor",
      status: "cancelled",
      recruitment: "closed",
      fee: 5000,
      weather: "Previous forecast",
      joins: [{ id: "previous-join", place: "Previous stop", time: "18:00" }],
      teams: [{ id: "previous-team", name: "Team", memberIds: ["rider"] }],
      notices: [{ id: "previous-notice", title: "Notice", body: "", at: 1, targets: [], confirmed: [] }],
      courseSource: { kind: "builtin", id: "builtin_saemangeum", name: "Course" },
      courseTrack: { fileName: "Course", distanceKm: 2, points: [{ lat: 37, lon: 127 }, { lat: 38, lon: 127 }] },
      courseReady: true,
    };
    const draft = copyClubMeeting(source);
    expect(draft).toMatchObject({
      id: "new", title: source.title, kindId: "custom", kindName: "Training", venue: "indoor",
      date: "", time: "17:30", capacity: 35, place: source.place,
      registrations: [], notices: [], status: "open", fee: 0, weather: "", courseReady: false,
      joins: [{ id: "main", place: source.place, time: "17:30" }],
    });
    expect(draft.hostId).toBeUndefined();
    expect(draft.teams).toBeUndefined();
    expect(draft.courseTrack).toEqual(source.courseTrack);
    expect(draft.courseTrack).not.toBe(source.courseTrack);
    expect(source.status).toBe("cancelled");
  });

  it.each([["indoor", "20:00"], ["outdoor", "08:00"]] as const)(
    "falls back to the %s default when the original time is invalid",
    (venue, time) => {
      const draft = copyClubMeeting({ ...newClubMeeting(), venue, time: "25:00" });
      expect(draft.time).toBe(time);
      expect(draft.joins[0].time).toBe(time);
    },
  );
});
