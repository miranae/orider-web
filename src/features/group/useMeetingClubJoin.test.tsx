import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useMeetingClubJoin } from "./useMeetingClubJoin";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("checks embedded approval after token acquisition and allows retry after interruption", async () => {
  const clear = vi.fn();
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
  const fetch = vi.fn(async () => Response.json({ result: { membership: "pending", attendance: "pending_approval", joinRequestId: "pending" } }));
  vi.stubGlobal("fetch", fetch);
  const wrapper = ({ children }: { children: ReactNode }) => <FirebaseServicesProvider services={services}>{children}</FirebaseServicesProvider>;
  const { result } = renderHook(() => useMeetingClubJoin({
    groupId: "club", meetingId: "event", uid: viewer.uid, ready: true, isMember: false, retryRole: vi.fn(),
    embeddedInvite: { pathname: "/ko/embed/event/event/meeting/club/event", code: "ABCD-2345", clear },
  }), { wrapper });

  expect(viewer.getIdToken).not.toHaveBeenCalled();
  act(() => result.current.begin());
  await waitFor(() => expect(viewer.getIdToken).toHaveBeenCalledOnce());
  approved = false;
  await act(async () => issueToken("test-viewer-token"));
  expect(fetch).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
  expect(result.current.state).toBe("retry");

  approved = true;
  await act(async () => result.current.retry());
  await waitFor(() => expect(result.current.result?.attendance).toBe("pending_approval"));
  expect(clear).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/joinGroupAndAttendMeeting$/), expect.objectContaining({
    body: expect.stringMatching(/"route":"invite_code","code":"ABCD-2345"/),
  }));
});
