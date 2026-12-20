import { describe, expect, it } from "vitest";
import { clubMeetingAuthoring, type ClubMeetingSnapshot } from "../../services/clubMeetings";
import { indoorFollowUpSource, normalizeIndoorFollowUp, validateFollowUpCourse } from "./indoorFollowUp";
import { newClubMeeting, newIndoorFollowUp } from "./meetingCopy";

function source(rideStatus: ClubMeetingSnapshot["rideStatus"] = "OPEN"): ClubMeetingSnapshot {
  return {
    eventId: "outdoor",
    groupId: "club",
    revision: 1,
    isHost: false,
    rideStatus,
    members: [{ id: "outdoor-user", name: "Outdoor rider" }],
    meeting: { ...newClubMeeting(), venue: "outdoor", title: "Riverside", date: "2030-10-20", place: "Outdoor square" },
  };
}

describe("separate indoor follow-up", () => {
  it.each(["OPEN", "LIVE", "FINISHED", "CANCELLED"] as const)("permits an active member to create from a %s conversion", status => {
    expect(indoorFollowUpSource(source(status), "club", "outdoor", true, () => ({ provider: "club-lara" })))
      .toMatchObject({ status, title: "Riverside" });
  });

  it("rejects unknown provenance, other events, other clubs, indoor meetings and insufficient creation access", () => {
    const converted = source();
    const read = () => ({ provider: "travel-workshop" as const });
    expect(indoorFollowUpSource(converted, "club", "outdoor", true)).toBeUndefined();
    expect(indoorFollowUpSource(converted, "club", "unrelated", true, read)).toBeUndefined();
    expect(indoorFollowUpSource(converted, "other", "outdoor", true, read)).toBeUndefined();
    expect(indoorFollowUpSource(converted, "club", "outdoor", false, read)).toBeUndefined();
    converted.meeting.venue = "indoor";
    expect(indoorFollowUpSource(converted, "club", "outdoor", true, read)).toBeUndefined();
  });

  it("starts with new scheduling and removes outdoor operational fields from recovered authoring", () => {
    const original = { ...source().meeting, hostId: "host", weather: "Rain", parking: "Outdoor parking",
      notices: [{ id: "notice", title: "Rain", body: "Outdoor notice", targets: [], confirmed: [], at: 10 }],
      joins: [{ id: "trail", place: "Trail", time: "08:00" }] };
    const seed = newIndoorFollowUp(original.title);
    expect(seed).toMatchObject({ venue: "indoor", date: "", time: "20:00", place: "", registrations: [], notices: [] });
    const restored = normalizeIndoorFollowUp({ ...original, date: "2030-10-21" }, "Indoor ride");
    expect(clubMeetingAuthoring(restored)).toMatchObject({
      venue: "indoor", place: "Indoor ride", parking: "", weather: "",
      joins: [{ id: "main", place: "Indoor ride", time: restored.time }],
    });
    expect(restored.hostId).toBeUndefined();
    expect(restored.notices).toEqual([]);
    expect(original).toMatchObject({ venue: "outdoor", parking: "Outdoor parking", joins: [{ id: "trail" }] });
  });

  it("keeps only supported course IDs and reloads the canonical track", async () => {
    const unsupported = { ...newIndoorFollowUp("New"), courseSource: { kind: "gpx" as const, name: "Unmapped" }, distanceKm: 50 };
    expect(await validateFollowUpCourse(unsupported, "removed-id")).not.toHaveProperty("courseSource");
    const valid = await validateFollowUpCourse(unsupported, "builtin_hangang");
    expect(valid.courseSource).toMatchObject({ id: "builtin_hangang", kind: "builtin" });
    expect(valid.courseTrack?.points.length).toBeGreaterThan(1);
    const disconnected = { ...valid, courseTrack: { ...valid.courseTrack!, segmentStarts: [0, 1] } };
    const repaired = await validateFollowUpCourse(disconnected, "builtin_hangang");
    expect(repaired.courseTrack).toEqual(valid.courseTrack);
  });
});
