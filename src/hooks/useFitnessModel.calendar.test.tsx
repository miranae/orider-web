import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TriFitnessView from "../pages/fitness/TriFitnessView";
import { MemoryRouter } from "react-router-dom";
import type { Activity } from "@shared/types";
import type { FitnessTimeseriesDoc } from "@shared/types/fitness-timeseries";
import { getDoc } from "firebase/firestore";
import { setCollectionDocs, setDocData } from "../__tests__/mocks/firebase";
import { clearTrainingSurfaceCache } from "../embedded/trainingSurfaceCache";
import { useFitnessModel } from "../hooks/useFitnessModel";
import { FitnessView } from "../pages/FitnessPage";
const mocks = vi.hoisted(() => ({user:{uid:"rider-a",isAnonymous:false,metadata:{creationTime:"2026-01-01"}},firestore:{},timeseries:null as FitnessTimeseriesDoc|null, canonicalOn: false, envelope: null as unknown, pendingFetch: null as Promise<unknown> | null, activityWindow: null as unknown, pdcSufficiency: null as unknown}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user, profile: null }) }));
vi.mock("../contexts/FirebaseServicesContext", () => {
  const app = {name:"fitness-test",options:{projectId:"demo-fitness-test"}};
  const services = {firestore:mocks.firestore,auth:{app,get currentUser(){return mocks.user;}},functions:{app},
    ensureAppCheckReady:vi.fn().mockResolvedValue(undefined),getAppCheckToken:vi.fn().mockResolvedValue(null)};
  return {useFirebaseServices:()=>services};
});
vi.mock("../contexts/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("../hooks/useTrainingDecision", () => ({useTrainingDecision:()=>({enabled:false,envelope:null})}));
vi.mock("../hooks/useFtpHistory", () => ({ useFtpHistory: () => ({ entries: [] }) }));
vi.mock("../hooks/useMobile", () => ({ useMobile: () => false }));
vi.mock("../hooks/usePdc", () => ({ usePdc: () => ({ pdc: null, sufficiency: mocks.pdcSufficiency }) }));
vi.mock("../features/fitness/useFitnessCurves", () => ({ useFitnessCurves: () => ({
  run: { recent28: [], prev28: [] }, swim: { recent28: [], prev28: [] },
  activityWindow: mocks.activityWindow, activityWindowLoaded: true, activityWindowError: false,
}) }));
vi.mock("../hooks/useBikeFtpDecision", () => ({ useBikeFtpDecision: () => ({ decision: null }) }));
vi.mock("../hooks/useCoachRiderInsight", () => ({ useCoachRiderInsight: () => ({ insight: null }) }));
vi.mock("../hooks/useUserFitness", () => ({ useUserFitness: () => ({ fitness: null }) }));
vi.mock("../hooks/useConsistencyStreak", () => ({ useConsistencyStreak: () => ({ summary: null }) }));
vi.mock("../hooks/useRunRecords", () => ({ useRunRecords: () => ({ run: null }) }));
vi.mock("../hooks/useMilestones", () => ({ useMilestones: () => ({ achieved: new Map(), markCelebrated: vi.fn() }) }));
vi.mock("../hooks/useFreshTraining", () => ({ useFreshTraining: () => ({ revalidating: false, justRecomputed: false }) }));
vi.mock("../hooks/useFitnessTimeseries", () => ({ useFitnessTimeseries: () => ({
  timeseries: mocks.timeseries, loaded: true, error: null, cacheHit: true, freshLoaded: true,
}) }));


const options = { enableCoachRiderInsight: false };
const fixedNow = Date.parse("2026-09-28T12:00:00Z");
const point = {date:"2026-09-28",ctl:40,atl:45,tsb:-5,dailyLoad:100};
function activity(summary: Activity["summary"] | null, id="published"): Activity {
  return {id,userId:"rider-a",type:"Ride",startTime:Date.now(),summary,
    serverDerivedLoad:{schemaVersion:1,userId:"rider-a",inputBinding:"published",streamTss:100}} as unknown as Activity;
}
function seed(activities: Activity[]) {
  setCollectionDocs("activities", activities as unknown as Array<Record<string,unknown>&{id:string}>);
  for (const a of activities) setDocData(`activity_metrics/${a.id}`,{tss:100});
}
beforeEach(()=>{sessionStorage.clear();clearTrainingSurfaceCache();mocks.timeseries=null;mocks.activityWindow=null;mocks.pdcSufficiency=null;mocks.canonicalOn=false;mocks.pendingFetch=null;vi.mocked(getDoc).mockClear();vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(fixedNow);vi.spyOn(Date,"now");});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.useRealTimers();});


