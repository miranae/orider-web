import { act, renderHook, waitFor } from '@testing-library/react';
import { useLinkedPublicActivity } from './useLinkedPublicActivity';
import { readPublicActivityDetail } from '../services/publicActivityDetailCache';
import type { FirebaseServices } from '../contexts/FirebaseServicesContext';
const fixture=vi.hoisted(()=>({services:{auth:{currentUser:{uid:'a'} as {uid:string}|null},firestore:{app:{options:{}}}},load:vi.fn(),changed:()=>{},revision:()=>{}}));
vi.mock('../contexts/FirebaseServicesContext',()=>({useFirebaseServices:()=>fixture.services}));
vi.mock('../services/publicActivityDetail',()=>({createPublicActivityClient:()=>({load:fixture.load}),isPublicActivityAccessError:(error:{code?:string})=>error.code==='functions/permission-denied'}));
vi.mock('firebase/auth',()=>({onAuthStateChanged:(_auth:unknown,listener:()=>void)=>{fixture.changed=listener;return ()=>{};}}));
vi.mock('firebase/firestore',()=>({
 doc:(_:unknown,collection:string,id:string)=>`${collection}/${id}`,
 onSnapshot:(path:string,_:unknown,emit:(snapshot:unknown)=>void)=>{
  const send=(seq:number)=>emit({metadata:{fromCache:false},data:()=>({seq})});
  send(1);
  if(path.startsWith('activity_map_signals/'))fixture.revision=()=>send(2);
  return ()=>{};
 },
}));
const detail=(id:string)=>({activity:{id,nickname:'safe',description:'ride'},content:{activityId:id}});
beforeEach(()=>{fixture.load.mockReset();fixture.services={auth:{currentUser:{uid:'a'}},firestore:{app:{options:{}}}};});
it('uses public detail and clears on failed reauthorization',async()=>{
 fixture.load.mockResolvedValue(detail('ride'));
 const {result}=renderHook(()=>useLinkedPublicActivity('ride'));
 await waitFor(()=>expect(result.current.detail?.activity.id).toBe('ride'));
 fixture.load.mockRejectedValue({code:'functions/permission-denied'});
 act(()=>window.dispatchEvent(new Event('orider:activity-safety-changed')));
 expect(result.current.detail).toBeNull();
 await waitFor(()=>expect(fixture.load).toHaveBeenCalledTimes(2));
});
it('rejects stale ID responses and reuses data only for the same UID',async()=>{
 let finish!:(v:unknown)=>void;fixture.load.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const {result,rerender}=renderHook(({id})=>useLinkedPublicActivity(id),{initialProps:{id:'old'}});
 const old=finish;fixture.load.mockResolvedValue(detail('new'));rerender({id:'new'});
 await waitFor(()=>expect(result.current.detail?.activity.id).toBe('new'));
 await act(async()=>old(detail('old')));expect(result.current.detail?.activity.id).toBe('new');
 act(()=>{fixture.services.auth.currentUser={uid:'a'};fixture.changed();});expect(result.current.detail?.activity.id).toBe('new');
 act(()=>{fixture.services.auth.currentUser={uid:'b'};fixture.changed();});expect(result.current.detail).toBeNull();
});
it('removes prior project data and rejects mismatched DTO IDs',async()=>{
 fixture.load.mockResolvedValue(detail('ride'));const {result,rerender}=renderHook(()=>useLinkedPublicActivity('ride'));
 await waitFor(()=>expect(result.current.detail).not.toBeNull());
 fixture.services={auth:{currentUser:{uid:'a'}},firestore:{app:{options:{}}}};fixture.load.mockResolvedValue(detail('foreign'));rerender();
 expect(result.current.detail).toBeNull();await act(async()=>{});expect(result.current.detail).toBeNull();
});

it('shares the preview with the activity detail and masks it on a remote visibility revision', async () => {
 fixture.load.mockResolvedValue(detail('ride'));
 const first = renderHook(() => useLinkedPublicActivity('ride'));
 await waitFor(() => expect(first.result.current.detail?.activity.id).toBe('ride'));
 first.unmount();

 const services = fixture.services as unknown as FirebaseServices;
 const targetLoad = vi.fn();
 await expect(readPublicActivityDetail(services, 'ride', targetLoad, { contextUid: 'a' })).resolves.toMatchObject({ detail: detail('ride') });
 expect(targetLoad).not.toHaveBeenCalled();
 const reopened = renderHook(() => useLinkedPublicActivity('ride'));
 await waitFor(() => expect(reopened.result.current.detail?.activity.id).toBe('ride'));
 expect(fixture.load).toHaveBeenCalledOnce();

 fixture.load.mockRejectedValueOnce({ code: 'functions/permission-denied' });
 act(() => fixture.revision());
 expect(reopened.result.current.detail).toBeNull();
 await waitFor(() => expect(fixture.load).toHaveBeenCalledTimes(2));
});

it('does not repeat a denied read until the user retries', async () => {
 fixture.load.mockRejectedValue({code:'functions/permission-denied'});
 const view = renderHook(() => useLinkedPublicActivity('ride'));
 await waitFor(() => expect(fixture.load).toHaveBeenCalledOnce());
 await act(async () => document.dispatchEvent(new Event('visibilitychange')));
 expect(view.result.current.detail).toBeNull();
 expect(fixture.load).toHaveBeenCalledOnce();
 await act(async () => view.result.current.retry());
 expect(fixture.load).toHaveBeenCalledTimes(2);
});
it('does not poll the linked activity while the post stays open',async()=>{
 fixture.load.mockResolvedValue(detail('ride'));
 vi.useFakeTimers();
 try{
  const {result}=renderHook(()=>useLinkedPublicActivity('ride'));
  await act(async()=>{await Promise.resolve();});
  expect(result.current.detail?.activity.id).toBe('ride');
  await act(async()=>{await vi.advanceTimersByTimeAsync(10*60_000);});
  expect(fixture.load).toHaveBeenCalledTimes(1);
  expect(result.current.detail?.activity.id).toBe('ride');
 }finally{vi.useRealTimers();}
});
it('reuses the same authorized preview on tab return and ignores unrelated changes', async () => {
 fixture.load.mockResolvedValue(detail('ride'));
 const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
 try {
  const { result } = renderHook(() => useLinkedPublicActivity('ride'));
  await waitFor(() => expect(result.current.detail?.activity.id).toBe('ride'));
  visibility.mockReturnValue('hidden');
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(result.current.detail).toBeNull();
  visibility.mockReturnValue('visible');
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  act(() => window.dispatchEvent(new CustomEvent('orider:activity-content-changed', { detail: { activityId: 'different' } })));
  expect(result.current.detail?.activity.id).toBe('ride');
  expect(fixture.load).toHaveBeenCalledTimes(1);
 } finally { visibility.mockRestore(); }
});

it('masks an expired post preview on tab return until the reader retries', async () => {
 fixture.load.mockResolvedValue(detail('ride'));
 const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
 try {
  const { result } = renderHook(() => useLinkedPublicActivity('ride'));
  await waitFor(() => expect(result.current.detail?.activity.id).toBe('ride'));
  clock.mockReturnValue(100_000 + 5 * 60_000 + 1);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(result.current.detail).toBeNull();
  expect(result.current.expired).toBe(true);
  expect(fixture.load).toHaveBeenCalledTimes(1);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.detail?.activity.id).toBe('ride'));
  expect(fixture.load).toHaveBeenCalledTimes(2);
 } finally { clock.mockRestore(); }
});
