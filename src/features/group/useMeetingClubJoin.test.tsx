import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { clearMeetingInvite, stashMeetingInvite } from "./meetingInviteEntry";
import { useMeetingClubJoin } from "./useMeetingClubJoin";

afterEach(() => {
  clearMeetingInvite("club");
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("checks embedded approval after token acquisition and allows retry after interruption", async () => {
  window.history.replaceState(null, "", "/ko/embed/event/event/meeting/club/event?invite=ABCD2345");
  stashMeetingInvite();
  let approved = true;
  let issueToken!: (token: string) => void;
  const token = new Promise<string>(resolve => { issueToken = resolve; });
  const viewer = { uid: "test-uid", isAnonymous: false, getIdToken: vi.fn(() => token) };
  const services = {
    scope: "embedded",
    auth: { currentUser: viewer },
    functions: { app: { options: { projectId: "example-test" } } },
    getAppCheckToken: async () => "test-app-check",
    isSessionApproved: () => approved,
  } as unknown as FirebaseServices;
  const fetch = vi.fn(async () => Response.json({ result: { groupId: "club", status: "pending" } }));
  vi.stubGlobal("fetch", fetch);
  const wrapper = ({ children }: { children: ReactNode }) => <FirebaseServicesProvider services={services}>{children}</FirebaseServicesProvider>;
  const { result } = renderHook(() => useMeetingClubJoin({
    groupId: "club", meetingId: "event", uid: viewer.uid, canAutoJoin: true, isMember: false, retryRole: vi.fn(),
  }), { wrapper });

  await waitFor(() => expect(viewer.getIdToken).toHaveBeenCalledOnce());
  approved = false;
  await act(async () => issueToken("test-viewer-token"));
  expect(fetch).not.toHaveBeenCalled();
  expect(result.current.state).toBe("inviteFailed");

  approved = true;
  await act(async () => result.current.retryInvite());
  await waitFor(() => expect(result.current.state).toBe("pending"));
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/joinGroupByCode$/), expect.objectContaining({
    body: JSON.stringify({ data: { inviteCode: "ABCD-2345", expectedGroupId: "club" } }),
  }));
});
