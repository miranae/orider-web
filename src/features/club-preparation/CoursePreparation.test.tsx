import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CoursePreparation from './CoursePreparation';
vi.mock('../../services/errorLogger',()=>({logClientError:vi.fn()}));
vi.mock('./ClubCourseMap',()=>({default:()=> <div role="region" aria-label="코스 지도와 고도표"/>}));
import CoursePreview from './CoursePreview';
import MeetingForm from './MeetingForm';
import { createSeed, duplicateMeeting, type Meeting } from './domain';
import { latestDraft } from './meetingDrafts';
import { loadSegmentDetail, type SegmentChoice } from './segmentCatalog';
vi.mock('./segmentCatalog',async importOriginal=>({...await importOriginal<typeof import('./segmentCatalog')>(),loadSegmentDetail:vi.fn(async choice=>choice)}));
import { logClientError } from '../../services/errorLogger';
import { loadCourseCatalogPage, loadCourseCatalog, loadSavedCourse, searchCourseCatalog, type SavedCourseChoice } from './courseCatalog';
vi.mock('./courseCatalog',()=>({loadSavedCourse:vi.fn((id:string)=>Promise.resolve(vi.mocked(loadCourseCatalog).getMockImplementation()?.()??[]).then(items=>items.find(item=>item.id===id)??null)),loadCourseCatalogPage:vi.fn((...args: unknown[])=>vi.mocked(loadCourseCatalog)(...args as []).then(items=>({items,cursor:null,hasMore:false}))),loadCourseCatalog:vi.fn(),searchCourseCatalog:vi.fn(async()=>({items:[],cursor:null,hasMore:false})),toCoursePlan:(course:SavedCourseChoice)=>({source:{kind:'saved-course',id:course.id,name:course.name},distanceKm:course.distanceKm,elevationGainM:course.elevationGainM,checkpoints:course.checkpoints,track:course.track,segments:[]})}));
const course:SavedCourseChoice={id:'saved-route',name:'기존 강변 코스',description:'강변을 따라 카페에서 쉬어요.',distanceKm:42,elevationGainM:320,checkpoints:[{name:'편의점 보급',source:'course',type:'보급',distanceKm:15,note:'물 채우기'}]};
const gpx='<gpx><metadata><name>가을 GPX</name></metadata><wpt lat="37.005" lon="127.005"><name>중간 카페</name></wpt><trk><trkseg><trkpt lat="37" lon="127"><ele>0</ele></trkpt><trkpt lat="37.005" lon="127.005"><ele>100</ele></trkpt><trkpt lat="37.01" lon="127.01"><ele>200</ele></trkpt><trkpt lat="37.015" lon="127.015"><ele>50</ele></trkpt></trkseg></trk></gpx>';
function Harness({initial}:{initial:Meeting}){const[meeting,setMeeting]=useState(initial);return <><CoursePreparation meeting={meeting} onChange={setMeeting} onBusyChange={vi.fn()}/><output aria-label="현재 전체 거리">{meeting.distanceKm??'미정'}</output><CoursePreview meeting={meeting}/></>;}
beforeEach(()=>{localStorage.clear();vi.mocked(loadCourseCatalogPage).mockReset().mockImplementation((...args)=>vi.mocked(loadCourseCatalog)(...args as []).then(items=>({items,cursor:null,hasMore:false})));vi.mocked(loadSegmentDetail).mockReset().mockImplementation(async choice=>choice);vi.mocked(loadCourseCatalog).mockResolvedValue([course]);});
afterEach(()=>{cleanup();vi.clearAllMocks();vi.unstubAllGlobals();});
const upload=()=>{const file=new File([gpx],'autumn.gpx',{type:'application/gpx+xml'});Object.defineProperty(file,'text',{value:async()=>gpx});fireEvent.change(screen.getByLabelText('코스 GPX 첨부'),{target:{files:[file]}});};
describe('코스부터 준비하는 모집 작성',()=>{
  it('기존 코스를 비교하고 취소하면 원형 유지, 확인하면 통계·체크포인트 자동 적용한다',async()=>{
    const initial={...createSeed().meetings[2]!,courseHighlights:'',courseCheckpoints:[{name:'직접 정한 만남',source:'manual' as const,distanceKm:2}]};
    render(<Harness initial={initial}/>);
    fireEvent.click(await screen.findByRole('button',{name:'이 코스 가져오기'}));
    expect((await screen.findByRole('region',{name:'코스 변경 확인'})).textContent).toContain('기존 강변 코스');
    fireEvent.click(screen.getByRole('button',{name:'변경 취소'}));expect(screen.getByLabelText('현재 전체 거리').textContent).toBe('86');
    fireEvent.click(screen.getByRole('button',{name:'이 코스 가져오기'}));fireEvent.click(await screen.findByRole('button',{name:'확인하고 적용'}));
    expect(screen.getByLabelText('현재 전체 거리').textContent).toBe('42');
    expect(screen.getByRole('region',{name:'코스 체크포인트'}).textContent).toContain('편의점 보급');
    expect(screen.getByRole('region',{name:'코스 체크포인트'}).textContent).toContain('직접 정한 만남');
    expect(screen.getByText('강변을 따라 카페에서 쉬어요.')).toBeTruthy();
  });
  it('기존 코스 칸은 누르지 않아도 목록을 바로 보여주고 실패는 원인을 기록한다',async()=>{
    const initial={...createSeed().meetings[2]!,courseSource:undefined,courseHighlights:''};
    vi.mocked(loadCourseCatalogPage).mockRejectedValueOnce(new Error('course-list/http-403'));
    const embedded={auth:{currentUser:{uid:'owner'}},firestore:{},functions:{},ensureAppCheckReady:vi.fn(),getAppCheckToken:vi.fn()} as unknown as FirebaseServices;
    render(<FirebaseServicesProvider services={embedded}><Harness initial={initial}/></FirebaseServicesProvider>);
    expect(await screen.findByText('기존 코스를 불러오지 못했어요. 다시 시도해주세요.')).toBeTruthy();
    // 임베드에 주입된 Firebase 서비스로 기록한다(4번째 인자) — 없으면 일반 Firebase 경로를 골라 서버 로그가 빠진다.
    expect(vi.mocked(logClientError)).toHaveBeenCalledWith('CoursePreparation.savedCourseList',expect.any(Error),{append:false},embedded);
    fireEvent.click(screen.getByRole('button',{name:'코스 다시 불러오기'}));
    expect(await screen.findByText('기존 강변 코스')).toBeTruthy();
    expect(loadCourseCatalogPage).toHaveBeenCalledTimes(2);
  });
  it('다른 준비 방법을 눌렀다 돌아와도 같은 목록이 그대로 있다',async()=>{
    render(<Harness initial={{...createSeed().meetings[2]!,courseSource:undefined,courseHighlights:''}}/>);
    expect(await screen.findByText('기존 강변 코스')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab',{name:'GPX로 준비하기'}));
    expect(screen.queryByText('기존 강변 코스')).toBeNull();
    fireEvent.click(screen.getByRole('tab',{name:'기존 코스 가져오기'}));
    expect(screen.getByText('기존 강변 코스')).toBeTruthy();
    expect(loadCourseCatalogPage).toHaveBeenCalledTimes(1);
  });
  it('마지막에 누른 준비 방법으로 열고, 새로 누른 방법을 알린다',()=>{
    const chosen=vi.fn();
    render(<CoursePreparation meeting={{...createSeed().meetings[2]!,venue:'outdoor',courseSource:undefined}} onChange={vi.fn()} onBusyChange={vi.fn()} initialMode="gpx" onModeChoose={chosen}/>);
    expect(screen.getByRole('tab',{name:'GPX로 준비하기'}).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab',{name:'세그먼트로 준비하기'}));
    expect(chosen).toHaveBeenCalledExactlyOnceWith('segments');
  });
  it('불러오기에 실패한 뒤 같은 탭을 다시 눌러도 다시 불러온다',async()=>{
    vi.mocked(loadCourseCatalogPage).mockRejectedValueOnce(new Error('course-list/http-403'));
    render(<Harness initial={{...createSeed().meetings[2]!,courseSource:undefined,courseHighlights:''}}/>);
    await screen.findByRole('button',{name:'코스 다시 불러오기'});
    fireEvent.click(screen.getByRole('tab',{name:'기존 코스 가져오기'}));
    expect(await screen.findByText('기존 강변 코스')).toBeTruthy();
  });
  it('불러온 목록에 없는 코스도 이름으로 서버에서 찾아 보여 준다',async()=>{
    // 목록 첫 페이지 안에서만 거르면 그 밖의 코스는 검색해도 "찾는 코스가 없어요" 였다(2026-11-15 제보).
    const far:SavedCourseChoice={...course,id:'far-route',name:'남산 업힐',description:undefined};
    vi.mocked(searchCourseCatalog).mockResolvedValueOnce({items:[],cursor:'search-next',hasMore:true}).mockResolvedValueOnce({items:[far],cursor:null,hasMore:false});
    const initial={...createSeed().meetings[2]!,courseSource:undefined,courseHighlights:''};
    render(<Harness initial={initial}/>);
    fireEvent.click(screen.getByRole('tab',{name:'기존 코스 가져오기'}));
    await screen.findByText('기존 강변 코스');
    fireEvent.change(screen.getByLabelText('기존 코스 이름 검색'),{target:{value:'남산'}});
    fireEvent.click(await screen.findByRole('button',{name:'더보기'}));
    expect(await screen.findByText('남산 업힐')).toBeTruthy();
    expect(searchCourseCatalog).toHaveBeenLastCalledWith('남산', expect.anything(), 'search-next');
    expect(screen.queryByText('기존 강변 코스')).toBeNull();
    expect(screen.queryByText('찾는 코스가 없어요. 다른 이름으로 찾아보세요.')).toBeNull();
  });
  it('검색어를 바꾸면 이전 검색 결과를 바로 버리고, 늦게 실패한 이전 검색도 기록한다',async()=>{
    const first:SavedCourseChoice={...course,id:'first',name:'남산 업힐',description:undefined};
    let failLate!:(error:Error)=>void;
    vi.mocked(searchCourseCatalog).mockResolvedValueOnce({items:[first],cursor:null,hasMore:false}).mockImplementationOnce(()=>new Promise((_,reject)=>{failLate=reject;})).mockResolvedValueOnce({items:[],cursor:null,hasMore:false});
    const initial={...createSeed().meetings[2]!,courseSource:undefined,courseHighlights:''};
    render(<Harness initial={initial}/>);
    fireEvent.click(screen.getByRole('tab',{name:'기존 코스 가져오기'}));
    await screen.findByText('기존 강변 코스');
    const input=screen.getByLabelText('기존 코스 이름 검색');
    fireEvent.change(input,{target:{value:'남산'}});
    expect(await screen.findByText('남산 업힐',{},{timeout:2000})).toBeTruthy();
    fireEvent.change(input,{target:{value:'북악'}});
    // 새 검색이 끝나기 전에도 '남산' 결과는 보이지 않는다.
    expect(screen.queryByText('남산 업힐')).toBeNull();
    await waitFor(()=>expect(vi.mocked(searchCourseCatalog)).toHaveBeenCalledTimes(2),{timeout:2000});
    fireEvent.change(input,{target:{value:'북한산'}});
    await act(async()=>{failLate(new Error('course-list/http-503'));});
    expect(vi.mocked(logClientError)).toHaveBeenCalledWith('CoursePreparation.savedCourseSearch',expect.any(Error),{length:2,stale:true},expect.anything());
  });
  it('유효한 GPX 파일에서 실제 모임용 구간을 생성하고 공식 상세 링크를 만들지 않는다',async()=>{
    const initial={...createSeed().meetings[2]!,distanceKm:undefined,elevationGainM:undefined,courseHighlights:'',courseStops:[],courseCheckpoints:[],segments:[]};
    render(<Harness initial={initial}/>);fireEvent.click(screen.getByRole('tab',{name:'GPX로 준비하기'}));upload();
    await waitFor(()=>expect(screen.getByLabelText('현재 전체 거리').textContent).not.toBe('미정'));
    expect(screen.getByText(/이 모임용 생성 구간 2개/)).toBeTruthy();
    expect(screen.getByRole('region',{name:'코스 체크포인트'}).textContent).toContain('중간 카페');
    expect(screen.queryByRole('link',{name:/기존 세그먼트 상세/})).toBeNull();
  });
  it('고른 실외 코스 카드에서 출발 지점을 카카오맵 핀으로 연다',()=>{
    const meeting={...createSeed().meetings[2]!,place:'편의점 앞',courseSource:{kind:'gpx' as const,name:'가을 GPX'},courseCheckpoints:[],segments:[],
      courseTrack:{fileName:'autumn.gpx',distanceKm:1,points:[{lat:37,lon:127},{lat:37.01,lon:127.01}]}};
    render(<CoursePreparation meeting={meeting} onChange={vi.fn()} onBusyChange={vi.fn()}/>);
    // 이름 없는 GPX 출발점은 「코스 출발 지점」 이름표를 단 핀으로 연다.
    expect(screen.getByRole('link',{name:'출발 지점 카카오맵에서 보기'})).toHaveAttribute('href',`https://map.kakao.com/link/map/${encodeURIComponent('코스 출발 지점')},37,127`);
  });
  it('코스 소개는 집결 장소가 코스 출발점 그 자리면 출발 지점을 따로 띄우지 않는다',()=>{
    const base={...createSeed().meetings[2]!,courseSource:{kind:'saved-course' as const,id:'river',name:'강변'},
      courseTrack:{fileName:'river.gpx',distanceKm:1,points:[{lat:37,lon:127},{lat:37.01,lon:127.01}]},
      courseCheckpoints:[{name:'강변공원 북문',type:'START',source:'course' as const,distanceKm:0,lat:37,lon:127}]};
    const {rerender}=render(<CoursePreview meeting={{...base,place:'강변공원 북문'}}/>);
    expect(screen.queryByRole('link',{name:'출발 지점 카카오맵에서 보기'})).toBeNull();
    rerender(<CoursePreview meeting={{...base,place:'편의점 앞'}}/>);
    expect(screen.getByRole('link',{name:'출발 지점 카카오맵에서 보기'})).toHaveAttribute('href',`https://map.kakao.com/link/map/${encodeURIComponent('강변공원 북문')},37,127`);
    rerender(<CoursePreview meeting={{...base,place:'편의점 앞'}} showDirections={false}/>);
    expect(screen.queryByRole('link',{name:'출발 지점 카카오맵에서 보기'})).not.toBeInTheDocument();
  });
  it('앱 내장 실내 코스를 고르면 번들 GPX 경로와 내장 코스 출처를 적용한다',async()=>{
    // 실내 모임 코스로 앱 내장 코스(새만금 등)를 고를 수 없어 출발이 보류됐다(orider-g1-web#3677).
    const initial={...createSeed().meetings[2]!,venue:'indoor' as const,courseSource:undefined,distanceKm:undefined,elevationGainM:undefined,courseHighlights:'',courseStops:[],courseCheckpoints:[],segments:[],courseTrack:undefined};
    let applied:Meeting|undefined;
    function Capture(){const[meeting,setMeeting]=useState<Meeting>(initial);applied=meeting;return <CoursePreparation meeting={meeting} onChange={setMeeting} onBusyChange={vi.fn()}/>;}
    render(<Capture/>);
    fireEvent.click(screen.getByRole('tab',{name:'앱 실내 코스'}));
    expect(await screen.findAllByRole('button',{name:'이 코스 가져오기'})).toHaveLength(11);
    const row=screen.getByText('새만금 방조제').closest('li')!;
    fireEvent.click(row.querySelector('button')!);
    await waitFor(()=>expect(applied?.courseSource).toEqual({kind:'builtin',id:'builtin_saemangeum',name:'새만금 방조제'}));
    expect(applied!.courseTrack!.points.length).toBeGreaterThanOrEqual(2);
    expect(applied!.courseTrack!.points.length).toBeLessThanOrEqual(2000);
    expect(applied!.courseTrack!.segmentStarts?.length ?? 0).toBeLessThanOrEqual(1);
    expect(applied!.distanceKm).toBeGreaterThan(25);
    expect(screen.getByRole('status').textContent).toContain('앱 실내 코스');
    // 경로가 있는 코스를 가져오면 접힌 칸에서 따로 확정하지 않아도 코스가 확정된다(#1779).
    expect(applied!.courseReady).toBe(true);
  });
  it('실내·실외에 맞는 코스 준비 방법만 보이고 고르기 전에는 열지 않는다',async()=>{
    // 코스를 먼저 고르면 실내에 못 쓰는 코스를 고른 뒤 「모집 시작」에서야 오류가 났다(#1779).
    const blank={...createSeed().meetings[2]!,courseSource:undefined,courseTrack:undefined};
    const names=()=>screen.queryAllByRole('tab').map(tab=>tab.textContent);
    const view=render(<Harness initial={{...blank,venue:undefined}}/>);
    expect(names()).toEqual([]);
    expect(screen.getByText(/실내·실외를 먼저 골라주세요/)).toBeTruthy();
    view.unmount();
    const indoor=render(<Harness initial={{...blank,venue:'indoor'}}/>);
    expect(names()).toEqual(['앱 실내 코스']);
    expect(await screen.findAllByRole('button',{name:'이 코스 가져오기'})).toHaveLength(11);
    indoor.unmount();
    render(<Harness initial={{...blank,venue:'outdoor'}}/>);
    expect(names()).toEqual(['기존 코스 가져오기','GPX로 준비하기','세그먼트로 준비하기']);
    fireEvent.click(screen.getByRole('tab',{name:'세그먼트로 준비하기'}));
    expect(screen.getByText(/구간 사이를 잇는 전체 경로는 만들지 않아/)).toBeTruthy();
  });
  it('GPX 출처·체크포인트·생성 구간을 미게시 초안과 미리보기에 보존한다',async()=>{
    const state=createSeed();const initial={...duplicateMeeting(state.meetings[2]!,'gpx-draft'),hostId:'me',date:'2099-10-25'};
    const view=render(<MeetingForm state={state} initial={initial} onSave={vi.fn()} onClose={vi.fn()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'GPX로 준비하기'}));upload();
    fireEvent.click(await screen.findByRole('button',{name:'확인하고 적용'}));
    expect(latestDraft().meeting?.courseSource?.kind).toBe('gpx');expect(latestDraft().meeting?.segments).toHaveLength(2);
    view.unmount();render(<MeetingForm state={state} initial={initial} onSave={vi.fn()} onClose={vi.fn()}/>);
    expect(screen.getByText(/이 모임용 생성 구간 2개/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button',{name:'모집글 미리보기'})[0]!);
    expect(screen.getByRole('region',{name:'코스 체크포인트'}).textContent).toContain('중간 카페');
    expect(screen.queryByRole('link',{name:/기존 세그먼트 상세/})).toBeNull();
  });
  it('100개 체크포인트를 가져올 때 수동 지점 보존으로 초과하면 적용을 막는다',async()=>{
    vi.mocked(loadCourseCatalog).mockResolvedValue([{...course,checkpoints:Array.from({length:100},(_,index)=>({name:`가져올 지점 ${index}`,source:'course' as const,distanceKm:index}))}]);
    render(<Harness initial={{...createSeed().meetings[2]!,courseCheckpoints:[{name:'직접 정한 지점',source:'manual'}]}}/>);
    fireEvent.click(await screen.findByRole('button',{name:'이 코스 가져오기'}));
    fireEvent.click(await screen.findByRole('button',{name:'확인하고 적용'}));
    expect(screen.getByRole('alert').textContent).toContain('100개');expect(screen.getByLabelText('현재 전체 거리').textContent).toBe('86');
    fireEvent.click(screen.getByRole('checkbox',{name:'직접 추가한 체크포인트 유지'}));fireEvent.click(screen.getByRole('button',{name:'확인하고 적용'}));
    expect(screen.getByLabelText('현재 전체 거리').textContent).toBe('42');
  });
  it('GPX 없이 공개 구간을 고르면 선택 구간 거리 합계를 자동 표시한다',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({segments:[{id:'public-route',name:'강변 구간',distance:3200,averageGrade:0}]}),{headers:{'content-type':'application/json'}})));
    render(<Harness initial={{...createSeed().meetings[2]!,distanceKm:undefined,elevationGainM:undefined,courseStops:[],courseCheckpoints:[],segments:[]}}/>);
    fireEvent.click(screen.getByRole('tab',{name:'세그먼트로 준비하기'}));fireEvent.click(screen.getByRole('button',{name:'기존 세그먼트 찾기'}));
    fireEvent.change(screen.getByLabelText('세그먼트 이름·지역 검색'),{target:{value:'강변'}});
    fireEvent.click(await screen.findByRole('button',{name:'구간 선택',exact:true}));
    await waitFor(()=>expect(screen.getByLabelText('현재 전체 거리').textContent).toBe('3.2'));
    expect(screen.getByText(/선택 구간 합계 · 3.2km/)).toBeTruthy();
    expect(screen.getByRole('link',{name:/기존 세그먼트 상세/}).getAttribute('href')).toBe('/ko/segment/public-route');
  });

  it('구간 상세 정보를 가져오는 동안 미리보기를 막고 완료 후 자동 반영한다',async()=>{
    let finish!: (choice:SegmentChoice)=>void;
    vi.mocked(loadSegmentDetail).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({segments:[{id:'public-route',name:'강변 구간',distance:3200}]}),{headers:{'content-type':'application/json'}})));
    const state=createSeed();const initial={...duplicateMeeting(state.meetings[2]!,'busy-segment'),hostId:'me',distanceKm:undefined,elevationGainM:undefined,courseStops:[],courseCheckpoints:[],segments:[]};
    render(<MeetingForm state={state} initial={initial} onSave={vi.fn()} onClose={vi.fn()}/>);
    fireEvent.click(screen.getByRole('tab',{name:'세그먼트로 준비하기'}));fireEvent.click(screen.getByRole('button',{name:'기존 세그먼트 찾기'}));
    fireEvent.change(screen.getByLabelText('세그먼트 이름·지역 검색'),{target:{value:'강변'}});fireEvent.click(await screen.findByRole('button',{name:'구간 선택',exact:true}));
    await waitFor(()=>expect(screen.getAllByRole('button',{name:'모집글 미리보기'}).every(button=>button.hasAttribute('disabled'))).toBe(true));
    finish({id:'public-route',name:'강변 구간',distance:3200,elevationGain:0});
    await waitFor(()=>expect(screen.getAllByRole('button',{name:'모집글 미리보기'}).every(button=>!button.hasAttribute('disabled'))).toBe(true));
    expect(latestDraft().meeting?.distanceKm).toBe(3.2);expect(latestDraft().meeting?.elevationGainM).toBe(0);
  });

  it('코스 교체 전 경로와 주요 구간 삭제를 알리고 취소하면 기존 안내를 보존한다',async()=>{
    const initial={...createSeed().meetings[2]!,courseTrack:{fileName:'old.gpx',distanceKm:86,points:[{lat:37,lon:127},{lat:37.1,lon:127.1}]},segments:[{id:'old-public',name:'기존 구간',source:'public-catalog' as const,mode:'오픈' as const,instruction:'정상에서 만나요.'}]};
    render(<Harness initial={initial}/>);fireEvent.click(await screen.findByRole('button',{name:'이 코스 가져오기'}));
    const confirm=await screen.findByRole('region',{name:'코스 변경 확인'});
    expect(confirm.textContent).toContain('이전: 경로 있음 / 가져올 경로: 경로 없음');
    expect(confirm.textContent).toContain('기존 1개 → 가져올 구간 0개');
    expect(confirm.textContent).toContain('기존 구간별 진행 방식과 설명도 새 구간 안내로 교체');
    fireEvent.click(screen.getByRole('button',{name:'변경 취소'}));
    expect(screen.getByRole('region',{name:'코스 지도와 고도표'})).toBeTruthy();
    expect(screen.getByRole('link',{name:/기존 세그먼트 상세/})).toBeTruthy();
  });
  it('직접 추가한 체크포인트 이름·유형·거리·메모를 수정한다',async()=>{
    render(<Harness initial={{...createSeed().meetings[2]!,courseCheckpoints:[{name:'원래 지점',source:'manual'}]}}/>);
    fireEvent.click(screen.getByText(/체크포인트 확인·수정/));
    fireEvent.change(await screen.findByLabelText('체크포인트 이름'),{target:{value:'카페 재집결'}});
    fireEvent.change(screen.getByLabelText('유형'),{target:{value:'재집결'}});
    fireEvent.change(screen.getByLabelText('출발부터 거리 (km)'),{target:{value:'12.5'}});
    fireEvent.change(screen.getByLabelText('체크포인트 메모'),{target:{value:'입구에서 기다려요.'}});
    const points=screen.getByRole('region',{name:'코스 체크포인트'});
    expect(points.textContent).toContain('카페 재집결');expect(points.textContent).toContain('12.5km');expect(points.textContent).toContain('입구에서 기다려요.');
  });

  it('체크포인트 입력 표시를 읽기 좋게 바꿔도 원본 거리와 유형 코드는 유지한다',async()=>{
    const distance=31.264664971566393;const onChange=vi.fn();
    render(<CoursePreparation meeting={{...createSeed().meetings[2]!,courseCheckpoints:[{name:'보급소',source:'course',type:'FOOD',distanceKm:distance}]}} onChange={onChange} onBusyChange={vi.fn()}/>);
    fireEvent.click(screen.getByText(/체크포인트 확인·수정/));
    expect((await screen.findByLabelText('출발부터 거리 (km)') as HTMLInputElement).value).toBe('31.26');
    expect((screen.getByLabelText('유형') as HTMLInputElement).value).toBe('음식·보급');expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('체크포인트 이름'),{target:{value:'편의점 보급'}});
    expect(onChange.mock.calls[0]![0].courseCheckpoints[0]).toMatchObject({type:'FOOD',distanceKm:distance});
    fireEvent.change(screen.getByLabelText('출발부터 거리 (km)'),{target:{value:'12.345'}});
    expect(onChange.mock.calls[1]![0].courseCheckpoints[0].distanceKm).toBe(12.35);
  });

  it('기존 코스를 적용한 뒤 목록을 접고 다시 찾을 때 로딩한 목록을 재사용한다',async()=>{
    render(<Harness initial={createSeed().meetings[2]!}/>);
    fireEvent.click(await screen.findByRole('button',{name:'이 코스 가져오기'}));
    expect(screen.getByLabelText('기존 코스 이름 검색')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button',{name:'변경 취소'}));expect(screen.getByRole('button',{name:'이 코스 가져오기'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'이 코스 가져오기'}));fireEvent.click(await screen.findByRole('button',{name:'확인하고 적용'}));
    expect(screen.queryByLabelText('기존 코스 이름 검색')).toBeNull();expect(screen.queryByRole('button',{name:'이 코스 가져오기'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'다른 코스 찾기'}));
    expect(screen.getByRole('button',{name:'이 코스 가져오기'})).toBeTruthy();expect(loadCourseCatalog).toHaveBeenCalledTimes(1);
  });

  it('목록에 없는 경로는 고른 코스에서만 받아 가져오고, 실패하면 알린다',async()=>{
    vi.mocked(loadSavedCourse).mockResolvedValueOnce({...course,track:{fileName:'기존 강변 코스',distanceKm:42,segmentStarts:[0],points:[{lat:37,lon:127},{lat:37.1,lon:127.1}]}});
    const initial={...createSeed().meetings[2]!,courseTrack:{fileName:'old.gpx',distanceKm:86,points:[{lat:37,lon:127},{lat:37.1,lon:127.1}]}};
    render(<Harness initial={initial}/>);fireEvent.click(await screen.findByRole('button',{name:'이 코스 가져오기'}));
    expect((await screen.findByRole('region',{name:'코스 변경 확인'})).textContent).toContain('가져올 경로: 경로 있음');
    expect(loadSavedCourse).toHaveBeenLastCalledWith('saved-route', expect.objectContaining({auth: expect.anything(), firestore: expect.anything()}));
    fireEvent.click(screen.getByRole('button',{name:'변경 취소'}));
    vi.mocked(loadSavedCourse).mockRejectedValueOnce(new Error('network'));
    fireEvent.click(screen.getByRole('button',{name:'이 코스 가져오기'}));
    expect(await screen.findByText('코스 경로를 불러오지 못했어요. 다시 시도해주세요.')).toBeTruthy();
    expect(logClientError).toHaveBeenCalledWith('CoursePreparation.savedCourseImport',expect.any(Error),{courseId:'saved-route'},expect.anything());
    vi.mocked(loadSavedCourse).mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button',{name:'이 코스 가져오기'}));
    expect(await screen.findByText('이 코스는 지금 가져올 수 없어요.')).toBeTruthy();
    expect(screen.queryByRole('region',{name:'코스 변경 확인'})).toBeNull();
  });
});

