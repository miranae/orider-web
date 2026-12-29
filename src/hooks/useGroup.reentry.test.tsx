import { act, render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router-dom";
import { onSnapshot } from "firebase/firestore";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RetainedSurfaceActivity } from "../embedded/RetainedSurfaceActivity";
import { useGroup, useGroupMemberRole } from "./useGroup";

// 화면 재진입 때의 구독 시작·해제를 센다(#2686). 클럽 문서와 내 역할 문서 2건이 대상이다.
let started = 0;
let active = 0;
let navigate: NavigateFunction;

beforeEach(() => {
  started = 0;
  active = 0;
  vi.mocked(onSnapshot).mockImplementation(() => {
    started += 1;
    active += 1;
    return () => { active -= 1; };
  });
});
afterEach(() => { vi.restoreAllMocks(); });

function ClubScreen() {
  useGroup("club-1");
  useGroupMemberRole("club-1", "viewer");
  return null;
}

function Navigator() {
  navigate = useNavigate();
  return null;
}

function app({ foreground = true, screenKey = "a" } = {}) {
  return (
    <MemoryRouter initialEntries={["/club"]}>
      <Navigator />
      <RetainedSurfaceActivity foreground={foreground}>
        <Routes>
          <Route path="/club" element={<ClubScreen key={screenKey} />} />
          <Route path="/other" element={null} />
        </Routes>
      </RetainedSurfaceActivity>
    </MemoryRouter>
  );
}

function setDocumentVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

it("라우트를 떠나면 구독을 모두 해제하고 돌아오면 한 벌만 다시 구독한다", () => {
  render(app());
  expect([started, active]).toEqual([2, 2]);
  for (let round = 1; round <= 3; round += 1) {
    act(() => { void navigate("/other"); });
    expect(active).toBe(0);
    act(() => { void navigate("/club"); });
    expect([started, active]).toEqual([2 + 2 * round, 2]);
  }
});

it("재마운트해도 이전 구독이 남지 않는다", () => {
  const view = render(app());
  view.rerender(app({ screenKey: "b" }));
  expect([started, active]).toEqual([4, 2]);
  view.unmount();
  expect(active).toBe(0);
});

it("임베드 표면을 숨기면 해제하고 다시 보이면 다시 구독한다", () => {
  const view = render(app());
  view.rerender(app({ foreground: false }));
  expect(active).toBe(0);
  view.rerender(app());
  expect([started, active]).toEqual([4, 2]);
  setDocumentVisibility("hidden");
  expect(active).toBe(0);
  setDocumentVisibility("visible");
  expect([started, active]).toEqual([6, 2]);
});

it("표면 경계가 없는 화면은 탭 복귀에 다시 구독하지 않는다", () => {
  render(<ClubScreen />);
  setDocumentVisibility("hidden");
  setDocumentVisibility("visible");
  expect([started, active]).toEqual([2, 2]);
});
