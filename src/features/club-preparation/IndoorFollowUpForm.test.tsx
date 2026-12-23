import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import copy from "../../i18n/resources/ko/clubMeeting.json";
import type { ClubMeetingSnapshot } from "../../services/clubMeetings";
import { createSeed } from "./domain";
import IndoorFollowUpForm from "./IndoorFollowUpForm";
import { newClubMeeting, newIndoorFollowUp } from "./meetingCopy";
import { draftScope, readDraft, writeDraft } from "./meetingDrafts";
import { updateIndoorFollowUpRequest, type IndoorFollowUpRequest } from "./indoorFollowUpRequest";
import { SERVER_START_NOT_FUTURE_MESSAGE } from "./meetingSchedule";

const api = vi.hoisted(() => ({ createClubMeeting: vi.fn(), getClubMeetingSnapshot: vi.fn() }));
vi.mock("./useClubMeetingsApi", () => ({ useClubMeetingsApi: () => api }));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../../contexts/FirebaseServicesContext", () => {
  const services = { auth: { currentUser: { uid: "owner" } } };
  return { useFirebaseServices: () => services };
});
vi.mock("./indoorFollowUpRequest", async importOriginal => ({
  ...await importOriginal<typeof import("./indoorFollowUpRequest")>(),
  updateIndoorFollowUpRequest: vi.fn(),
}));
vi.mock("./indoorFollowUp", async importOriginal => ({
  ...await importOriginal<typeof import("./indoorFollowUp")>(),
  validateFollowUpCourse: vi.fn(async (meeting: import("./domain").Meeting) => ({ meeting })),
}));
vi.mock("./MeetingForm", () => ({
  default: ({ initial, draftNamespace, onSave }: React.ComponentProps<typeof import("./MeetingForm").default>) => {
    const scope = `${draftNamespace}.${draftScope(initial, false)}`;
    const recovered = readDraft(scope);
    return <>
      <input aria-label="Title" defaultValue={initial.title} onChange={event => {
        const meeting = { ...initial, title: event.target.value };
        writeDraft(scope, meeting, undefined, undefined, recovered.indoorMinutes, recovered.originalIndoorCourseId);
      }} />
      <output>{recovered.indoorMinutes}</output>
      <button onClick={() => {
        const meeting = readDraft(scope).meeting ?? initial;
        const duration = `예상 주행 시간 ${recovered.indoorMinutes}분(개설자 예상)`;
        void Promise.resolve(onSave({ ...meeting, description: duration }, undefined, recovered.originalIndoorCourseId)).catch(() => {});
      }}>Save draft</button>
    </>;
  },
}));

const uid = "owner";
const groupId = "club";
const eventId = "outdoor";
const namespace = "owner.club.outdoor.indoor";
const source = { status: "OPEN", provider: "club-lara", title: "Riverside", date: "2030-10-19", time: "08:00" } as const;
const courseId = "builtin_hangang";
const snapshot: ClubMeetingSnapshot = {
  eventId, groupId, revision: 1, isHost: false, rideStatus: "OPEN", members: [],
  meeting: { ...newClubMeeting(), venue: "outdoor", title: source.title, date: source.date },
};
const meeting = {
  ...newIndoorFollowUp("Indoor ride"), date: "2030-10-20", time: "20:00",
  capacity: 10, place: "Indoor ride", courseSource: { kind: "builtin", name: "Riverside", id: courseId } as const,
};

function setup(attempts: number, hasDraft = true) {
  let stored: IndoorFollowUpRequest = {
    id: "original-request",
    ...(attempts > 0 && {
      meeting: { ...meeting, description: "예상 주행 시간 45분(개설자 예상)" }, attempts, originalCourseId: courseId,
    }),
  };
  if (hasDraft) writeDraft(`${namespace}.${stored.id}.${draftScope(meeting, false)}`, meeting, undefined, undefined, "45", courseId);
  vi.mocked(updateIndoorFollowUpRequest).mockImplementation(async (_scope, update) => {
    stored = update(stored);
    return stored;
  });
  api.getClubMeetingSnapshot.mockResolvedValue(snapshot);
  const onOpen = vi.fn();
  render(<MemoryRouter><IndoorFollowUpForm uid={uid} groupId={groupId} eventId={eventId} source={source}
    state={createSeed()} readConversion={() => ({ provider: "club-lara", builtinCourseId: courseId })}
    onClose={vi.fn()} onOpen={onOpen} /></MemoryRouter>);
  return { stored: () => stored, update: (value: Partial<IndoorFollowUpRequest>) => { stored = { ...stored, ...value }; }, onOpen };
}

async function retry() {
  const button = await screen.findByRole("button", { name: copy.indoorFollowUp.retrySave });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

afterEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});

it.each([true, false])("restores editing after a lost send and invalid retry (local draft %s)", async hasDraft => {
  const { stored, onOpen } = setup(hasDraft ? 0 : 1, hasDraft);
  if (hasDraft) api.createClubMeeting.mockRejectedValueOnce({ code: "functions/unavailable" });
  api.createClubMeeting.mockRejectedValueOnce({ code: "functions/invalid-argument" })
    .mockResolvedValueOnce({ eventId: "created" });
  if (hasDraft) fireEvent.click(await screen.findByRole("button", { name: "Save draft" }));
  await retry();
  const title = await screen.findByRole("textbox", { name: "Title" });
  expect(title).toHaveValue(meeting.title);
  expect(screen.getByText("45")).toBeVisible();
  if (hasDraft) expect(api.createClubMeeting.mock.calls[1]).toEqual(api.createClubMeeting.mock.calls[0]);
  expect(stored().id).not.toBe("original-request");

  fireEvent.change(title, { target: { value: "Corrected ride" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith("created"));
  expect(api.createClubMeeting).toHaveBeenLastCalledWith(groupId, expect.objectContaining({ title: "Corrected ride" }), stored().id);
});

it("keeps the original request if the server rejects a retry after the start time", async () => {
  const { stored } = setup(1);
  api.createClubMeeting.mockRejectedValueOnce(Object.assign(new Error(SERVER_START_NOT_FUTURE_MESSAGE), { code: "invalid-argument" }));
  await retry();
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(stored()).toMatchObject({ id: "original-request", attempts: 2 });
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
});

it("keeps the completed result recorded by another send", async () => {
  const { onOpen, update, stored } = setup(1);
  api.createClubMeeting.mockImplementationOnce(async () => {
    update({ eventId: "already-created" });
    throw { code: "invalid-argument" };
  });
  await retry();
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith("already-created"));
  expect(stored()).toMatchObject({ id: "original-request", eventId: "already-created" });
});

it("retains the frozen request if restoring the draft fails", async () => {
  const { stored } = setup(1);
  api.createClubMeeting.mockRejectedValueOnce({ code: "invalid-argument" });
  const put = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("quota"); });
  try {
    await retry();
    expect(await screen.findByText(copy.indoorFollowUp.storage)).toBeVisible();
    expect(stored()).toMatchObject({ id: "original-request", meeting: { title: meeting.title }, attempts: 2 });
  } finally {
    put.mockRestore();
  }
});
