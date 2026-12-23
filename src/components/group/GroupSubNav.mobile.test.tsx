import { fireEvent, screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import GroupSubNav from "./GroupSubNav";
import type { Group } from "@shared/types";

vi.mock("../../hooks/useMobile", () => ({ useMobile: () => true }));
const session = vi.hoisted(() => ({ uid: null as string | null, role: null as string | null }));
vi.mock("../../contexts/AuthContext", async (original) => ({ ...(await original()), useAuth: () => ({ user: session.uid ? { uid: session.uid } : null }) }));
vi.mock("../../hooks/useGroup", () => ({ useGroupMemberRole: () => ({ role: session.role }) }));

const bikeClub = { id: "group-1", name: "미라내 라이딩", description: "주말 라이딩", creatorId: "leader-1", memberCount: 42 } as Group;
const runClub = { ...bikeClub, sports: ["run"], discipline: "run" } as Group;

function show(group: Group, path: string, isCreator = false, pattern = "/:lang/club/:groupId/*") {
  return renderWithProviders(<Routes><Route path={pattern} element={<GroupSubNav group={group} isCreator={isCreator} compact />} /></Routes>, { route: path });
}

beforeEach(() => { session.uid = null; session.role = null; });

describe("GroupSubNav phone location", () => {
  it.each([["/members", "멤버"], ["/settings/", "운영"]])("titles %s without selecting a tab", (page, title) => {
    show(bikeClub, `/ko/club/group-1${page}`, true);
    expect(screen.getByRole("heading", { level: 2, name: title })).toBeInTheDocument();
    expect(screen.getAllByRole("link").filter((link) => ["모임", "소식", "활동"].includes(link.textContent ?? ""))).toHaveLength(3);
    expect(screen.queryByRole("link", { current: "page" })).not.toBeInTheDocument();
  });

  it.each([[false, 1], [true, 0]])("shows the club list link unless the screen has its own back link (%s)", (hasOwnBackLink, count) => {
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/*" element={<GroupSubNav group={bikeClub} isCreator={false} compact hasOwnBackLink={hasOwnBackLink} />} /></Routes>, { route: "/ko/club/group-1/meetings/meeting-1" });
    expect(screen.queryAllByRole("link", { name: "← 클럽 목록" })).toHaveLength(count);
    expect(screen.getByRole("heading", { level: 1, name: "미라내 라이딩" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "모임" })).toBeInTheDocument();
  });

  it("adds no title on a tab screen", () => {
    show(bikeClub, "/ko/club/group-1/news");
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  it.each([["member-1", "member"], ["leader-1", null]])("links the member count for %s", (uid, role) => {
    session.uid = uid; session.role = role;
    show(bikeClub, "/ko/club/group-1");
    expect(screen.getByRole("link", { name: "멤버 42명" })).toHaveAttribute("href", "/ko/club/group-1/members");
  });

  it.each([null, "outsider"])("keeps the member count as text for %s", (uid) => {
    session.uid = uid;
    show(bikeClub, "/ko/club/group-1");
    expect(screen.getByText("멤버 42명")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "멤버 42명" })).not.toBeInTheDocument();
  });
});

describe("GroupSubNav phone tabs", () => {
  it("shows three tabs and moves members, settings and share into the header menu", () => {
    show(bikeClub, "/ko/club/group-1", true);
    const tabs = screen.getAllByRole("link").filter((link) => ["모임", "소식", "활동"].includes(link.textContent ?? ""));
    expect(tabs.map((link) => link.textContent)).toEqual(["모임", "소식", "활동"]);
    expect(screen.getByRole("link", { name: "활동" })).toHaveAttribute("href", "/ko/club/group-1/rides");
    expect(screen.queryByRole("link", { name: "공동 기록" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "함께한 이번 주" })).not.toBeInTheDocument();

    const menu = screen.getByRole("button", { name: "클럽 메뉴" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "멤버" })).toHaveAttribute("href", "/ko/club/group-1/members");
    expect(screen.getByRole("link", { name: "운영" })).toHaveAttribute("href", "/ko/club/group-1/settings");
    expect(screen.getByRole("button", { name: "공유" })).toBeInTheDocument();
  });

  it.each(["", "아주 긴 소개 ".repeat(30)])("keeps the menu on the name row and the intro below it (%#)", (description) => {
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId" element={<GroupSubNav group={{ ...bikeClub, description }} isCreator={false} />} /></Routes>, { route: "/ko/club/group-1" });
    const row = screen.getByTestId("C1-0-1").parentElement!;
    expect(row).toContainElement(screen.getByRole("button", { name: "클럽 메뉴" }));
    expect(row).not.toContainElement(screen.getByText("멤버 42명"));
    if (description) expect(row).not.toContainElement(screen.getByText(description.trim()));
  });

  it("gives running clubs the activity tab on the week address", () => {
    show(runClub, "/ko/club/group-1");
    expect(screen.getByRole("link", { name: "활동" })).toHaveAttribute("href", "/ko/club/group-1/week");
    fireEvent.click(screen.getByRole("button", { name: "클럽 메뉴" }));
    expect(screen.queryByRole("link", { name: "운영" })).not.toBeInTheDocument();
  });

  it.each(["/rides", "/week", "/rides/ride-1"])("keeps the activity tab selected on %s", (page) => {
    show(bikeClub, `/ko/club/group-1${page}`);
    expect(screen.getByRole("link", { name: "활동" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps the embedded tabs and menu inside the club session", () => {
    show(bikeClub, "/ko/embed/clubs/group-1/news", false, "/:lang/embed/clubs/:groupId/*");
    expect(screen.getByRole("link", { name: "소식" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "활동" })).toHaveAttribute("href", "/ko/embed/clubs/group-1/rides");
    fireEvent.click(screen.getByRole("button", { name: "클럽 메뉴" }));
    expect(screen.getByRole("link", { name: "멤버" })).toHaveAttribute("href", "/ko/embed/clubs/group-1/members");
  });
});
