import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logClientError } from "../../services/errorLogger";
import MeetingInviteShare, { meetingInviteUrl } from "./MeetingInviteShare";
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => ({ scope: "embedded" }) }));
const invite = vi.hoisted(() => ({ code: "", status: "failed" }));
vi.mock("../../hooks/useGroupInviteCode", () => ({
  useGroupInviteCode: (_group?: string, manager?: string) => manager ? invite : { code: "", status: "denied" },
}));
const props = { groupId: "club", eventId: "event", title: "주말 라이딩", date: "2026-11-22", time: "09:00", place: "한강", en: false };
afterEach(() => { invite.code = ""; invite.status = "failed"; vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe("meeting invitations", () => {
  it("creates an encoded compact link without session information", () => {
    expect(meetingInviteUrl("https://orider.co.kr/", "a/b", "c?d", true)).toBe("https://orider.co.kr/en/m/a%2Fb/c%3Fd");
  });
  it.each([
    ["owner", "ABCD-2345", "?invite=ABCD2345"],
    [undefined, "ABCD-2345", ""],
    ["owner", "", ""],
  ])("copies a code only when a manager has a usable code", async (inviteManagerUid, code, query) => {
    invite.code = code;
    invite.status = code ? "ready" : "failed";
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<MeetingInviteShare {...props} inviteManagerUid={inviteManagerUid} />);
    fireEvent.click(screen.getByRole("button", { name: "초대 링크 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/ko/m/club/event${query}`));
  });
  it("copies only the link when requested", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<MeetingInviteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "초대 링크 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/ko/m/club/event`));
    expect(await screen.findByText("초대 링크를 복사했어요.")).toBeInTheDocument();
  });
  it("opens the native share sheet with invitation details", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    render(<MeetingInviteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "공유" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: props.title, text: expect.stringContaining("2026-11-22 09:00 · 한강"), url: `${window.location.origin}/ko/m/club/event` })));
  });
  it("copies the full invitation when native sharing is unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<MeetingInviteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "공유" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("클럽 가입 및 참가 신청")));
  });
  it("keeps a selectable link when clipboard permission is denied", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    render(<MeetingInviteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "초대 링크 복사" }));
    expect(await screen.findByText("아래 링크를 길게 누르거나 선택해 복사해주세요.")).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith("MeetingInviteShare", expect.any(Error), expect.objectContaining({ action: "copy", eventId: "event" }), expect.objectContaining({ scope: "embedded" }));
    expect(screen.getByRole("link")).toHaveAttribute("href", `${window.location.origin}/ko/m/club/event`);
  });
  it("treats cancelled sharing as a normal action", async () => {
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError")) });
    render(<MeetingInviteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "공유" }));
    await waitFor(() => expect(navigator.share).toHaveBeenCalled());
    expect(logClientError).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
  it("logs a native share failure without claiming success", async () => {
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(new Error("denied")) });
    render(<MeetingInviteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "공유" }));
    expect(await screen.findByText("공유하지 못했어요. 초대 링크 복사를 눌러주세요.")).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith("MeetingInviteShare", expect.any(Error), expect.objectContaining({ action: "share" }), expect.anything());
  });
});