// Real canonical hook/parser; replace its network transport and rollout verdict only.
vi.mock("../services/canonicalApi", async importOriginal => ({
  ...await importOriginal<typeof import("../services/canonicalApi")>(),
  canonicalConsumersEnabled: () => mocks.canonicalOn,
  fetchCanonicalFitnessSummary: async () => mocks.pendingFetch ?? mocks.envelope,
}));
vi.mock("./useCanonicalRollout", () => ({
  useCanonicalRollout: () => ({ gateEnabled: true, loading: false, verdictOk: true, surfaces: { fitnessSummary: true } }),
  canonicalRolloutAllows: () => mocks.canonicalOn,
}));
import MobileFitnessPage from "../components/mobile/MobileFitnessPage";

function timeseries(points: typeof point[]): FitnessTimeseriesDoc {
  return {discipline:"bike",schemaVersion:1,computedAt:Date.now(),startDate:points[0]!.date,
    endDate:points.at(-1)!.date,pointCount:points.length,points};
}
function enableCanonical(doc: FitnessTimeseriesDoc | null) {
  mocks.canonicalOn = true;
  const empty = {ctl:0,atl:0,tsb:0,weeklyTSS:0};
  mocks.envelope = {schemaVersion:1,algorithmVersion:"v1",status:"canonical",computedAt:Date.now(),
    inputRevision:null,inputDigest:null,period:null,error:null,data:{
      current:{totalCTL:40,totalATL:45,totalTSB:-5,totalsBasis:["bike","run","swim"],
        breakdown:{bike:{ctl:40,atl:45,tsb:-5,weeklyTSS:100},run:empty,swim:empty}},
      timeseries:{bike:doc,run:null,swim:null},projection:null,summaries:{},projections:{},pdc:{},
    }};
}
async function settle() { await act(async () => { for(let i=0;i<12;i++) await Promise.resolve(); }); }

