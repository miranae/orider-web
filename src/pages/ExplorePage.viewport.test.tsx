import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setCallableImplementation, setCallableResult } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { useLocation, useNavigate } from "react-router-dom";
import ExplorePage from "./ExplorePage";
const { mapProps, fitBounds } = vi.hoisted(() => ({ mapProps:vi.fn(), fitBounds:vi.fn() }));
vi.mock("../utils/mapbox", () => ({getMapboxToken:()=>"test-token",MAP_STYLE:"test-style",DEFAULT_VIEW:{latitude:36.5,longitude:127.5,zoom:7},applyKoreaCyclingStyle:vi.fn()}));
vi.mock("react-map-gl/mapbox",()=>({default:(props: {children:React.ReactNode})=>{mapProps(props);return <div>{props.children}</div>;},Source:()=>null,Layer:()=>null,Popup:()=>null,useMap:()=>({current:{fitBounds}})}));
vi.mock("../components/explore/PersonalHeatmapLayer",()=>({default:()=>null}));
vi.mock("../components/explore/ExplorationGridLayer",()=>({default:()=>null}));
vi.mock("../hooks/useExplorationGrid",()=>({useExplorationGrid:()=>({result:{tiles:[],tileCount:383,maxSquare:4},loading:false,error:false})}));
beforeEach(()=>{
 mapProps.mockClear();fitBounds.mockClear();
 vi.stubGlobal("fetch",vi.fn(async()=>({ok:true,headers:{get:()=>"application/json"},json:async()=>({v:1,count:1,segments:[{id:"world",name:"Global climb",distance:10000,averageGrade:5,maximumGrade:10,elevationHigh:600,elevationLow:100,climbCategory:4,startLatlng:[46,10],gh:"u0p"}]})})));
});
it("keeps the Korean default viewport while retaining global segment data",async()=>{
 renderWithProviders(<ExplorePage/>,{route:"/explore/segments"});
 await waitFor(()=>expect(mapProps).toHaveBeenCalled());
 expect(mapProps.mock.lastCall?.[0].initialViewState).toEqual({latitude:36.5,longitude:127.5,zoom:7});
 expect(fitBounds).not.toHaveBeenCalled();
 expect(screen.getByText("Global climb")).toBeInTheDocument();
 expect(screen.getByRole("button",{name:"세그먼트 검색"})).toBeInTheDocument();
 expect(screen.getByRole("searchbox",{name:"세그먼트 이름 또는 지역"})).toBeInTheDocument();
});
it("honors an explicit shared viewport instead of fitting all global segments",async()=>{
 renderWithProviders(<ExplorePage/>,{route:"/explore/segments?c=12.5,46.2&z=11"});
 await waitFor(()=>expect(mapProps).toHaveBeenCalled());
 expect(mapProps.mock.lastCall?.[0].initialViewState).toEqual({longitude:12.5,latitude:46.2,zoom:11});
 expect(fitBounds).not.toHaveBeenCalled();
});

it("explains the existing private-grid totals with a bounded recorded-period basis",async()=>{
 // Start at the map's serialized URL so its initial replace cannot dismiss the open help.
 renderWithProviders(<ExplorePage/>,{route:"/explore/segments?z=7.0&sport=bike",authenticated:true});
 fireEvent.click(await screen.findByTestId("E2-1-3"));
 const tiles = screen.getByRole("button",{name:"방문 타일 383개"});
 fireEvent.click(tiles);
 const tooltip = await screen.findByRole("tooltip");
 expect(tooltip).toHaveTextContent("최근 12개월");
 expect(tooltip).toHaveTextContent("최대 500개");
 expect(tooltip).toHaveTextContent("같은 칸은 한 번만");
 fireEvent.keyDown(document,{key:"Escape"});
 fireEvent.click(screen.getByRole("button",{name:"맥스 스퀘어 4×4"}));
 expect(await screen.findByRole("tooltip")).toHaveTextContent("빈칸 없이");
 expect(screen.getByRole("tooltip")).toHaveTextContent("가로 4칸·세로 4칸");
});

