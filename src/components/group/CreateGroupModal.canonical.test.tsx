import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentUser, mockWriteBatch, simulateLogin } from "../../__tests__/mocks/firebase";
import { getGroupInviteCode } from "../../features/group/groupInviteAdmin";
import groupStrings from "../../i18n/resources/ko/group.json";
import CreateGroupModal from "./CreateGroupModal";

const { alert } = vi.hoisted(() => ({ alert: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: getCurrentUser() }) }));
vi.mock("../../contexts/DialogContext", () => ({ useDialog: () => ({ alert }) }));
vi.mock("../../features/group/groupInviteAdmin", () => ({ getGroupInviteCode: vi.fn() }));

beforeEach(() => { vi.clearAllMocks(); simulateLogin({ uid: "creator" }); });
describe("canonical invite creation stages", () => {
  it("reviews the entered club and access choices before creation without a fake invite step", () => {
    render(<CreateGroupModal open onClose={vi.fn()} onCreated={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: groupStrings["create.modalTitle"] })).toHaveAttribute("aria-modal", "true");
    fireEvent.change(screen.getByPlaceholderText(groupStrings["create.namePlaceholder"]), { target: { value: "Han River Riders" } });
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.next"] }));
    fireEvent.click(screen.getByRole("radio", { name: `${groupStrings["create.visibility.public"]} ${groupStrings["create.visibility.public.desc"]}` }));
    fireEvent.click(screen.getByRole("radio", { name: groupStrings["create.approval.manual"] }));
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.next"] }));
    expect(screen.getByRole("heading", { name: groupStrings["create.reviewHeading"] })).toBeInTheDocument();
    expect(screen.getByText("Han River Riders")).toBeInTheDocument();
    expect(screen.getByText(groupStrings["create.visibility.public"])).toBeInTheDocument();
    expect(screen.getByText(groupStrings["create.approval.manual"])).toBeInTheDocument();
    expect(screen.getByText(groupStrings["create.inviteAfterCreation"])).toBeInTheDocument();
    expect(screen.queryByText(groupStrings["create.inviteHelp"])).not.toBeInTheDocument();
    expect(getGroupInviteCode).not.toHaveBeenCalled();
  });

  it("supports keyboard selection for the club-kind radio group",()=>{
    render(<CreateGroupModal open onClose={vi.fn()} onCreated={vi.fn()}/>);
    const group=screen.getByRole("radiogroup",{name:groupStrings["create.kindLabel"]});
    const radios=within(group).getAllByRole("radio");radios[0]!.focus();fireEvent.keyDown(radios[0]!,{key:"ArrowRight"});
    expect(radios[1]).toHaveFocus();expect(radios[1]).toHaveAttribute("aria-checked","true");expect(radios[0]).toHaveAttribute("tabindex","-1");
    fireEvent.keyDown(radios[1]!,{key:"End"});expect(radios[3]).toHaveAttribute("aria-checked","true");
  });

  it("releases creation busy state without navigating an old account after the group write settles", async () => {
    const set = vi.fn();
    let finish!: () => void;
    const commit = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    mockWriteBatch.mockReturnValue({ set, commit, update: vi.fn() } as ReturnType<typeof mockWriteBatch>);
    const onCreated = vi.fn();
    const props = { open: true, onClose: vi.fn(), onCreated };
    const { rerender } = render(<CreateGroupModal {...props} />);
    fireEvent.change(screen.getByPlaceholderText(groupStrings["create.namePlaceholder"]), { target: { value: "QA Group" } });
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.next"] }));
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.next"] }));
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.submit"] }));
    await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
    simulateLogin({ uid: "next-account" });
    rerender(<CreateGroupModal {...props} />);
    await act(async () => finish());
    expect(onCreated).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: groupStrings["create.submit"] })).toBeEnabled();
  });

  it("navigates to the new club after the atomic write and defers invite issuance", async () => {
    const set = vi.fn();
    const commit = vi.fn().mockResolvedValue(undefined);
    mockWriteBatch.mockReturnValue({ set, commit, update: vi.fn() } as ReturnType<typeof mockWriteBatch>);
    const onCreated = vi.fn();
    render(<CreateGroupModal open onClose={vi.fn()} onCreated={onCreated} />);
    fireEvent.change(screen.getByPlaceholderText(groupStrings["create.namePlaceholder"]), { target: { value: "QA Group" } });
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.next"] }));
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.next"] }));
    fireEvent.click(screen.getByRole("button", { name: groupStrings["create.submit"] }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledTimes(3);
    expect(set.mock.calls[0][1]).not.toHaveProperty("inviteCode");
    expect(set.mock.calls[1][1]).toMatchObject({ userId: "creator", role: "leader" });
    expect(getGroupInviteCode).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });
});
