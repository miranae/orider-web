import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useHeldDuringSportSwitch } from "./useHeldDuringSportSwitch";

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
