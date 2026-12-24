// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import copy from "../../i18n/resources/ko/clubMeeting.json";
import { loadBuiltinCoursePlan, BUILTIN_COURSES } from "./builtinCourseCatalog";
import { createSeed, type Meeting } from "./domain";
import {
  checkOfficialRoute, loadIndoorCatalog, loadIndoorCoursePlan, officialIndoorCourse, sameCourseRoute,
} from "./indoorCourseCatalog";
import { newIndoorFollowUp } from "./meetingCopy";
import { applyCoursePlan } from "./meetingCoursePlan";
import ReopenMeetingForm from "./ReopenMeetingForm";

const callables = vi.hoisted(() => ({ getIndoorCourseCatalog: vi.fn(), getIndoorContent: vi.fn() }));
vi.mock("firebase/functions", async importOriginal => ({
  ...await importOriginal<typeof import("firebase/functions")>(),
  getFunctions: () => ({}),
  httpsCallable: (_: unknown, name: keyof typeof callables) => async (data: unknown) => ({ data: await callables[name](data) }),
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));

const services = () => ({
  auth: { currentUser: { uid: "owner" } }, functions: { app: {} }, ensureAppCheckReady: async () => {},
}) as unknown as FirebaseServices;
const entry = (id: string, order: number, listed = true) => ({
  id, courseId: `builtin_${id}`, order, listed,
  names: { ko: `${id} 코스`, en: id }, descriptions: { ko: "설명", en: "description" },
});
const catalog = (...courses: ReturnType<typeof entry>[]) => ({ unchanged: false, digest: "a".repeat(64), courses });
const content = (id: string, shift = 0) => ({
  packJson: JSON.stringify({ courseId: `builtin_${id}`, points: [
    { latitude: 37 + shift, longitude: 127, elevationM: 10 }, { latitude: 37.01 + shift, longitude: 127.01, elevationM: 30 },
  ] }),
});
const previousRoute: Meeting = {
  ...newIndoorFollowUp("지난 모임"), courseSource: { kind: "builtin", id: "builtin_hangang", name: "한강 자전거길" },
  courseTrack: { fileName: "old.gpx", distanceKm: 1, points: [{ lat: 36, lon: 127 }, { lat: 36.01, lon: 127 }] },
  distanceKm: 1,
};

beforeEach(() => {
  callables.getIndoorCourseCatalog.mockResolvedValue(catalog(entry("hangang", 1)));
  callables.getIndoorContent.mockResolvedValue(content("hangang"));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); localStorage.clear(); });

describe("공식 실내 코스 목록", () => {
  it("shows only listed server courses in order", async () => {
    callables.getIndoorCourseCatalog.mockResolvedValue(catalog(entry("b", 2), entry("hidden", 0, false), entry("a", 1)));
    const result = await loadIndoorCatalog(services());
    expect(result.courses.map(course => course.id)).toEqual(["builtin_a", "builtin_b"]);
    expect(officialIndoorCourse(result, "builtin_hidden")).toBe("unavailable");
  });

  it.each([
    ["an empty list", () => Promise.resolve(catalog())],
    ["only unlisted courses", () => Promise.resolve(catalog(entry("new", 1, false)))],
    ["a failed call", () => Promise.reject(new Error("unavailable"))],
    ["an unexpected shape", () => Promise.resolve({ courses: "broken" })],
  ])("uses the bundled list for %s", async (_case, reply) => {
    callables.getIndoorCourseCatalog.mockImplementation(reply);
    expect((await loadIndoorCatalog(services())).courses).toBe(BUILTIN_COURSES);
  });

  it("sends the digest and keeps the cached list when unchanged", async () => {
    const shared = services();
    await loadIndoorCatalog(shared);
    callables.getIndoorCourseCatalog.mockResolvedValue({ unchanged: true, digest: "a".repeat(64) });
    expect((await loadIndoorCatalog(shared)).courses.map(course => course.id)).toEqual(["builtin_hangang"]);
    expect(callables.getIndoorCourseCatalog).toHaveBeenLastCalledWith({ digest: "a".repeat(64) });
  });

  it("builds a meeting route for a server-only course", async () => {
    callables.getIndoorCourseCatalog.mockResolvedValue(catalog(entry("new_hill", 1)));
    callables.getIndoorContent.mockResolvedValue(content("new_hill"));
    const shared = services();
    const [course] = (await loadIndoorCatalog(shared)).courses;
    const plan = await loadIndoorCoursePlan(course!, shared);
    expect(callables.getIndoorContent).toHaveBeenCalledWith({ id: "new_hill" });
    expect(plan.source).toEqual({ kind: "builtin", id: "builtin_new_hill", name: "new_hill 코스" });
    expect(plan.track!.points).toEqual([{ lat: 37, lon: 127, ele: 10 }, { lat: 37.01, lon: 127.01, ele: 30 }]);
  });
});