// Full model and real derived-document hook → real translated desktop/mobile/tri consumers.
// Auth/Firebase contexts, Firestore transport and unrelated auxiliary hooks above are mocked.
describe("calendar load reaches actual fitness screens",()=>{
 it.each([false,true])("calendar buckets retain saved CTL and exclude old/future loads (canonical API=%s)",async canonical=>{
  const doc=timeseries([{...point,date:"2026-09-14"},point,{...point,date:"2026-09-29",dailyLoad:900}]);
  if(canonical) enableCanonical(doc); else mocks.timeseries=doc;
  seed([]);const h=renderHook(()=>useFitnessModel("bike",options));
  await waitFor(()=>expect(h.result.current.currentPoint?.ctl).toBe(40));
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(100);
  expect(h.result.current.weeklyStats.avgWeekTSS).toBeNull();
  expect(h.result.current.mobilePageProps.data.weeklyTSS).toEqual([null,null,null,null]);
  const desktop=render(<MemoryRouter><FitnessView model={h.result.current}/></MemoryRouter>);
  expect(screen.getByText(h.result.current.weeklyStats.storedSummary ? "저장된 주간 요약" : "최근 7일 관측 부하").parentElement).toHaveTextContent("100");desktop.unmount();
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(/최근 7일 100/)).toBeInTheDocument();
  const label=screen.getByText("0–6일 전");expect(label.parentElement).toHaveTextContent("–");
  expect(screen.getByText("14–20일 전").parentElement).toHaveTextContent("–");
 });
 it("complete UTC dates expose an explicit current basis while stale publication blocks advice",async()=>{
  const points=Array.from({length:14},(_,i)=>({...point,date:new Date(fixedNow-(13-i)*86_400_000).toISOString().slice(0,10),dailyLoad:20}));
  mocks.timeseries=timeseries(points);seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats).toMatchObject({asOf:"2026-09-28",dateBasis:"utc",insightReady:true,thisWeekTSS:140});
  const desktop=render(<MemoryRouter><FitnessView model={h.result.current}/></MemoryRouter>);
  expect(screen.getByText(/최근 7일 훈련부하가 이전 7일보다 0%/)).toBeInTheDocument();
  desktop.unmount();h.unmount();
  mocks.timeseries={...timeseries(points),computedAt:fixedNow-86_400_000};
  const stale=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(stale.result.current.weeklyStats).toMatchObject({insightReady:false,thisWeekTSS:140});
  render(<MemoryRouter><FitnessView model={stale.result.current}/></MemoryRouter>);
  expect(screen.getByText(/훈련부하 확인 중/)).toBeInTheDocument();
  expect(screen.queryByText(/인터벌 1회/)).not.toBeInTheDocument();
 });
 it("does not use tomorrow's PMC as today's recovery advice",async()=>{
  const points=Array.from({length:14},(_,i)=>({...point,date:new Date(fixedNow-(13-i)*86400000).toISOString().slice(0,10),dailyLoad:20}));
  points.push({...point,date:"2026-09-29",ctl:100,atl:200,tsb:-100});
  mocks.timeseries=timeseries(points);seed([]);const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats.insightReady).toBe(false);
 });
 it.each([20,200].flatMap(snapshotLoad=>[false,true].map(canonical=>({snapshotLoad,canonical}))))("matches actual daily points to their finalized snapshot load=$snapshotLoad API=$canonical",async ({snapshotLoad,canonical})=>{
  const points=Array.from({length:14},(_,i)=>({...point,date:new Date(fixedNow-(13-i)*86400000).toISOString().slice(0,10),dailyLoad:20}));
  const doc=timeseries(points);
  doc.loadSnapshot={inputRevision:201,inputDigest:"a".repeat(64),asOf:fixedNow,inputReadTime:{seconds:fixedNow/1000,nanoseconds:0},coverageStartDate:points[0]!.date,coverageEndDate:point.date,points:points.map(p=>({date:p.date,dailyLoad:snapshotLoad,status:"final",quality:"precomputed"}))};
  doc.pmc={status:"processed",attemptId:"actual-201",inputRevision:201,processedInputRevision:201,asOf:fixedNow,deadlineAt:fixedNow+60000,errorCode:null};
  if(canonical)enableCanonical(doc);else mocks.timeseries=doc;seed([]);const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats.insightReady).toBe(snapshotLoad===20);
  expect(h.result.current.weeklyStats.weeklyTSS.at(-1)).toBe(snapshotLoad===20?140:null);
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(140);
 });
 it("advances the advice read clock when a valid document arrives 100ms after mount",async()=>{
  let now=fixedNow;vi.mocked(Date.now).mockImplementation(()=>now);mocks.timeseries=null;seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  now+=100;const points=Array.from({length:14},(_,i)=>({...point,date:new Date(fixedNow-(13-i)*86400000).toISOString().slice(0,10),dailyLoad:20}));
  mocks.timeseries=timeseries(points);h.rerender();await settle();
  expect(h.result.current.weeklyStats.insightReady).toBe(true);
 });
 it("fails closed for finite but invalid source timestamps without crashing Fitness",async()=>{
  mocks.timeseries={...timeseries([point]),computedAt:-Number.MAX_VALUE};seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats.insightReady).toBe(false);
 });
 it("uses weekly UTC asOf for summary copy while preserving the existing local PMC marker",async()=>{
  const oldTimezone=process.env.TZ;process.env.TZ="Asia/Seoul";
  try {
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-09-27T15:30:00Z"));
    enableCanonical(null);weeklySummary("bike",Date.now(),100);seed([]);
    const h=renderHook(()=>useFitnessModel("bike",options));await settle();
    expect(h.result.current.weeklyStats).toMatchObject({asOf:"2026-09-27",dateBasis:"utc"});
    expect(h.result.current.mobilePageProps.data).toMatchObject({today:"2026-09-28",weeklyLoadAsOf:"2026-09-27"});
  } finally { if(oldTimezone===undefined)delete process.env.TZ;else process.env.TZ=oldTimezone; }
 });
 it("old-only sparse point is not current week and current day maps to latest mobile bar",async()=>{
  mocks.timeseries=timeseries([{...point,date:"2026-09-14"}]);seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats.thisWeekTSS).toBeNull();
  expect(h.result.current.weeklyStats.restDays).toBe(0);
  expect(h.result.current.currentPoint?.ctl).toBe(40);
  render(<MemoryRouter><FitnessView model={h.result.current}/></MemoryRouter>);
  expect(screen.getByText(h.result.current.weeklyStats.storedSummary ? "저장된 주간 요약" : "최근 7일 관측 부하").parentElement).toHaveTextContent("–");
 });
 it("old unknown-only legacy filler cannot prove current rest",async()=>{
  seed([{...activity(null,"unknown-old"),startTime:Date.now()-14*86_400_000,serverDerivedLoad:undefined}]);
  const h=renderHook(()=>useFitnessModel("bike",options));await waitFor(()=>expect(h.result.current.derivedMetricsSettled).toBe(true));
  expect(h.result.current.weeklyStats).toMatchObject({thisWeekTSS:null,hasKnownThisWeekLoad:false,restDays:0,unknownCount:1});
  expect(h.result.current.currentPoint).toBeNull();
 });
 it("proven zero is known; missing yesterday cannot extend a rest streak",async()=>{
  mocks.timeseries=timeseries([{...point,date:"2026-09-26",dailyLoad:0},{...point,dailyLoad:0}]);seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats).toMatchObject({thisWeekTSS:0,hasKnownThisWeekLoad:true,restDays:1});
 });
 it("canonical API tri daily chart remains available without synthesized integrated timeline",async()=>{
  enableCanonical(timeseries([point]));seed([]);
  const h=renderHook(()=>useFitnessModel("tri",options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  expect(h.result.current.triFitnessTimeline).toEqual([]);
  // 일별 부하 차트는 new Date() 기준 42일 창이다 — 실제 시계가 고정 데이터에서 멀어지면 빈 차트가 된다.
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(fixedNow);
  const r=render(<MemoryRouter><TriFitnessView range={90} onRangeChange={vi.fn()} breakdown={h.result.current.triFitnessBreakdown} timeline={[]} combinedLoad={h.result.current.combinedLoad} loadFocus={null}/></MemoryRouter>);
  const chart=r.container.querySelector("[data-daily-point-count]")!;
  fireEvent.pointerEnter(chart.firstElementChild!.firstElementChild!);
  expect(chart).toHaveTextContent("100 TSS");expect(h.result.current.currentPoint?.ctl).toBe(40);
 });
 it("canonical API tri without any load record publishes no integrated zero",async()=>{
  const zero={...point,ctl:0,atl:0,tsb:0,dailyLoad:0};
  enableCanonical(timeseries([zero]));
  const docs=(mocks.envelope as {data:{timeseries:Record<string,FitnessTimeseriesDoc|null>}}).data.timeseries;
  docs.run={...timeseries([zero]),discipline:"run"};docs.swim={...timeseries([zero]),discipline:"swim"};
  seed([]);
  const h=renderHook(()=>useFitnessModel("tri",options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  expect(h.result.current.noLoadRecord).toBe(true);
  expect(h.result.current.combinedLoad).toBeNull();
 });
 it.each([false,true])("real tri daily chart preserves known100 when another activity is unknown (%s)",async unknown=>{
  const known={...activity(null),type:"Run"};seed(unknown?[known,{...activity(null,"unknown"),type:"Run",serverDerivedLoad:undefined}]:[known]);
  const h=renderHook(()=>useFitnessModel("tri",options));await waitFor(()=>expect(h.result.current.derivedMetricsSettled).toBe(true));
  expect(h.result.current.triFitnessBreakdown.run.weeklyTSS).toBe(100);
  expect(h.result.current.triFitnessTimeline.length>0).toBe(!unknown);
  // 일별 부하 차트는 new Date() 기준 42일 창이다 — 실제 시계가 고정 데이터에서 멀어지면 빈 차트가 된다.
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(fixedNow);
  const r=render(<MemoryRouter><TriFitnessView range={90} onRangeChange={vi.fn()} breakdown={h.result.current.triFitnessBreakdown} timeline={h.result.current.triFitnessTimeline} combinedLoad={h.result.current.combinedLoad} loadFocus={null}/></MemoryRouter>);
  const chart=r.container.querySelector("[data-daily-point-count]");expect(chart).not.toBeNull();
  const bar=chart!.firstElementChild!.firstElementChild!;fireEvent.pointerEnter(bar);
  expect(chart).toHaveTextContent("100 TSS");
  if(unknown)expect(chart).toHaveTextContent("부하 미확인 1건 · 확인된 값만 합산");
 });
 it("unknown-only daily chart displays dash without resting zeros or synthetic PMC",async()=>{
  seed([{...activity(null,"unknown"),type:"Run",serverDerivedLoad:undefined}]);
  const h=renderHook(()=>useFitnessModel("tri",options));await waitFor(()=>expect(h.result.current.derivedMetricsSettled).toBe(true));
  expect(h.result.current.triFitnessTimeline).toEqual([]);
  // 일별 부하 차트는 new Date() 기준 42일 창이다 — 실제 시계가 고정 데이터에서 멀어지면 빈 차트가 된다.
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(fixedNow);
  const r=render(<MemoryRouter><TriFitnessView range={90} onRangeChange={vi.fn()} breakdown={h.result.current.triFitnessBreakdown} timeline={[]} combinedLoad={null} loadFocus={null}/></MemoryRouter>);
  const chart=r.container.querySelector("[data-daily-point-count]")!;
  expect(screen.getByLabelText("부하 미확인 1건 · 확인된 값만 합산")).toBeInTheDocument();
  fireEvent.pointerEnter(chart.firstElementChild!.firstElementChild!);
  expect(chart).toHaveTextContent("— TSS");expect(chart).toHaveTextContent("부하 미확인 1건");
 });
 it.each(["processed","pending","failed"] as const)("modern %s keeps saved CTL and classified history status",async status=>{
  const now=Date.now(), date=point.date;
  mocks.timeseries={...timeseries([point]),
    loadSnapshot:{inputRevision:1,inputDigest:"a".repeat(64),asOf:now,inputReadTime:{seconds:Math.floor(now/1000),nanoseconds:(now%1000)*1e6},coverageStartDate:date,coverageEndDate:date,points:[{date,dailyLoad:100,status:"final",quality:"precomputed"}]},
    pmc:{status,attemptId:"one",inputRevision:1,processedInputRevision:status==="processed"?1:null,deadlineAt:now+60000,asOf:status==="processed"?now:null}} as FitnessTimeseriesDoc;
  seed([]);const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.currentPoint?.ctl).toBe(40);
  expect(h.result.current.pmcHistoryPoints.at(-1)?.calculationStatus).toBe(status==="processed"?"server":status);
 });
 it("modern malformed null fields cannot enable the genuine legacy fallback",async()=>{
  mocks.timeseries={...timeseries([point]),loadSnapshot:null,pmc:null} as unknown as FitnessTimeseriesDoc;
  seed([activity(null)]);const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.dailyData).toEqual([]);expect(h.result.current.currentPoint).toBeNull();
 });
 it.each([[2026,2,8],[2026,10,1]])("local legacy window rolls at local midnight on DST calendar %s-%s-%s",async(year,month,day)=>{
  vi.restoreAllMocks();vi.useFakeTimers();const now=new Date(year,month,day,23,50);vi.setSystemTime(now);
  const old=new Date(year,month,day-6,12);
  seed([{...activity(null),startTime:old.getTime()}]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(100);
  const savedCtl=h.result.current.currentPoint?.ctl;
  await act(async()=>{await vi.advanceTimersByTimeAsync(11*60000);});
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(0);
  expect(h.result.current.currentPoint?.ctl).toBe(savedCtl);
  expect(h.result.current.weeklyStats.restDays).toBe(0);
 });
 it.each([false,true])("UTC rollover recomputes actual model weekly evidence without losing CTL (canonical API=%s)",async canonical=>{
  vi.restoreAllMocks();vi.useFakeTimers();vi.setSystemTime(Date.parse("2026-09-28T23:50:00Z"));
  const doc=timeseries([{...point,date:"2026-09-22"}]);
  if(canonical)enableCanonical(doc);else mocks.timeseries=doc;seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await settle();
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(100);
  await act(async()=>{await vi.advanceTimersByTimeAsync(11*60000);});
  expect(h.result.current.weeklyStats.thisWeekTSS).toBeNull();
  expect(h.result.current.mobilePageProps.data.weeklyTSS).toEqual([null,null,null,null]);
  expect(h.result.current.currentPoint?.ctl).toBe(40);
 });
});

function weeklySummary(sport: "bike" | "run" | "swim", computedAt: unknown, totalTss = 100) {
  const envelope = mocks.envelope as {data:{summaries:Record<string,unknown>}};
  envelope.data.summaries[sport] = { discipline: sport, computedAt, week: { totalTss } };
}
function currentWireCtl(ctl: number, weeklyTSS: number) {
  const envelope = mocks.envelope as {data:{current:{totalCTL:number;totalATL:number;totalTSB:number;breakdown:{bike:{ctl:number;atl:number;tsb:number;weeklyTSS:number}}}}};
  envelope.data.current.totalCTL = ctl;envelope.data.current.totalATL = ctl;envelope.data.current.totalTSB = 0;
  envelope.data.current.breakdown.bike = {ctl,atl:ctl,tsb:0,weeklyTSS};
}

describe("actual canonical wire weekly proof without historical data",()=>{
 it("publication arrives after model mount with a same-day source clock100ms later",async()=>{
  enableCanonical(null);weeklySummary("bike",fixedNow+100);seed([]);
  let resolve: (value: unknown) => void = () => undefined;
  mocks.pendingFetch=new Promise(done=>{resolve=done;});
  const h=renderHook(()=>useFitnessModel("bike",options));
  expect(h.result.current.canonicalFitness.values).toBeNull();
  await act(async()=>{resolve(mocks.envelope);await Promise.resolve();});
  await waitFor(()=>expect(h.result.current.weeklyStats.thisWeekTSS).toBe(100));
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(/저장된 주간 요약 100/)).toBeInTheDocument();
 });
 it.each(["processing","failed"])("no accepted values in %s cannot manufacture weekly zero or history",async status=>{
  enableCanonical(null);mocks.envelope={...(mocks.envelope as object),status,data:null,
    error:status==="failed"?{code:"test",message:"failed",retryable:true}:null};seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await waitFor(()=>expect(h.result.current.canonicalFitness.status).toBe(status));
  expect(h.result.current.canonicalFitness.values).toBeNull();expect(h.result.current.currentPoint).toBeNull();
  expect(h.result.current.weeklyStats.thisWeekTSS).toBeNull();expect(h.result.current.mobilePageProps.data.weeklyTSS).toEqual([]);
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.queryByText(/최근 7일 0/)).not.toBeInTheDocument();
 });
 it.each(["bike","tri"] as const)("%s preserves same-day weekly100/normalCTL0 and parsed savedCTL40 without historical zeros",async sport=>{
  for(const ctl of [0,40]) {
    enableCanonical(null);currentWireCtl(ctl,100);weeklySummary("bike",Date.now()+100);seed([]);
    const h=renderHook(()=>useFitnessModel(sport,options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
    expect(h.result.current.weeklyStats).toMatchObject({thisWeekTSS:100,avgWeekTSS:null,restDays:null,unknownCount:0});
    expect(h.result.current.mobilePageProps.data.weeklyTSS).toEqual([100]);
    expect(h.result.current.dailyData).toEqual([]);expect(h.result.current.currentPoint?.ctl).toBe(ctl);
    const desktop=render(<MemoryRouter><FitnessView model={h.result.current}/></MemoryRouter>);
    if(sport==="bike")expect(screen.getByText(h.result.current.weeklyStats.storedSummary ? "저장된 주간 요약" : "최근 7일 관측 부하").parentElement).toHaveTextContent("100");
    else expect(screen.getByText("총합").parentElement).toHaveTextContent("100 총합");
    desktop.unmount();
    const mobile=render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
    expect(screen.getByText(/저장된 주간 요약 100/)).toBeInTheDocument();
    expect(screen.queryByText("21–27일 전")).not.toBeInTheDocument();expect(screen.getAllByText(/누락·미확인 날짜/)[0]).toBeInTheDocument();
    mobile.unmount();h.unmount();
  }
 });
 it.each(["bike","tri"] as const)("%s preserves real weekly zero while absence stays distinct",async sport=>{
  enableCanonical(null);currentWireCtl(0,0);weeklySummary("bike",Date.now(),0);seed([]);
  const h=renderHook(()=>useFitnessModel(sport,options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(0);
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(/저장된 주간 요약 0/)).toBeInTheDocument();
 });
 it.each([undefined,null,"2026-09-28",1.5,Number.MAX_SAFE_INTEGER,fixedNow-86_400_000,fixedNow+86_400_000])("source clock %s cannot borrow a fresh envelope/global clock",async clock=>{
  enableCanonical(null);weeklySummary("bike",clock);seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  expect(h.result.current.currentPoint?.ctl).toBe(40);
  expect(h.result.current.weeklyStats).toMatchObject({thisWeekTSS:null,avgWeekTSS:null,restDays:null,unknownCount:0});
  expect(h.result.current.mobilePageProps.data.weeklyTSS).toEqual([]);
  const d=render(<MemoryRouter><FitnessView model={h.result.current}/></MemoryRouter>);
  expect(screen.getByText(h.result.current.weeklyStats.storedSummary ? "저장된 주간 요약" : "최근 7일 관측 부하").parentElement).toHaveTextContent("–");d.unmount();
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(/저장된 주간 요약 –/)).toBeInTheDocument();
 });
 it.each([true,false])("mixed sport preserves history50 plus same-day summary proof=%s without borrowing sport clocks",async fresh=>{
  enableCanonical(null);weeklySummary("bike",Date.now()-(fresh?0:86_400_000));
  const e=mocks.envelope as {data:{timeseries:{run:FitnessTimeseriesDoc|null};current:{totalCTL:number;breakdown:{run:{ctl:number;atl:number;tsb:number;weeklyTSS:number}}}}};
  e.data.timeseries.run={...timeseries([{...point,dailyLoad:50}]),discipline:"run"};
  e.data.current.breakdown.run={ctl:40,atl:45,tsb:-5,weeklyTSS:50};e.data.current.totalCTL=80;seed([]);
  const h=renderHook(()=>useFitnessModel("tri",options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  expect(h.result.current.weeklyStats.thisWeekTSS).toBe(fresh?150:50);
  expect(h.result.current.weeklyStats.avgWeekTSS).toBeNull();
  expect(h.result.current.dailyData).toEqual([]);expect(h.result.current.triFitnessBreakdown.run.dailyData?.at(-1)?.totalLoad).toBe(50);
  const d=render(<MemoryRouter><FitnessView model={h.result.current}/></MemoryRouter>);
  expect(screen.getByText("총합").parentElement).toHaveTextContent(`${fresh?150:50} 총합`);expect(screen.getByText("부분 집계")).toBeInTheDocument();d.unmount();
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(new RegExp(`저장된 주간 요약 ${fresh?150:50}`))).toBeInTheDocument();
 });
 it.each(["bike","tri"] as const)("%s source period crosses UTC midnight without rewriting saved CTL or creating new-week100",async sport=>{
  vi.restoreAllMocks();vi.useFakeTimers();vi.setSystemTime(Date.parse("2026-09-28T23:50:00Z"));
  enableCanonical(null);weeklySummary("bike",Date.now());seed([]);
  let model:ReturnType<typeof useFitnessModel>|undefined;
  function Page(){model=useFitnessModel(sport,options);return <MobileFitnessPage {...model.mobilePageProps} embedded/>;}
  render(<MemoryRouter><Page/></MemoryRouter>);await settle();
  expect(screen.getByText(/저장된 주간 요약 100/)).toBeInTheDocument();
  await act(async()=>{await vi.advanceTimersByTimeAsync(11*60000);});
  expect(model!.weeklyStats.thisWeekTSS).toBeNull();expect(model!.currentPoint?.ctl).toBe(40);
  expect(screen.getByText(/저장된 주간 요약 –/)).toBeInTheDocument();expect(model!.dailyData).toEqual([]);
 });
 it.each(["processing","failed"])("same-owner %s refresh preserves prior source clock rather than retagging last-good weekly100",async status=>{
  enableCanonical(null);weeklySummary("bike",fixedNow-86_400_000);seed([]);
  const h=renderHook(()=>useFitnessModel("bike",options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  mocks.envelope={...(mocks.envelope as object),status,computedAt:fixedNow,data:null,error:status==="failed"?{code:"test",message:"failed",retryable:true}:null};
  act(()=>h.result.current.canonicalFitness.retry());await waitFor(()=>expect(h.result.current.canonicalFitness.status).toBe(status));
  expect(h.result.current.canonicalFitness.showingLastGood).toBe(true);expect(h.result.current.currentPoint?.ctl).toBe(40);
  expect(h.result.current.weeklyStats.thisWeekTSS).toBeNull();
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(/저장된 주간 요약 –/)).toBeInTheDocument();
 });
});

// Captured from actual BE writeCurrentFitness → Express scope middleware/fitness route
// at88d8b1eff using mocked Firebase IO; these are supported legacy wire outputs, not live incidence.
const backendNullHistoryEnvelopes = [{"data":{"current":{"updatedAt":1790578800000,"totalCTL":0,"totalATL":0,"totalTSB":0,"breakdown":{"bike":{"ctl":0,"atl":0,"tsb":0,"weeklyTSS":100},"run":{"ctl":0,"atl":0,"tsb":0,"weeklyTSS":0},"swim":{"ctl":0,"atl":0,"tsb":0,"weeklyTSS":0}},"inputs":{"bike":"absent","run":"absent","swim":"absent"},"totalsBasis":[],"sourceVersions":{"timeseries_bike":null,"summary_bike":"1:2","timeseries_run":null,"summary_run":null,"timeseries_swim":null,"summary_swim":null},"state":"final","processingState":"legacy","processingSourceAsOf":null,"inputRevision":null,"inputDigest":null,"thresholds":{"bike":{"ftp":200,"ftpRevision":null,"ftpUpdatedAt":null},"run":{"thresholdPace":0},"swim":{"css":0}},"computedAt":1790578800000,"currentCtl":0,"currentAtl":0,"currentTsb":0,"source":"activities","discipline":"all"},"loadStates":{"bike":{"status":"unavailable","inputRevision":null,"processedInputRevision":null,"inputDigest":null,"asOf":null,"thresholdBasis":null},"run":{"status":"unavailable","inputRevision":null,"processedInputRevision":null,"inputDigest":null,"asOf":null,"thresholdBasis":null},"swim":{"status":"unavailable","inputRevision":null,"processedInputRevision":null,"inputDigest":null,"asOf":null,"thresholdBasis":null}},"projection":null,"summaries":{"bike":{"discipline":"bike","computedAt":1790578800000,"week":{"totalTss":100},"meta":{"lastActivityAt":1790578799000}},"run":null,"swim":null},"projections":{"bike":null,"run":null,"swim":null},"pdc":{"bike":null},"timeseries":{"bike":null,"run":null,"swim":null}},"schemaVersion":1,"algorithmVersion":"fitness-snapshot@2","status":"canonical","computedAt":1790578800000,"inputRevision":null,"inputDigest":null,"period":null,"error":null},{"data":{"current":{"updatedAt":1790578800000,"totalCTL":0,"totalATL":0,"totalTSB":0,"breakdown":{"bike":{"ctl":0,"atl":0,"tsb":0,"weeklyTSS":0},"run":{"ctl":0,"atl":0,"tsb":0,"weeklyTSS":0},"swim":{"ctl":0,"atl":0,"tsb":0,"weeklyTSS":0}},"inputs":{"bike":"absent","run":"absent","swim":"absent"},"totalsBasis":[],"sourceVersions":{"timeseries_bike":null,"summary_bike":"1:2","timeseries_run":null,"summary_run":null,"timeseries_swim":null,"summary_swim":null},"state":"final","processingState":"legacy","processingSourceAsOf":null,"inputRevision":null,"inputDigest":null,"thresholds":{"bike":{"ftp":200,"ftpRevision":null,"ftpUpdatedAt":null},"run":{"thresholdPace":0},"swim":{"css":0}},"computedAt":1790578800000,"currentCtl":0,"currentAtl":0,"currentTsb":0,"source":"activities","discipline":"all"},"loadStates":{"bike":{"status":"unavailable","inputRevision":null,"processedInputRevision":null,"inputDigest":null,"asOf":null,"thresholdBasis":null},"run":{"status":"unavailable","inputRevision":null,"processedInputRevision":null,"inputDigest":null,"asOf":null,"thresholdBasis":null},"swim":{"status":"unavailable","inputRevision":null,"processedInputRevision":null,"inputDigest":null,"asOf":null,"thresholdBasis":null}},"projection":null,"summaries":{"bike":{"discipline":"bike","computedAt":1790578800000,"week":{"totalTss":0},"meta":{"lastActivityAt":1790578799000}},"run":null,"swim":null},"projections":{"bike":null,"run":null,"swim":null},"pdc":{"bike":null},"timeseries":{"bike":null,"run":null,"swim":null}},"schemaVersion":1,"algorithmVersion":"fitness-snapshot@2","status":"canonical","computedAt":1790578800000,"inputRevision":null,"inputDigest":null,"period":null,"error":null}] as const;
describe("actual producer/route null-history wire reaches actual mobile screen",()=>{
 it.each(["bike","tri"] as const)("%s retains actual supported weekly100 and confirmed0",async sport=>{
  for(const captured of backendNullHistoryEnvelopes) {
    mocks.canonicalOn=true;mocks.envelope=captured;seed([]);
    const expected=captured.data.current.breakdown.bike.weeklyTSS;
    const h=renderHook(()=>useFitnessModel(sport,options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
    expect(h.result.current.currentPoint?.ctl).toBe(0);expect(h.result.current.dailyData).toEqual([]);
    expect(h.result.current.weeklyStats.thisWeekTSS).toBe(expected);
    const r=render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
    expect(screen.getByText(new RegExp(`저장된 주간 요약 ${expected}`))).toBeInTheDocument();
    r.unmount();h.unmount();
  }
 });
 it.each(["wrong-discipline","different-total"])("malformed optional weekly proof %s only removes weekly evidence",async kind=>{
  enableCanonical(null);weeklySummary("bike",fixedNow);
  const raw=(mocks.envelope as {data:{summaries:{bike:{discipline:string;week:{totalTss:number}}}}}).data.summaries.bike;
  if(kind==="wrong-discipline")raw.discipline="run";else raw.week.totalTss=99;
  seed([]);const h=renderHook(()=>useFitnessModel("bike",options));await waitFor(()=>expect(h.result.current.canonicalFitness.values).not.toBeNull());
  expect(h.result.current.currentPoint?.ctl).toBe(40);expect(h.result.current.weeklyStats.thisWeekTSS).toBeNull();
  render(<MemoryRouter><MobileFitnessPage {...h.result.current.mobilePageProps} embedded/></MemoryRouter>);
  expect(screen.getByText(/저장된 주간 요약 –/)).toBeInTheDocument();
 });
});


describe("충분도는 수치와 동일한 canonical 통로와 실제 모바일 소비자를 탄다", () => {
 it.each([false, true])("K1 낮은 근거/잠김을 실제 모바일에 표시한다 (canonical=%s)", async canonical => {
  const { sufficiencyBlock, sufficiencySet } = await import("../features/sufficiency/__fixtures__");
  const sufficiency = sufficiencySet([
   sufficiencyBlock({ featureId: "load_history", viewId: "trend", state: "locked", nextAction: {code:"record_activity"} }),
   sufficiencyBlock({ featureId: "load_history", viewId: "form", state: "low_evidence", nextAction: {code:"keep_recording"} }),
  ], {ownerOutput:"timeseries_bike"});
  const doc = {...timeseries([point]), sufficiency};
  if(canonical) enableCanonical(doc); else mocks.timeseries=doc;
  seed([]);const h=renderHook(()=>useFitnessModel("bike",options));
  await waitFor(()=>expect(h.result.current.loadSufficiency?.digest).toBe(sufficiency.digest));
  render(<MemoryRouter><FitnessView model={h.result.current} part="condition" embedded /></MemoryRouter>);
  // 컨디션 요약에는 기록·계산 상태 안내를 두지 않는다. 낮은 근거는 추이 카드의 충분도 블록이 알린다.
  expect(screen.queryByTestId("K1-1-1-briefing-sufficiency-inline")).not.toBeInTheDocument();
  expect(screen.getByTestId("K1-2-sufficiency")).toBeInTheDocument();
 });
});


it("canonical data null이어도 top-level 소유 블록의 처리 실패를 실제 모바일에 전달한다",async()=>{
 const {sufficiencyBlock,sufficiencySet}=await import("../features/sufficiency/__fixtures__");
 enableCanonical(null);
 const set=sufficiencySet([sufficiencyBlock({featureId:"load_history",viewId:"trend",state:"delayed",nextAction:null})]);
 mocks.envelope={...(mocks.envelope as object),status:"failed",data:null,error:{code:"processing_failed",message:"failed",retryable:true},sufficiency:{pdcBike:null,activityWindow:null,timeseries:{bike:set,run:null,swim:null}}};
 seed([]);const h=renderHook(()=>useFitnessModel("bike",options));
 await waitFor(()=>expect(h.result.current.loadSufficiency?.blocks[0]?.state).toBe("delayed"));
 render(<MemoryRouter><FitnessView model={h.result.current} part="condition" embedded/></MemoryRouter>);
 expect(screen.getByTestId("K1-2-sufficiency-state")).toHaveTextContent("지금은 확인할 수 없어요");
});


it.each([true,false])("owner의 run-only 문맥이 완전할 때만 bike 블록을 제외한다 (complete=%s)",async complete=>{
 const {sufficiencySet}=await import("../features/sufficiency/__fixtures__");
 mocks.pdcSufficiency=sufficiencySet();
 mocks.activityWindow={version:1,windowDays:90,maxEntries:768,generation:1,updatedAt:fixedNow,truncated:!complete,entries:[],sportContext:{usedSports:["run"],complete}};
 seed([]);const h=renderHook(()=>useFitnessModel("bike",options));await settle();
 expect(h.result.current.pdcSufficiency).toEqual(complete ? null : mocks.pdcSufficiency);
});
