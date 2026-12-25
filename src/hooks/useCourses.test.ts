import { getDocs } from "firebase/firestore";
import { vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import type { Course } from "@shared/types";
import * as authContext from "../contexts/AuthContext";
import { AuthProvider } from "../contexts/AuthContext";
import { ToastProvider } from "../contexts/ToastContext";
import { simulateLogin, setCollectionDocs } from "../__tests__/mocks/firebase";
import { invalidateCoursesCache, useCourses, useMyCourseCatalog } from "./useCourses";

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

function course(id: string, creatorId: string): Course {
  return {
    id,
    name: id,
    description: "",
    creatorId,
    creatorNickname: creatorId,
    creatorProfileImage: null,
    source: "gpx",
    sourceActivityId: null,
    polyline: "",
    startLat: 0,
    startLon: 0,
    endLat: 0,
    endLon: 0,
    geoHash: "",
    distance: 0,
    elevationGain: 0,
    averageGrade: 0,
    maximumGrade: 0,
    elevationHigh: 0,
    elevationLow: 0,
    keywords: [],
    regions: [],
    likeCount: 0,
    viewCount: 0,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
  };
}

describe("useCourses", () => {
  beforeEach(() => {
    invalidateCoursesCache();
  });

  it("does not seed another user's cached courses on first render", async () => {
    simulateLogin({ uid: "user-a" });
    setCollectionDocs("courses", [course("private-a", "user-a")]);

    const first = renderHook(() => useCourses(), { wrapper });
    await waitFor(() => {
      expect(first.result.current.loading).toBe(false);
    });
    expect(first.result.current.courses.map((c) => c.id)).toContain("private-a");
    first.unmount();

    simulateLogin({ uid: "user-b" });
    setCollectionDocs("courses", [course("course-b", "user-b")]);

    const second = renderHook(() => useCourses(), { wrapper });
    expect(second.result.current.courses).toEqual([]);

    await waitFor(() => {
      expect(second.result.current.loading).toBe(false);
    });
    expect(second.result.current.courses.map((c) => c.id)).toEqual(["course-b"]);
  });

  it("reports read failure and starts one fresh query sequence only when explicitly retried", async () => {
    simulateLogin({ uid: "user-retry" });
    setCollectionDocs("courses", []);
    vi.mocked(getDocs).mockClear();
    vi.mocked(getDocs).mockRejectedValueOnce(new Error("temporary read failure"));
    const spy = vi.spyOn(authContext, "useAuth").mockReturnValue({ user: { uid: "user-retry" } } as unknown as ReturnType<typeof authContext.useAuth>);
    const view = renderHook(() => useCourses(), { wrapper });
    try {
      await waitFor(() => expect(view.result.current.error).toBe(true));
      expect(view.result.current.loading).toBe(false);
      expect(view.result.current.courses).toEqual([]);
      expect(getDocs).toHaveBeenCalledTimes(2);
      act(() => view.result.current.retry());
      await waitFor(() => expect(view.result.current.loading).toBe(false));
      expect(view.result.current.error).toBe(false);
      expect(view.result.current.courses).toEqual([]);
      expect(getDocs).toHaveBeenCalledTimes(4);
    } finally { view.unmount(); spy.mockRestore(); }
  });

  it("reads my courses again each time the '내 코스' list is turned on", async () => {
    simulateLogin({ uid: "user-mine" });
    setCollectionDocs("courses", [course("deleted-later", "user-mine")]);
    const view = renderHook(({ active }) => useMyCourseCatalog(active), { wrapper, initialProps: { active: true } });
    await waitFor(() => expect(view.result.current.courses.map((c) => c.id)).toEqual(["deleted-later"]));

    view.rerender({ active: false });
    expect(view.result.current.courses).toEqual([]);
    setCollectionDocs("courses", [course("created-later", "user-mine")]);
    view.rerender({ active: true });

    await waitFor(() => expect(view.result.current.courses.map((c) => c.id)).toEqual(["created-later"]));
  });
});
