import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vitest";
import { sportSwitchProps, useHeldDuringSportSwitch } from "./useHeldDuringSportSwitch";

type Input = { value: string; uid: string | null; sport: string; status: "waiting" | "ready" | "failed" };
const bike: Input = { value: "사이클 화면", uid: "owner", sport: "bike", status: "ready" };
const run: Input = { value: "러닝 화면", uid: "owner", sport: "run", status: "waiting" };
const start = () => renderHook(({ value, ...state }: Input) => useHeldDuringSportSwitch(value, state), { initialProps: bike });

it("새 종목을 기다리는 동안만 이전 화면을 돌려준다", () => {
  const { result, rerender } = start();
  expect(result.current).toBeNull();
  rerender(run);
  expect(result.current).toBe("사이클 화면");
  rerender({ ...run, status: "ready" });
  expect(result.current).toBeNull();
});

it("처음 열 때와 같은 종목을 다시 읽을 때는 로딩을 가리지 않는다", () => {
  const { result, rerender } = start();
  rerender({ ...bike, status: "waiting" });
  expect(result.current).toBeNull();
  expect(renderHook(() => useHeldDuringSportSwitch("러닝 화면", { uid: "owner", sport: "run", status: "waiting" })).result.current).toBeNull();
});

it("계정이 바뀌거나 조회에 실패하면 이전 화면을 버린다", () => {
  const { result, rerender } = start();
  rerender({ ...run, uid: "other" });
  expect(result.current).toBeNull();
  rerender(run);
  expect(result.current).toBeNull();
  rerender(bike);
  rerender({ ...run, status: "failed" });
  expect(result.current).toBeNull();
  rerender(run);
  expect(result.current).toBeNull();
});

it("기다리는 중에 원래 종목으로 되돌아와도 화면을 유지한다", () => {
  const { result, rerender } = start();
  rerender(run);
  rerender({ ...bike, status: "waiting" });
  expect(result.current).toBe("사이클 화면");
});

it("유지하는 동안에는 종목 버튼만 눌린다", () => {
  const abandon = vi.fn(), select = vi.fn();
  const view = (busy: boolean) => <div {...sportSwitchProps(busy)}><div className="discipline-tabs"><button onClick={select}>러닝</button></div><button onClick={abandon}>목표 포기</button></div>;
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByText("목표 포기"));
  fireEvent.click(screen.getByText("러닝"));
  expect(abandon).not.toHaveBeenCalled();
  expect(select).toHaveBeenCalledOnce();
  rerender(view(false));
  fireEvent.click(screen.getByText("목표 포기"));
  expect(abandon).toHaveBeenCalledOnce();
});

it("유지하는 동안 키보드 입력은 막고 화면 밖 대화상자는 막지 않는다", () => {
  const close = vi.fn(), type = vi.fn();
  render(<div {...sportSwitchProps(true)}><input aria-label="날짜" onKeyDown={type} />{createPortal(<button onClick={close}>닫기</button>, document.body)}</div>);
  expect(fireEvent.keyDown(screen.getByLabelText("날짜"), { key: "ArrowUp" })).toBe(false);
  expect(type).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(screen.getByLabelText("날짜"), { key: "Tab" })).toBe(true);
  fireEvent.click(screen.getByText("닫기"));
  expect(close).toHaveBeenCalledOnce();
});
