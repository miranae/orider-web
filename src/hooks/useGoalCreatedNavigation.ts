import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useLocalizedNavigate } from "./useLocalizedNavigate";
import { goalCreatedPath } from "../utils/internalReturnPath";

/** 저장 중 다른 종목이나 화면으로 이동하면 이전 요청의 응답으로 화면을 바꾸지 않는다. */
export function useGoalCreatedNavigation() {
  const navigate = useLocalizedNavigate();
  const location = useLocation();
  const active = useRef<string | null>(null);
  useLayoutEffect(() => {
    active.current = location.key;
    return () => { active.current = null; };
  }, [location.key]);
  return (sport: "bike" | "run", goalId: string) => {
    if (active.current === location.key) {
      navigate(goalCreatedPath(new URLSearchParams(location.search), sport, goalId));
    }
  };
}