describe("이전 경로와 공식 경로", () => {
  it("compares geometry rather than file details", () => {
    const track = previousRoute.courseTrack!;
    const moved = (point: object) => ({ ...track, points: [{ ...track.points[0]!, ...point }, track.points[1]!] });
    expect(sameCourseRoute(track, { ...track, fileName: "other.gpx", segmentStarts: [0] })).toBe(true);
    expect(sameCourseRoute(track, moved({ lat: 36.00001 }))).toBe(false);
    expect(sameCourseRoute(track, moved({ ele: 5 }))).toBe(false);
    expect(sameCourseRoute(track, { ...track, points: [...track.points].reverse() })).toBe(false);
    expect(sameCourseRoute(moved({ ele: 5 }), moved({ ele: 5.9 }))).toBe(true);
  });

  it("keeps a differing route and offers the official one", async () => {
    const result = await checkOfficialRoute(previousRoute, "builtin_hangang", services());
    expect(result.meeting).toBe(previousRoute);
    expect(result.choice?.official.courseTrack?.points[0]?.lat).toBe(37);
  });

  it("does not ask when the routes match", async () => {
    callables.getIndoorCourseCatalog.mockRejectedValue(new Error("unavailable"));
    const same = applyCoursePlan(newIndoorFollowUp("x"), await loadBuiltinCoursePlan(BUILTIN_COURSES[0]!));
    expect(await checkOfficialRoute(same, "builtin_hangang", services())).toEqual({ meeting: same });
  });

  it("keeps the previous route when the official one cannot be read", async () => {
    callables.getIndoorContent.mockRejectedValue(new Error("unavailable"));
    expect(await checkOfficialRoute(previousRoute, "builtin_hangang", services()))
      .toEqual({ meeting: previousRoute, compareFailed: true });
  });

  it("clears a course the server no longer accepts", async () => {
    callables.getIndoorCourseCatalog.mockResolvedValue(catalog(entry("hangang", 1, false)));
    expect((await checkOfficialRoute(previousRoute, "builtin_hangang", services())).meeting.courseSource).toBeUndefined();
  });
});

describe("모임 다시 열기", () => {
  const reopen = async (onSave: (meeting: Meeting) => void) => {
    render(<MemoryRouter><FirebaseServicesProvider services={services()}>
      <ReopenMeetingForm source={{ ...previousRoute, date: "2030-10-20" }} draftNamespace="reopen" state={createSeed()}
        onSave={onSave} onClose={vi.fn()} />
    </FirebaseServicesProvider></MemoryRouter>);
    await screen.findByRole("button", { name: copy.indoorRoute.keep });
  };
  const publish = () => {
    fireEvent.click(document.getElementById("reopen-date")!);
    fireEvent.click(screen.getByRole("button", { name: "정하기" }));
    fireEvent.click(screen.getByRole("button", { name: copy.journey.publish }));
  };

  it("saves the previous route unless the host picks the official one", async () => {
    const onSave = vi.fn();
    await reopen(onSave);
    publish();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0].courseTrack.points[0].lat).toBe(36);
  });

  it("saves the official route after the host picks it", async () => {
    const onSave = vi.fn();
    await reopen(onSave);
    fireEvent.click(screen.getByRole("button", { name: copy.indoorRoute.useOfficial }));
    publish();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0].courseTrack.points[0].lat).toBe(37);
  });
});
