import { fireEvent, render, screen, within } from "@testing-library/react";
import { doc } from "firebase/firestore";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearDocData, setCallableImplementation, setCollectionDocs, setDocData, simulateLogin } from "../../__tests__/mocks/firebase";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import ClubDetailSurface from "../../embedded/surfaces/ClubDetailSurface";
import GroupDashboardPage from "./GroupDashboardPage";

const membership = vi.hoisted(() => ({ role: "member" as "member" | null }));
vi.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { uid: "viewer" }, loading: false }),
}));
vi.mock("../../hooks/useGroup", () => ({
  useGroup: () => ({ group: { id: "club-1", name: "Fixture club", visibility: "public" }, loading: false }),
  useGroupMemberRole: () => ({ role: membership.role, loading: false }),
  useGroupMembers: () => ({ members: [], loading: false }),
}));
vi.mock("../../hooks/useGroupRides", () => ({
  useGroupRideStats: () => ({ rides: [], loading: false }),
}));
vi.mock("../../hooks/useMobile", () => ({ useMobile: () => true }));
vi.mock("../../features/group/PublicCafeSchedulePanel", () => ({ default: () => null }));
vi.mock("../../services/eventDiscovery", () => ({
  getVisibleEventPage: async () => ({ docs: [], nextCursor: null }),
}));
vi.mock("../../hooks/useMyClubHome", () => ({ useMyClubSeen: () => undefined }));
vi.mock("../../contexts/DialogContext", () => ({ useDialog: () => ({ confirm: async () => true }) }));

const postPath = "groups/club-1/posts";
const embeddedServices = { firestore: {}, auth: { currentUser: { uid: "viewer" } } } as FirebaseServices;
const samplePost = (kind: "announcement" | "post", content: string) => ({
  kind, content, authorName: "Fixture author",
});

function CurrentLocation() {
  const { pathname, search } = useLocation();
  return <output aria-label="Current URL">{pathname}{search}</output>;
}

function openNews(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/:lang/club/:groupId/news" element={<GroupDashboardPage />} />
        <Route path="/:lang/embed/clubs/:groupId/*" element={
          <FirebaseServicesProvider services={embeddedServices}>
            <ClubDetailSurface retryKey={0} onReady={vi.fn()} onError={vi.fn()} />
          </FirebaseServicesProvider>
        } />
      </Routes>
      <CurrentLocation />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  membership.role = "member";
  vi.mocked(doc).mockClear();
  setCollectionDocs(postPath, [
    { id: "notice", ...samplePost("announcement", "Recent announcement") },
    { id: "post", ...samplePost("post", "Recent member post") },
    ...Array.from({ length: 3 }, (_, index) => ({
      id: `filler-${index}`, ...samplePost("post", `Other recent post ${index}`),
    })),
  ]);
});

describe.each([
  ["browser", "/ko/club/club-1/news"],
  ["app embed", "/ko/embed/clubs/club-1/news"],
])("%s club news post links", (_, path) => {
  it("shows a recent announcement from the list without an extra document read", async () => {
    openNews(`${path}?postId=notice`);
    const item = await screen.findByRole("listitem");
    expect(within(item).getByText("Recent announcement")).toBeVisible();
    expect(within(item).getByText("공지")).toBeVisible();
    expect(screen.queryByText("Recent member post")).not.toBeInTheDocument();
    expect(vi.mocked(doc).mock.calls.some(([, root, group, subcollection]) =>
      root === "groups" && group === "club-1" && subcollection === "posts")).toBe(false);
  });

  it("looks up an older member post in the same club and offers the list after deletion", async () => {
    setDocData(`${postPath}/older`, samplePost("post", "Older member post"));
    const address = `${path}?postId=older&from=notification`;
    const view = openNews(address);
    expect(await screen.findByText("Older member post")).toBeVisible();
    if (path.includes("/embed/")) {
      expect(doc).toHaveBeenCalledWith(embeddedServices.firestore, "groups", "club-1", "posts", "older");
    }

    view.unmount();
    clearDocData(`${postPath}/older`);
    openNews(address);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText("Older member post")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "소식 목록으로 돌아가기" }));
    expect(await screen.findByText("Recent member post")).toBeVisible();
    expect(screen.getByText("Recent announcement")).toBeVisible();
    expect(screen.getByLabelText("Current URL")).toHaveTextContent(`${path}?from=notification`);
  });

  it("offers the news list to nonmembers without reading the target", async () => {
    membership.role = null;
    setDocData(`${postPath}/private`, samplePost("post", "Private post"));
    openNews(`${path}?postId=private`);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText("Private post")).not.toBeInTheDocument();
    expect(vi.mocked(doc).mock.calls.some(([, root, group, subcollection]) =>
      root === "groups" && group === "club-1" && subcollection === "posts")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "소식 목록으로 돌아가기" }));
    expect(await screen.findByRole("heading", { name: "Fixture club" })).toBeVisible();
    expect(screen.queryByText("Recent member post")).not.toBeInTheDocument();
  });
});

it("keeps the normal latest-posts entry when there is no identifier", async () => {
  openNews("/ko/club/club-1/news");
  expect(await screen.findByText("Recent announcement")).toBeVisible();
  expect(screen.getByText("Recent member post")).toBeVisible();
  expect(screen.queryByRole("button", { name: "소식 목록으로 돌아가기" })).not.toBeInTheDocument();
});

it("refreshes the linked view after a member deletes their own older post", async () => {
  const path = `${postPath}/owned`;
  simulateLogin({ uid: "viewer" });
  setDocData(path, { ...samplePost("post", "My older post"), authorId: "viewer" });
  setCallableImplementation("deleteGroupPost", () => {
    clearDocData(path);
    return { data: { success: true } };
  });
  openNews("/ko/club/club-1/news?postId=owned");
  expect(await screen.findByText("My older post")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "삭제" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("My older post")).not.toBeInTheDocument();
});
