// @vitest-environment jsdom
import { fireEvent,render,screen,cleanup } from '@testing-library/react';
import { afterEach,describe,expect,it,vi } from 'vitest';
import ClubCourseMap from './ClubCourseMap';
import {createSeed} from './domain';
const captured=vi.hoisted(()=>({map:{} as Record<string,unknown>,chart:{} as Record<string,unknown>}));
vi.mock('../../components/RouteMap',()=>({default:(props:Record<string,unknown>)=>{captured.map=props;return <div>실제 지도</div>;}}));
vi.mock('../../components/ElevationChart',()=>({ELEVATION_PLOT_AXIS_WIDTH:54,default:(props:Record<string,unknown>)=>{captured.chart=props;return <button onClick={()=>(props.onHoverIndex as (i:number)=>void)(1)}>고도 위치 가리키기</button>;}}));
afterEach(cleanup);
describe('모임 코스 지도와 고도표',()=>{
  it('기존 지도·고도 컴포넌트에 분리 경로와 실제 프로필·지점을 전달하고 위치를 연동한다',()=>{
    const meeting={...createSeed().meetings[2]!,courseTrack:{fileName:'real.gpx',distanceKm:2,segmentStarts:[0,2],points:[{lat:37,lon:127,ele:0},{lat:37.01,lon:127,ele:100},{lat:38,lon:128,ele:900},{lat:38.01,lon:128,ele:950}]},courseCheckpoints:[{name:'정상',lat:37.01,lon:127,source:'gpx' as const}]};
    render(<ClubCourseMap meeting={meeting}/>);expect(captured.map.routeParts).toEqual([[[37,127],[37.01,127]],[[38,128],[38.01,128]]]);expect(captured.map.interactive).toBe(true);expect(captured.chart.markers).toEqual([expect.objectContaining({label:'1. 정상',elevation:100})]);
    fireEvent.click(screen.getByRole('button',{name:'고도 위치 가리키기'}));expect(captured.map.markerPosition).toEqual([37.01,127]);
    fireEvent.click(screen.getByRole('button',{name:'주행 경로 2'}));expect(captured.chart.data).toEqual([expect.objectContaining({distance:0,elevation:900}),expect.objectContaining({elevation:950})]);expect(captured.map.markerPosition).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:/정상.*거리 미정/}));expect(captured.map.flyToPosition).toEqual([37.01,127]);
  // 파일의 첫 렌더와 역할 조회가 몰려 게이트 부하에서 14.5초까지 걸렸다(제한 15초) — 이 테스트에만 여유를 준다.
  },30000);
  it('가까운 동일 유형 경유지를 각 레인에 두고 거리 위치와 전체 이름을 유지한다',()=>{
    const meeting={...createSeed().meetings[2]!,courseTrack:{fileName:'ride',distanceKm:100,points:[{lat:37,lon:127},{lat:37.01,lon:127}],elevationProfile:[{distance:0,elevation:0},{distance:100000,elevation:100}]},courseCheckpoints:[{name:'첫 보급소',type:'FOOD',lat:37,lon:127,distanceKm:26.83,source:'course' as const},{name:'다음 보급소',type:'FOOD',lat:37.01,lon:127,distanceKm:27,source:'course' as const}]};
    render(<ClubCourseMap meeting={meeting}/>);const first=screen.getByRole('button',{name:'첫 보급소 · 26.83km 지도에서 경유지 보기'});const second=screen.getByRole('button',{name:'다음 보급소 · 27km 지도에서 경유지 보기'});
    expect(first.closest('.event-lane-row')).not.toBe(second.closest('.event-lane-row'));expect(first.style.left).toBe('26.83%');expect(second.style.left).toBe('27%');expect(first.textContent).toContain('26.83km');expect(first.title).toBe('첫 보급소 · 26.83km');
    fireEvent.click(first);expect(captured.map.flyToPosition).toEqual([37,127]);
  });
  it('경유지 확대와 프로필 탐색 후 전체 경로를 다시 볼 수 있고 반복 요청도 전달한다',()=>{
    const meeting={...createSeed().meetings[2]!,courseTrack:{fileName:'real.gpx',distanceKm:1,points:[{lat:37,lon:127,ele:0},{lat:37.01,lon:127,ele:100}]},courseCheckpoints:[{name:'정상',lat:37.01,lon:127,source:'gpx' as const}]};
    render(<ClubCourseMap meeting={meeting}/>);fireEvent.click(screen.getByRole('button',{name:/정상.*거리 미정/}));expect(captured.map.flyToPosition).toEqual([37.01,127]);
    fireEvent.click(screen.getByRole('button',{name:'고도 위치 가리키기'}));expect(captured.map.markerPosition).toEqual([37.01,127]);
    const fit=screen.getByRole('button',{name:'전체 경로 보기'});
    // 전체 경로 보기는 코스맵 제목 옆 아이콘 버튼이다.
    expect(fit.className).toContain('ds-btn--icon-only');expect(fit.title).toBe('전체 경로 보기');expect(fit.textContent).toBe('');expect(fit.closest('.cp-section-heading')?.querySelector('h3')?.textContent).toBe('코스맵');
    fireEvent.click(fit);expect(captured.map.flyToPosition).toBeNull();expect(captured.map.markerPosition).toBeNull();expect(captured.map.flyToRange).toEqual({startIndex:0,endIndex:1,requestId:1});expect(captured.map.fitPadding).toBe(40);
    const firstRequest=captured.map.flyToRange;fireEvent.click(screen.getByRole('button',{name:'전체 경로 보기'}));expect(captured.map.flyToRange).toEqual({startIndex:0,endIndex:1,requestId:2});expect(captured.map.flyToRange).not.toBe(firstRequest);
    fireEvent.click(screen.getByRole('button',{name:/정상.*거리 미정/}));expect(captured.map.flyToRange).toBeNull();expect(captured.map.flyToPosition).toEqual([37.01,127]);
  });
  it('GPX 의 출발·도착은 서로 다른 전용 마커이고 중간의 같은 이름 지점은 경유지로 둔다',()=>{
    const meeting={...createSeed().meetings[2]!,courseTrack:{fileName:'real.gpx',distanceKm:2,points:[{lat:37,lon:127,ele:0},{lat:37.01,lon:127,ele:50},{lat:37.02,lon:127,ele:100}]},courseCheckpoints:[
      {name:'출발',lat:37,lon:127,distanceKm:0,source:'gpx' as const},{name:'도착',lat:37.01,lon:127,distanceKm:1,source:'gpx' as const},{name:'도착',lat:37.02,lon:127,distanceKm:2,source:'gpx' as const},{name:'새 체크포인트',source:'manual' as const}]};
    render(<ClubCourseMap meeting={meeting}/>);
    const pins=(captured.map.waypoints as {icon:React.ReactElement<{'data-endpoint'?:string;style:{background:string}}>}[]).map(item=>item.icon.props);
    // 나중에 추가한 체크포인트가 끝에 붙어도(좌표 없음) 도착은 그대로다.
    expect(pins.map(pin=>pin['data-endpoint'])).toEqual(['start',undefined,'finish']);
    expect(new Set(pins.map(pin=>pin.style.background)).size).toBe(3);
    expect(screen.getByRole('button',{name:/^출발출발 · 0km$/})).toBeTruthy();
    expect(screen.getByRole('button',{name:/^도착도착 · 2km$/})).toBeTruthy();
    // 고도표 양 끝인 출발·도착은 경유지 줄에 다시 넣지 않는다.
    expect(screen.queryByRole('button',{name:/^출발 · .*지도에서 경유지 보기/})).toBeNull();
    expect(screen.getAllByRole('button',{name:/^도착 · .*지도에서 경유지 보기/})).toHaveLength(1);
  });
  it('좌표·실제 고도 정보가 없으면 개요도나 고도표를 꾸미지 않는다',()=>{
    const view=render(<ClubCourseMap meeting={createSeed().meetings[2]!}/>);expect(screen.getByText('주행 경로를 준비해주세요')).toBeTruthy();
    view.rerender(<ClubCourseMap meeting={{...createSeed().meetings[2]!,courseTrack:{fileName:'no-elevation',distanceKm:1,elevationGainM:400,points:[{lat:37,lon:127},{lat:37.01,lon:127}]}}}/>);expect(screen.getByText(/확인된 고도 데이터가 없어요/)).toBeTruthy();expect(screen.queryByRole('button',{name:'고도 위치 가리키기'})).toBeNull();
  });
  it('주최자는 「주행 경로를 준비해주세요」를 누르면 코스 준비로 가고, 참가자에겐 글자만 보인다',()=>{
    const onPrepareCourse=vi.fn();
    const view=render(<ClubCourseMap meeting={createSeed().meetings[2]!} onPrepareCourse={onPrepareCourse}/>);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByText('주행 경로를 준비해주세요'));expect(onPrepareCourse).toHaveBeenCalledOnce();
    view.rerender(<ClubCourseMap meeting={createSeed().meetings[2]!}/>);
    expect(screen.getByText('주행 경로를 준비해주세요').closest('button')).toBeNull();expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
