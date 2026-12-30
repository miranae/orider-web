import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { headerSportFromSearch, headerSportSearch, useCoachSportSelection, useHeaderSportGuard, type HeaderSport } from "./sportHeader";

describe("app header sport (#2559)", () => {
  it("reads the sport the app opened with and falls back to bike", () => {
    expect(headerSportFromSearch("?sport=run")).toBe("run");
    expect(headerSportFromSearch("?sport=tri")).toBe("bike");
    expect(headerSportFromSearch("")).toBe("bike");
  });

  it("puts other sports from links back to the header sport", () => {
    expect(headerSportSearch("?sport=bike&page=plan", "plan", "run")).toBe("?sport=run&page=plan");
    expect(headerSportSearch("?page=analysis", "fitness", "run")).toBe("?page=analysis&sport=run");
    expect(headerSportSearch("?sport=run", "fitness", "bike")).toBe("?sport=bike");
  });

  it("keeps the integrated view on condition only and leaves the record filter alone", () => {
    expect(headerSportSearch("?sport=tri", "fitness", "run")).toBe("?sport=tri");
    expect(headerSportSearch("?sport=tri&page=analysis", "fitness", "run")).toBe("?sport=run&page=analysis");
    expect(headerSportSearch("?sport=tri", "plan", "run")).toBe("?sport=run");
    expect(headerSportSearch("?sport=all&page=records", "fitness", "run")).toBe("?sport=all&page=records");
  });

  it("decides the integrated view by the page shown, not the surface the host picked", () => {
    expect(headerSportSearch("?page=condition&sport=tri", "plan", "run")).toBe("?page=condition&sport=tri");
    expect(headerSportSearch("?page=plan&sport=tri", "fitness", "run")).toBe("?page=plan&sport=run");
    expect(headerSportSearch("?page=analysis&sport=tri", "plan", "run")).toBe("?page=analysis&sport=run");
  });
});

describe("useHeaderSportGuard", () => {
  const render = (header: HeaderSport | null, surface = "fitness") => renderHook(() => {
    useHeaderSportGuard(header, surface);
    return { search: useLocation().search, navigate: useNavigate() };
  }, { wrapper: ({ children }: { children: ReactNode }) => createElement(MemoryRouter, { initialEntries: ["/?sport=run"] }, children) });

  it("undoes an in-screen link to another sport only when the header owns it", () => {
    const owned = render("run");
    act(() => { void owned.result.current.navigate("?sport=bike"); });
    expect(owned.result.current.search).toBe("?sport=run");
    const free = render(null);
    act(() => { void free.result.current.navigate("?sport=bike"); });
    expect(free.result.current.search).toBe("?sport=bike");
  });

  it("keeps the integrated view on the condition tab of a plan surface", () => {
    const view = render("run", "plan");
    act(() => { void view.result.current.navigate("?page=condition&sport=tri"); });
    expect(view.result.current.search).toBe("?page=condition&sport=tri");
  });
});

it("코치를 다시 선택하면 통합을 복원하고 계정이 바뀌면 진입 종목부터 시작한다", () => {
  const view = renderHook((owner: string) => useCoachSportSelection(true, owner), {
    initialProps: "a",
    wrapper: ({ children }) => createElement(MemoryRouter, { initialEntries: ["/?sport=run"] }, children),
  });
  act(() => view.result.current!.select("bike"));
  act(() => view.result.current!.select("tri"));
  const selected = view.result.current!;
  expect(headerSportSearch("?sport=bike", "fitness", selected.sport, selected.integrated)).toBe("?sport=tri");
  expect(headerSportSearch("?sport=tri", "plan", selected.sport, selected.integrated)).toBe("?sport=bike");
  view.rerender("b");
  expect(view.result.current).toMatchObject({ sport: "run", integrated: false });
  expect(headerSportSearch("?sport=tri", "fitness", "run", false)).toBe("?sport=run");
});

it("화면에서 꺼진 종목은 코치 선택에 담지 않는다", () => {
  const view = renderHook(() => useCoachSportSelection(true, "a"), {
    wrapper: ({ children }) => createElement(MemoryRouter, { initialEntries: ["/?sport=run"] }, children),
  });
  act(() => view.result.current!.select("swim"));
  expect(view.result.current).toMatchObject({ sport: "run", integrated: false });
});