it.each(["list", "detail"])("discards late old-app %s reads and starts the next app with a fresh cursor", async phase => {
  const scoped = () => ({ auth: { currentUser: { uid: "same-owner" } }, firestore: {}, functions: {}, ensureAppCheckReady: vi.fn(), getAppCheckToken: vi.fn() }) as unknown as FirebaseServices;
  const first = scoped(), next = scoped();
  const initial = { ...createSeed().meetings[2]!, courseSource: undefined, distanceKm: undefined, elevationGainM: undefined, courseStops: [], courseCheckpoints: [], courseTrack: undefined, segments: [] };
  const change = vi.fn(), busy = vi.fn();
  const tree = (services: FirebaseServices) => <FirebaseServicesProvider services={services}><CoursePreparation meeting={initial} onChange={change} onBusyChange={busy} /></FirebaseServicesProvider>;
  const oldCursor = "old-app-cursor";
  let finishList!: (value: Awaited<ReturnType<typeof loadCourseCatalogPage>>) => void;
  let finishDetail!: (value: SavedCourseChoice | null) => void;
  vi.mocked(loadCourseCatalogPage).mockResolvedValueOnce({ items: [course], cursor: oldCursor, hasMore: true });
  if (phase === "list") vi.mocked(loadCourseCatalogPage).mockImplementationOnce(() => new Promise(resolve => { finishList = resolve; }));
  else vi.mocked(loadSavedCourse).mockImplementationOnce(() => new Promise(resolve => { finishDetail = resolve; }));
  vi.mocked(loadCourseCatalogPage).mockResolvedValueOnce({ items: [{ ...course, id: "new-course", name: "New app course" }], cursor: null, hasMore: false });
  const view = render(tree(first));
  await screen.findByText(course.name);
  if (phase === "list") fireEvent.click(screen.getByRole("button", { name: "더보기" }));
  else fireEvent.click(screen.getByRole("button", { name: "이 코스 가져오기" }));
  view.rerender(tree(next));
  expect(screen.queryByText(course.name)).not.toBeInTheDocument();
  await act(async () => { if (phase === "list") finishList({ items: [course], cursor: oldCursor, hasMore: false }); else finishDetail(course); });
  expect(change).not.toHaveBeenCalled();
  expect(screen.queryByText(course.name)).not.toBeInTheDocument();
  await screen.findByText("New app course");
  expect(loadCourseCatalogPage).toHaveBeenLastCalledWith(null, next);
});
