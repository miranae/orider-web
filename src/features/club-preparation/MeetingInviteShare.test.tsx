import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { callMeetingInvite, reportMeetingInviteFailure } from "../group/meetingInviteApi";
import MeetingInviteShare from "./MeetingInviteShare";

const services = vi.hoisted(() => ({ auth: { currentUser: { uid: "member" } } }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => services }));
vi.mock("../group/meetingInviteApi", () => ({ callMeetingInvite: vi.fn(), reportMeetingInviteFailure: vi.fn() }));

const token = "aB_-" + "a".repeat(39);
const props = { groupId: "club", eventId: "event", title: "주말 라이딩", date: "2026-11-22", time: "09:00", uid: "member", role: "member" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("lets an ordinary member share a newly issued link and reuses it for copying", async () => {
  vi.mocked(callMeetingInvite).mockResolvedValue({ token, expiresAtMs: Date.now() + 60_000, useLimit: 20 });
  const share = vi.fn().mockResolvedValue(undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { share, clipboard: { writeText } });
  render(<MeetingInviteShare {...props} />);
  expect(callMeetingInvite).not.toHaveBeenCalled();
  const url = `${window.location.origin}/ko/m/club/event?invite=${token}`;
  fireEvent.click(screen.getByRole("button", { name: "공유" }));
  await waitFor(() => expect(share).toHaveBeenCalledWith(expect.objectContaining({ url, text: expect.stringContaining("2026-11-22 09:00") })));
  fireEvent.click(screen.getByRole("button", { name: "초대 링크 복사" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(url));
  expect(callMeetingInvite).toHaveBeenCalledExactlyOnceWith(services, "createClubMeetingInvite", { groupId: "club", meetingId: "event" });
});

it("does not copy a tokenless link when issuance fails", async () => {
  vi.mocked(callMeetingInvite).mockRejectedValue(new Error("issuance failed"));
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<MeetingInviteShare {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "초대 링크 복사" }));
  await screen.findByText("초대 링크를 발급하지 못했어요. 다시 시도해 주세요.");
  expect(writeText).not.toHaveBeenCalled();
  expect(reportMeetingInviteFailure).toHaveBeenCalledWith("issue", expect.any(Error), services);
});

it("offers a selectable link when neither sharing nor copying is permitted", async () => {
  vi.mocked(callMeetingInvite).mockResolvedValue({ token, expiresAtMs: Date.now() + 60_000, useLimit: 20 });
  const denied = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
  vi.stubGlobal("navigator", { share: denied, clipboard: { writeText: denied } });
  render(<MeetingInviteShare {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "공유" }));
  expect(await screen.findByRole("textbox")).toHaveValue(`${window.location.origin}/ko/m/club/event?invite=${token}`);
  expect(reportMeetingInviteFailure).toHaveBeenCalledWith("share", expect.any(DOMException), services);
  expect(reportMeetingInviteFailure).toHaveBeenCalledWith("copy", expect.any(DOMException), services);
});


it("does not copy a link when the viewer leaves the meeting during issuance", async () => {
  let complete!: (value: { token: string; expiresAtMs: number; useLimit: number }) => void;
  vi.mocked(callMeetingInvite).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { unmount } = render(<MeetingInviteShare {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "초대 링크 복사" }));
  expect(callMeetingInvite).toHaveBeenCalledOnce();
  unmount();
  await act(async () => complete({ token, expiresAtMs: Date.now() + 60_000, useLimit: 20 }));
  expect(writeText).not.toHaveBeenCalled();
});

it("issues a fresh invite when the previously shared token expires", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const nextToken = "bC_-" + "b".repeat(39);
  vi.mocked(callMeetingInvite)
    .mockResolvedValueOnce({ token, expiresAtMs: now + 60_000, useLimit: 20 })
    .mockResolvedValueOnce({ token: nextToken, expiresAtMs: now + 120_000, useLimit: 20 });
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    render(<MeetingInviteShare {...props} />);
    const copy = screen.getByRole("button", { name: "초대 링크 복사" });
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    clock.mockReturnValue(now + 60_000);
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(
      `${window.location.origin}/ko/m/club/event?invite=${nextToken}`,
    ));
    expect(callMeetingInvite).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});
