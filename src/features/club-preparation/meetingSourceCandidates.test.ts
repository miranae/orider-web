import { beforeEach, describe, expect, it } from "vitest";
import type { MeetingSourceDraft } from "../../services/clubMeetingSource";
import { newClubMeeting } from "./meetingCopy";
import { latestDraft, readDraft, writeDraft } from "./meetingDrafts";
import { meetingFromSource, meetingSourceCandidates } from "./meetingSourceCandidates";

describe("meeting source candidates", () => {
  it("recognizes labelled values without confusing departure, minimum attendance or replies", () => {
    expect(meetingSourceCandidates([
      "집결 시간: 오전 7:10",
      "출발 시간: 08:00",
      "집결 장소: 반포 한강공원",
      "거리: 85 km",
      "평속: 27~30 km/h",
      "정원: 17명",
      "최소 출발: 10명",
      "댓글: 24",
    ].join("\n"))).toEqual({
      times: ["07:10"], places: ["반포 한강공원"], distances: [85], speeds: ["27~30 km/h"], capacities: [17],
    });
  });

  it("does not assume units, pending locations or a single confirmed meeting time", () => {
    expect(meetingSourceCandidates("거리: 85\n정원: 12\n평속: 28\n집결지: 추후 공지\n집결시간: 07:00\n집결시간: 오후 7:00"))
      .toEqual({ times: ["07:00", "19:00"], places: [], distances: [], speeds: [], capacities: [] });
  });
});

describe("source draft defaults and storage", () => {
  beforeEach(() => localStorage.clear());

  const source: MeetingSourceDraft = {
    result: "draft", source: { kind: "lara", cafeId: "30162577", articleId: "1", url: "https://cafe.naver.com/clublara/1" },
    snapshot: { schemaVersion: 1, checkedAt: "2030-10-20T00:00:00Z", fields: {
      title: "정기 라이딩", dates: ["2030-10-25", "2030-10-26"], reservationStatus: "unknown",
    } },
    warnings: ["LIST_ONLY"], freshness: "fresh",
  };

  it("does not invent time, capacity or a date when there are two candidates", () => {
    const draft = meetingFromSource(source, "");
    expect(draft).toMatchObject({ title: "정기 라이딩", date: "", kindId: "", time: "", capacity: 0 });
    expect(draft.joins[0]?.time).toBe("");
  });

  it("recovers adopted edits and recruitment mode in the matching scope without replacing the regular draft pointer", () => {
    const regular = "first.club-lara.new.new-new";
    const conversion = "source:first.club-lara.lara:30162577:1.new-new";
    writeDraft(regular, { ...newClubMeeting(), title: "일반 모임" });
    writeDraft(conversion, { ...meetingFromSource(source, "tour"), title: "변환 초안" }, undefined, undefined, undefined, undefined, true);
    expect(latestDraft().meeting?.title).toBe("일반 모임");
    expect(readDraft(conversion)).toMatchObject({ meeting: { title: "변환 초안", capacity: 0 }, sourceDirect: true });
    expect(readDraft(conversion.replace("first", "second"))).toEqual({});
    expect(readDraft(conversion.replace("30162577:1", "30162577:2"))).toEqual({});
  });
});
