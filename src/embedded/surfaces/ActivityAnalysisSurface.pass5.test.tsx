import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ActivityAnalysisSurface from "./ActivityAnalysisSurface";

vi.mock("../../contexts/LocaleContext", () => ({ useLocale: () => ({ units: "metric" }) }));
const props = vi.hoisted(()=>({evidence:vi.fn(),analysis:vi.fn()}));
vi.mock("../../hooks/useActivityAnalysisModel",()=>({useActivityAnalysisModel:()=>({
  activity:{id:"public"},isActivityOwner:false,loadingActivity:false,activityProcessing:false,
  loadingStreams:false,showStreamSpinner:false,overview:{response:{status:"available"}},
  analysisTabProps:{activityId:"public",isOwner:false},
  retryActivity:vi.fn(),retryStreams:vi.fn(),
})}));
// 비소유자 활동은 공개 접근 경로(ActivityPublicAccess)를 거친다 — 공개 세션이 허가된 모델을 넘긴 상태를 재현한다.
vi.mock("../../features/activity/detail/ActivityPublicAccess",()=>({ActivityPublicAccess:(p:{children:(value:unknown)=>unknown})=>p.children({model:{activity:{id:"public"},metrics:{status:"ready",metrics:null}}})}));
vi.mock("../../features/activity/detail/ActivityOverviewEvidence",()=>({default:(value:unknown)=>{props.evidence(value);return <div data-testid="evidence"/>;}}));
vi.mock("../../components/AnalysisTab",()=>({default:(value:unknown)=>{props.analysis(value);return <div data-testid="analysis"/>;}}));
it("public embed forwards viewer ownership",()=>{
  render(<ActivityAnalysisSurface activityId="public" retryKey={0} onReady={vi.fn()} onError={vi.fn()}/>);
  expect(screen.getByTestId("analysis")).toBeInTheDocument();
  expect(props.evidence).toHaveBeenCalledWith(expect.objectContaining({isOwner:false}));
  expect(props.analysis).toHaveBeenCalledWith(expect.objectContaining({isOwner:false}));
});
