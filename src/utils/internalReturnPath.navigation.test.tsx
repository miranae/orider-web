import { act, fireEvent, renderHook, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { useLocalizedNavigate } from "../hooks/useLocalizedNavigate";
import { useGoalCreatedNavigation } from "../hooks/useGoalCreatedNavigation";
import { sanitizeInternalReturnPath } from "./internalReturnPath";

function ReturnAction({ value }: { value: string }) {
  const navigate = useLocalizedNavigate();
  const location = useLocation();
  return <><button onClick={() => navigate(sanitizeInternalReturnPath(value))}>Return</button>
    <output>{location.pathname}{location.search}{location.hash}</output></>;
}

describe("sanitized handoff through localized navigation", () => {
  it.each(["/.//evil.com/x", "/ko/..//evil.com/x", "/ko//evil.com/x", "/ko/..\\\\evil.com", "/%5C%5Cevil.com"])("keeps adversarial %s in the app", value => {
    renderWithProviders(<Routes><Route path="/:lang/*" element={<ReturnAction value={value} />} /></Routes>, { route: "/ko/onboarding" });
    fireEvent.click(screen.getByRole("button", { name: "Return" }));
    expect(screen.getByRole("status")).toHaveTextContent("/ko/");
    expect(screen.getByRole("status")).not.toHaveTextContent("evil.com");
  });
  it("normalizes safe path segments and retains sport/date/hash through navigation", () => {
    renderWithProviders(<Routes><Route path="/:lang/*" element={<ReturnAction value="/ko/athlete/../coach/plan?sport=run&date=2026-12-01#calendar" />} /></Routes>, { route: "/ko/onboarding" });
    fireEvent.click(screen.getByRole("button", { name: "Return" }));
    expect(screen.getByRole("status")).toHaveTextContent("/ko/coach/plan?sport=run&date=2026-12-01#calendar");
  });
  it("rejects an unsafe fallback as well as an unsafe requested route", () => {
    expect(sanitizeInternalReturnPath("//evil.com", "/.//other.com")).toBe("/");
    expect(sanitizeInternalReturnPath(null, "/en/athlete/../coach/plan?sport=swim")).toBe("/en/coach/plan?sport=swim");
  });
});

it("목표 저장 중 종목을 바꾸면 이전 응답으로 이동하지 않는다", () => {
  const view = renderHook(() => ({
    saved: useGoalCreatedNavigation(), navigate: useNavigate(), location: useLocation(),
  }), { wrapper: MemoryRouter });
  const previous = view.result.current.saved;
  act(() => { void view.result.current.navigate("/ko/coach/goals?sport=run"); });
  act(() => previous("bike", "old"));
  expect(view.result.current.location.pathname).toBe("/ko/coach/goals");
  act(() => view.result.current.saved("run", "new"));
  expect(view.result.current.location.pathname).toBe("/ko/coach/plan");
  expect(view.result.current.location.search).toContain("goalId=new");
});