it("keeps help open while the first visit writes map state to the URL, and closes it when the sport changes (#2152)",async()=>{
 function Url(){return <output data-testid="url">{useLocation().search}</output>;}
 function RunTab(){const navigate=useNavigate();return <button onClick={()=>navigate("/explore/segments?sport=run")}>Run</button>;}
 renderWithProviders(<><RunTab/><Url/><ExplorePage/></>,{route:"/explore/segments",authenticated:true});
 fireEvent.click(await screen.findByTestId("E2-1-3"));
 fireEvent.click(screen.getByRole("button",{name:"방문 타일 383개"}));
 expect(await screen.findByRole("tooltip")).toHaveTextContent("최근 12개월");
 await waitFor(()=>expect(screen.getByTestId("url")).toHaveTextContent("sport=bike"));
 await new Promise(resolve=>setTimeout(resolve,100));
 expect(screen.getByRole("tooltip")).toHaveTextContent("최근 12개월");
 expect(screen.getByRole("button",{name:"방문 타일 383개"})).toHaveAttribute("aria-expanded","true");
 // 실제로 목록 조건이 바뀌면(종목) 열린 설명을 닫는다. 버튼을 누르지 않고 URL 만 바꿔 밖 클릭 닫기와 구분한다.
 act(()=>{screen.getByRole("button",{name:"Run"}).click();});
 await waitFor(()=>expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
});

it("applies another menu query while the segment page stays mounted",async()=>{
 const search = vi.fn((request: unknown) => ({ data: {
   items: (request as { keyword: string }).keyword === "global" ? [{ id: "world", name: "Global climb" }] : [],
   cursor: null, hasMore: false,
 } }));
 setCallableImplementation("getPublicSegmentMetadata", search);
 function ExternalSearch(){const navigate=useNavigate();return <button onClick={()=>navigate("/explore/segments?q=Global")}>External search</button>;}
 renderWithProviders(<><ExternalSearch/><ExplorePage/></>,{route:"/explore/segments?q=missing"});
 await waitFor(()=>expect(screen.getByRole("searchbox",{name:"세그먼트 이름 또는 지역"})).toHaveValue("missing"));
 fireEvent.click(screen.getByRole("button",{name:"External search"}));
 await waitFor(()=>expect(screen.getByRole("searchbox",{name:"세그먼트 이름 또는 지역"})).toHaveValue("Global"));
 expect(await screen.findByText("Global climb")).toBeInTheDocument();
 await new Promise(resolve=>setTimeout(resolve,500));
 expect(screen.getByRole("searchbox",{name:"세그먼트 이름 또는 지역"})).toHaveValue("Global");
 expect(search.mock.calls).toEqual([[{ mode: "search", keyword: "missing" }], [{ mode: "search", keyword: "global" }]]);
});

it("retains a newer search draft when an older query is saved to the URL",async()=>{
 setCallableResult("getPublicSegmentMetadata", { data: { items: [], cursor: null, hasMore: false } });
 renderWithProviders(<ExplorePage/>,{route:"/explore/segments"});
 await screen.findByText("Global climb");
 vi.useFakeTimers();
 try {
  const input=screen.getByRole("searchbox",{name:"세그먼트 이름 또는 지역"});
  fireEvent.change(input,{target:{value:"G"}});
  fireEvent.keyDown(input,{key:"Enter"});
  await act(async()=>{await vi.advanceTimersByTimeAsync(250);});
  fireEvent.change(input,{target:{value:"Global"}});
  await act(async()=>{await vi.advanceTimersByTimeAsync(150);});
  expect(input).toHaveValue("Global");
  await act(async()=>{await vi.advanceTimersByTimeAsync(500);});
  expect(input).toHaveValue("Global");
 } finally {vi.useRealTimers();}
});

it("hides the heatmap selector when signed out because it needs a personal history",async()=>{
 renderWithProviders(<ExplorePage/>,{route:"/explore/segments"});
 await screen.findByText("Global climb");
 expect(screen.queryByTestId("E2-1-2")).not.toBeInTheDocument();
});

it("keeps one heatmap toggle whose name stays fixed while its pressed state changes",async()=>{
 renderWithProviders(<ExplorePage/>,{route:"/explore/segments",authenticated:true});
 const toggle = await screen.findByRole("button",{name:"히트맵"});
 expect(toggle).toHaveAttribute("aria-pressed","false");
 fireEvent.click(toggle);
 expect(toggle).toHaveAttribute("aria-pressed","true");
 expect(toggle).toHaveAccessibleName("히트맵");
 fireEvent.click(toggle);
 expect(toggle).toHaveAttribute("aria-pressed","false");
});

