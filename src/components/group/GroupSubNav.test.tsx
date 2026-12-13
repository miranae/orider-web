import { fireEvent, screen } from "@testing-library/react";
import { Route, Routes, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { EmbeddedHostCapabilitiesContext, EmbeddedNavigationContext } from "../../embedded/EmbeddedNavigationContext";
import GroupSubNav from "./GroupSubNav";
import type { Group } from "@shared/types";

const group = {
  id: "group-1",
  name: "테스트 그룹",
  description: "함께 달리는 그룹",
  creatorId: "leader-1",
  memberCount: 3,
} as Group;

describe("GroupSubNav", () => {
  it("provides one localized route back to the club list", () => {
    renderWithProviders(
      <Routes>
        <Route path="/:lang/club/:groupId" element={<GroupSubNav group={group} isCreator={false} />} />
      </Routes>,
      { route: "/ko/club/group-1" },
    );

    expect(screen.getByRole("navigation", { name: "클럽 탐색" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← 클럽 목록" })).toHaveAttribute("href", "/ko/clubs");
    expect(screen.queryByRole("link", { name: "전체 이벤트" })).not.toBeInTheDocument();
  });
  it("does not carry a members-only section to other tabs and preserves other query filters", () => {
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/members" element={<GroupSubNav group={group} isCreator />} /></Routes>,{route:"/ko/club/group-1/members?section=leadership&sport=bike"});
    expect(screen.getByRole("link",{name:"운영"})).toHaveAttribute("href","/ko/club/group-1/settings?sport=bike");
    expect(screen.getByRole("link",{name:"소식"})).toHaveAttribute("href","/ko/club/group-1/news?sport=bike");
  });
  it.each(["new", "meeting-1", "meeting-1/edit"])("keeps the meetings tab selected on %s without changing its list destination", (page) => {
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/*" element={<GroupSubNav group={group} isCreator />} /></Routes>, {route:`/ko/club/group-1/meetings/${page}?copyFrom=source-1&section=leadership&sport=bike&bike=road`});
    expect(screen.getByRole("link", {name:"모임"})).toHaveAttribute("aria-current","page");
    expect(screen.getByRole("link", {name:"모임"})).toHaveAttribute("href","/ko/club/group-1?sport=bike&bike=road");
    expect(screen.getByRole("link", {name:"소식"})).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", {name:"운영"})).toHaveAttribute("href","/ko/club/group-1/settings?sport=bike&bike=road");
  });
  it("preserves normal event and member tab matching", () => {
    const view=renderWithProviders(<Routes><Route path="/:lang/club/:groupId/*" element={<GroupSubNav group={group} isCreator={false}/>} /></Routes>,{route:"/ko/club/group-1/events"});
    expect(screen.getByRole("link",{name:"모임"})).toHaveAttribute("aria-current","page");view.unmount();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/*" element={<GroupSubNav group={group} isCreator={false}/>} /></Routes>,{route:"/ko/club/group-1/members"});
    expect(screen.getByRole("link",{name:"모임"})).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link",{name:"멤버"})).toHaveAttribute("aria-current","page");
  });
  it.each(["", "/news", "/events", "/members", "/rides", "/week", "/settings", "/meetings/meeting-1"])("keeps club identity identical on %s", (page) => {
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/*" element={<GroupSubNav group={group} isCreator />} /></Routes>, {route:`/ko/club/group-1${page}`});
    expect(screen.getAllByRole("heading", {level:1})).toHaveLength(1);
    expect(screen.getByRole("heading", {level:1})).toHaveTextContent(group.name);
    expect(screen.getByText(group.description!)).toBeInTheDocument();
    expect(screen.getByText("멤버 3명")).toBeInTheDocument();
    // 공유는 글자 없는 아이콘 버튼 — 이름은 aria-label·title 로만 준다
    const share = screen.getByRole("button", {name:"공유"});
    expect(share).toHaveClass("ds-btn--icon-only");
    expect(share).toHaveAttribute("title", "공유");
    expect(share).toHaveTextContent("");
    expect(share.parentElement).toBe(screen.getByRole("heading", { level: 1 }).parentElement);
  });
  it("keeps the embedded news and meetings navigation inside the same club session", () => {
    renderWithProviders(<Routes><Route path="/:lang/embed/clubs/:groupId/*" element={<GroupSubNav group={group} isCreator={false} compact />} /></Routes>, { route: "/ko/embed/clubs/group-1/news" });
    expect(screen.getByRole("link", { name: "소식", exact: true })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "소식", exact: true })).toHaveAttribute("href", "/ko/embed/clubs/group-1/news");
    expect(screen.getByRole("link", { name: "모임", exact: true })).toHaveAttribute("href", "/ko/embed/clubs/group-1");
    expect(screen.queryByText(group.description!)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "모임 만들기" })).not.toBeInTheDocument();
  });

});

it.each([
  { prefix: "/ko", route: "club", embedded: false, result: "소식" },
  { prefix: "/ko/embed", route: "clubs", embedded: true, result: "클럽 목록 화면" },
])("TC-1-11 / TC-1-15: two club tabs keep browser back semantics in $route", ({ prefix, route, embedded, result }) => {
  const path = `${prefix}/${route}/group-1`;
  function Flow() {
    const navigate = useNavigate();
    const nav = <GroupSubNav group={group} isCreator={false} />;
    return <>
      <button onClick={() => navigate(path)}>Open club</button>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <Routes>
        <Route path="/ko/clubs" element={<h1>클럽 목록 화면</h1>} />
        <Route path={`${prefix}/${route}/:groupId/*`} element={embedded ? <EmbeddedNavigationContext.Provider value={() => {}}>{nav}</EmbeddedNavigationContext.Provider> : nav} />
      </Routes>
    </>;
  }
  renderWithProviders(<Flow />, { route: "/ko/clubs" });
  fireEvent.click(screen.getByText("Open club"));
  fireEvent.click(screen.getByRole("link", { name: "소식", exact: true }));
  fireEvent.click(screen.getByRole("link", { name: "멤버", exact: true }));
  fireEvent.click(screen.getByText("Browser back"));
  if (embedded) expect(screen.getByRole("heading", { name: result })).toBeInTheDocument();
  else expect(screen.getByRole("link", { name: result, exact: true })).toHaveAttribute("aria-current", "page");
});

it.each([[[]], [["host.webBack.v2"]], [["host.webBack.v1"]]])("negotiates the club list row with capabilities %j", (capabilities) => {
  renderWithProviders(<EmbeddedHostCapabilitiesContext.Provider value={capabilities}>
    <Routes><Route path="/:lang/embed/clubs/:groupId" element={<GroupSubNav group={group} isCreator={false} />} /></Routes>
  </EmbeddedHostCapabilitiesContext.Provider>, { route: "/ko/embed/clubs/group-1" });
  const back = screen.queryByRole("link", { name: "← 클럽 목록" });
  if (capabilities.includes("host.webBack.v1")) expect(back).not.toBeInTheDocument();
  else expect(back).toHaveAttribute("href", "/ko/clubs");
});
