import { renderHook, act, waitFor } from "@testing-library/react";
import { useFriends } from "./useFriends";
import {
  simulateLogin,
  simulateLogout,
  setCollectionDocs,
  setDocData,
  setCallableResult,
  mockCallableInvocations,
  mockDeleteDoc,
  mockSetDoc,
} from "../__tests__/mocks/firebase";
import { createMockFriend, createMockFriendRequest } from "../__tests__/fixtures/mockData";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../contexts/AuthContext";
import { ToastProvider } from "../contexts/ToastContext";
import React from "react";
import { getDoc } from "firebase/firestore";

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(
    MemoryRouter,
    null,
    React.createElement(
      AuthProvider,
      null,
      React.createElement(ToastProvider, null, children),
    ),
  );
}

describe("useFriends", () => {
  beforeEach(() => {
    setCallableResult("ensureUserProfile", { data: {} });
  });

  it("returns empty friends for unauthenticated user", async () => {
    const { result } = renderHook(() => useFriends(), { wrapper });
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.friends).toEqual([]);
    expect(result.current.requests).toEqual([]);
  });

  it("loads friends for authenticated user", async () => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test", friendCode: "ABC" });

    setCollectionDocs("friends/uid-1/users", [
      { id: "f1", ...createMockFriend({ userId: "f1", nickname: "Friend 1" }) },
      { id: "f2", ...createMockFriend({ userId: "f2", nickname: "Friend 2" }) },
    ]);

    const { result } = renderHook(() => useFriends(), { wrapper });

    await waitFor(() => {
      expect(result.current.friends.length).toBe(2);
    });
    expect(result.current.friends[0]?.nickname).toBe("Friend 1");
  });

  it.each([
    [undefined, 0], [null, 0], ["invalid", 0], [NaN, 0],
    [new Date("2026-10-01T01:02:03Z"), Date.parse("2026-10-01T01:02:03Z")],
    ["2026-10-01T01:02:03Z", Date.parse("2026-10-01T01:02:03Z")],
    [{ seconds: 100, nanoseconds: 500000000 }, 100500],
    [{ toMillis: () => 12345 }, 12345],
  ])("preserves valid sent-request time and leaves missing/invalid time unknown (%j)", async (createdAt, expected) => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test" });
    setCollectionDocs("users/uid-1/sent_friend_requests", [{ id: "target", createdAt }]);
    const { result } = renderHook(() => useFriends(), { wrapper });
    await waitFor(() => expect(result.current.sentRequests).toHaveLength(1));
    expect(result.current.sentRequests[0]?.createdAt).toBe(expected);
  });

  it("loads friend requests", async () => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test" });

    setCollectionDocs("friend_requests/uid-1/items", [
      { id: "r1", ...createMockFriendRequest({ requesterId: "r1", nickname: "Requester" }) },
    ]);

    const { result } = renderHook(() => useFriends(), { wrapper });

    await waitFor(() => {
      expect(result.current.requests.length).toBe(1);
    });
    expect(result.current.requests[0]?.nickname).toBe("Requester");
  });

  it("fails closed synchronously across account switch and logout", async () => {
    simulateLogin({ uid: "owner-a" });
    setDocData("users/owner-a", { friendCode: "CODE-A" });
    const { result } = renderHook(() => useFriends(), { wrapper });
    await waitFor(() => expect(result.current.friendCode).toBe("CODE-A"));

    vi.mocked(getDoc).mockImplementationOnce(() => new Promise(() => {}) as never);
    act(() => simulateLogin({ uid: "owner-b" }));
    expect(result.current.friendCode).toBeNull();
    expect(result.current.friendCodeLoading).toBe(true);

    act(() => simulateLogout());
    expect(result.current.friendCode).toBeNull();
    expect(result.current.friendCodeLoading).toBe(false);
  });

  it("addByCode calls Cloud Function", async () => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test" });

    setCallableResult("addFriendByCode", {
      data: { success: true, friendId: "f1", friendNickname: "New Friend" },
    });

    const { result } = renderHook(() => useFriends(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let response: unknown;
    await act(async () => {
      response = await result.current.addByCode("ABC123");
    });

    expect(response).toEqual({
      success: true,
      friendId: "f1",
      friendNickname: "New Friend",
    });
  });

  it("acceptRequest calls Cloud Function", async () => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test" });
    setCallableResult("acceptFriendRequest", { data: {} });

    const { result } = renderHook(() => useFriends(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.acceptRequest("requester-1");
    });
    // No error means success
    expect(result.current.actionLoading).toBe(false);
  });

  it("declineRequest calls deleteDoc", async () => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test" });

    const { result } = renderHook(() => useFriends(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.declineRequest("requester-1");
    });

    expect(mockDeleteDoc).toHaveBeenCalled();
  });

  it("removeFriend calls the symmetric backend callable instead of deleting one side locally", async () => {
    simulateLogin({ uid: "uid-1" });
    setDocData("users/uid-1", { nickname: "Test" });
    setCallableResult("removeFriend", { data: { success: true, friendId: "friend-1" } });

    const { result } = renderHook(() => useFriends(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.removeFriend("friend-1");
    });

    expect(mockCallableInvocations).toContainEqual({
      name: "removeFriend",
      data: { friendId: "friend-1" },
    });
    expect(mockDeleteDoc).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: "friends/uid-1/users/friend-1" }),
    );
  });
});

describe("cancelFriendRequest 실패 기록 (#2076)", () => {
  it("삭제가 실패하면 주입된 서비스로 오류를 기록하고 실패를 그대로 던진다", async () => {
    const errorLogger = await import("../services/errorLogger");
    const { cancelFriendRequest } = await import("./useFriends");
    const logged = vi.spyOn(errorLogger, "logClientError").mockImplementation(() => {});
    const failure = new Error("permission-denied");
    mockDeleteDoc.mockRejectedValueOnce(failure);
    const firestore = { instance: "embedded-only" } as never;
    const services = { scope: "embedded", firestore, functions: {}, auth: {} } as never;
    await expect(cancelFriendRequest("uid-1", "target-1", firestore, services)).rejects.toBe(failure);
    expect(logged).toHaveBeenCalledWith("useFriends.cancelRequest", failure, { targetId: "target-1" }, services);
    logged.mockRestore();
  });
});
