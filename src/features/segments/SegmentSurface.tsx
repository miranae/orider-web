import type { ComponentProps } from "react";
import { useLocation } from "react-router-dom";
import GlossaryProvider from "../../components/common/GlossaryProvider";
import "./segmentSurface.css";

/**
 * Scope typography and term explanations to the segment journey.
 * `helpScope`: 화면 내용을 바꾸는 조건만 담은 범위. 주면 열린 설명은 이 값이 바뀔 때만 닫힌다
 * (지도 위치·줌처럼 URL 에만 기록되는 값으로는 닫지 않는다, #2152). 없으면 경로+쿼리 전체.
 */
export default function SegmentSurface({ children, className = "", helpScope, ...props }: ComponentProps<"div"> & { helpScope?: string }) {
  const location = useLocation();
  return <GlossaryProvider scopeKey={`${location.pathname}${helpScope === undefined ? location.search : `#${helpScope}`}`}><div {...props} className={`segment-surface ${className}`}>{children}</div></GlossaryProvider>;
}
