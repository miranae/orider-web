import { createElement, type ReactNode } from "react";
import { ActivityListMemoryContext, createActivityListMemory, useActivityListSession } from "../contexts/ActivityListMemory";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { announceActivityContentChange, announceActivityListInvalidation } from "../services/activityContentChanged";
import {act,renderHook,waitFor} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {useActivities,useActivitySearch} from './useActivities';
import {createMockActivity} from '../__tests__/fixtures/mockData';
const state=vi.hoisted(()=>({user:{uid:'viewer',isAnonymous:false},read:vi.fn(),services:{auth:{currentUser:null}}}));
vi.mock('../contexts/AuthContext',()=>({useAuth:()=>({user:state.user,loading:false})}));
vi.mock('../contexts/FirebaseServicesContext',()=>({useFirebaseServices:()=>state.services}));
vi.mock('../services/activityDiscovery',()=>({loadActivityDiscovery:state.read}));
vi.mock('./useActivitySafety',()=>({useActivitySafety:()=>({allows:()=>true,loading:false,error:false,retry:vi.fn()})}));
vi.mock('../config/activitySubscriptions',()=>({ACTIVITY_SUBSCRIPTIONS_ENABLED:true}));
const row=(id:string)=>createMockActivity({id,userId:'viewer'});
const page=(ids:string[]=[],cursor:string|null=null)=>({items:ids.map(row),nextCursor:cursor,exhausted:cursor===null,expiresAt:Date.now()+600_000});
beforeEach(()=>{state.user={uid:'viewer',isAnonymous:false};state.read.mockReset().mockResolvedValue(page());});
it.each(['all','friends','self','following'] as const)('asks the server for %s admission without transmitting client relationship IDs',async scope=>{
 const {result}=renderHook(()=>useActivities(scope,['friend'],{subscriptionIds:['following']}));
 await waitFor(()=>expect(result.current.loading).toBe(false));expect(state.read).toHaveBeenCalledWith(state.services,{scope,limit:3});expect(result.current.totalCount).toBe(0);
});
it('reads first 3 then 7, preserves empty continuation and does not over-fetch a fresh visit',async()=>{
 state.read.mockResolvedValueOnce(page([],'ad1.first')).mockResolvedValueOnce(page([],'ad1.second'));
 const {result}=renderHook(()=>useActivities());await waitFor(()=>expect(result.current.loadingMore).toBe(false));await waitFor(()=>expect(state.read).toHaveBeenCalledTimes(2));
 expect(state.read.mock.calls[1]![1]).toEqual({scope:'all',limit:7,cursor:'ad1.first'});expect(result.current.hasMore).toBe(true);expect(result.current.activities).toEqual([]);
});
it('merges pages without duplicating changed seek-page rows',async()=>{
 state.read.mockResolvedValueOnce(page(['a'],'ad1.first')).mockResolvedValueOnce(page(['b'],'ad1.second')).mockResolvedValueOnce(page(['b','c']));
 const {result}=renderHook(()=>useActivities());await waitFor(()=>expect(result.current.activities).toHaveLength(2));await act(async()=>result.current.loadMore());expect(result.current.activities.map(a=>a.id)).toEqual(['a','b','c']);
});
it('does not append an old request after an all-self-all cycle',async()=>{
 let resolve!:(v:ReturnType<typeof page>)=>void;
 state.read.mockResolvedValueOnce(page(['a'],'ad1.one')).mockResolvedValueOnce(page(['b'],'ad1.two')).mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 const {result,rerender}=renderHook(({scope})=>useActivities(scope),{initialProps:{scope:'all' as 'all'|'self'}});await waitFor(()=>expect(result.current.activities).toHaveLength(2));act(()=>{void result.current.loadMore();});await waitFor(()=>expect(resolve).toBeDefined());
 rerender({scope:'self'});await waitFor(()=>expect(result.current.loading).toBe(false));rerender({scope:'all'});await waitFor(()=>expect(result.current.loading).toBe(false));await act(async()=>resolve(page(['stale'])));expect(result.current.activities.some(a=>a.id==='stale')).toBe(false);
});
it('clears accumulated data when the current continuation loses access',async()=>{
 state.read.mockResolvedValueOnce(page(['a'],'ad1.one')).mockResolvedValueOnce(page(['b'],'ad1.two')).mockRejectedValueOnce({code:'functions/permission-denied'});
 const {result}=renderHook(()=>useActivities());await waitFor(()=>expect(result.current.activities).toHaveLength(2));await act(async()=>result.current.loadMore());expect(result.current.activities).toEqual([]);expect(result.current.error).toBe(true);
});
it('retains observations on a temporary continuation failure and permits retry',async()=>{
 state.read.mockResolvedValueOnce(page(['a'],'ad1.one')).mockResolvedValueOnce(page(['b'],'ad1.two')).mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(page(['c']));
 const {result}=renderHook(()=>useActivities());await waitFor(()=>expect(result.current.activities).toHaveLength(2));await act(async()=>result.current.loadMore());expect(result.current.activities).toHaveLength(2);await act(async()=>result.current.loadMore());expect(result.current.activities).toHaveLength(3);
});
function withMemory(memory = createActivityListMemory()) {
  return ({ children }: { children?: ReactNode }) =>
    createElement(ActivityListMemoryContext.Provider, { value: memory }, children);
}

const homeLists = [
  {
    name: "feed",
    useList: () => {
      const feed = useActivities("all", [], { navigationKey: "home" });
      return { items: feed.activities, loadMore: feed.loadMore, limit: 10 };
    },
  },
  {
    name: "search",
    useList: () => {
      const search = useActivitySearch("all", undefined, "home", { keyword: "ride", datePreset: "all" });
      return { items: search.results, loadMore: search.loadMoreServer, limit: 20 };
    },
  },
] as const;

it.each(homeLists)("keeps the $name depth on a comment signal and refreshes once on an access signal", async ({ useList }) => {
  const viewer = state.user as FirebaseServices["auth"]["currentUser"];
  const services = { ...state.services, auth: { currentUser: viewer } } as unknown as FirebaseServices;
  function Session({ children }: { children?: ReactNode }) {
    const memory = useActivityListSession(services, viewer);
    return createElement(ActivityListMemoryContext.Provider, { value: memory }, children);
  }
  state.read.mockResolvedValueOnce(page(["first"], "ad1.next"))
    .mockResolvedValueOnce(page(["changed"], "ad1.last"))
    .mockResolvedValueOnce(page(["last"]))
    .mockResolvedValueOnce(page(["first"]));
  const { result } = renderHook(useList, { wrapper: Session });
  await waitFor(() => expect(result.current.items).toHaveLength(1));
  await act(async () => result.current.loadMore());
  await waitFor(() => expect(result.current.items).toHaveLength(2));

  act(() => announceActivityContentChange("changed", { commentsOnly: true }));
  expect(result.current.items.map(item => item.id)).toEqual(["first", "changed"]);
  expect(state.read).toHaveBeenCalledTimes(2);

  await act(async () => result.current.loadMore());
  await waitFor(() => expect(result.current.items).toHaveLength(3));
  expect(state.read.mock.calls[2]![1]).toMatchObject({ cursor: "ad1.last" });
  act(() => announceActivityListInvalidation(services, "changed"));
  await waitFor(() => expect(result.current.items.map(item => item.id)).toEqual(["first"]));
  expect(state.read).toHaveBeenCalledTimes(4);
  expect(state.read.mock.calls[3]![1]).toMatchObject({ limit: result.current.limit });
  expect(state.read.mock.calls[3]![1]).not.toHaveProperty("cursor");
});

function sessionWrapper() {
  const viewer = state.user as FirebaseServices["auth"]["currentUser"];
  const services = { ...state.services, auth: { currentUser: viewer } } as unknown as FirebaseServices;
  function Session({ children }: { children?: ReactNode }) {
    const memory = useActivityListSession(services, viewer);
    return createElement(ActivityListMemoryContext.Provider, { value: memory }, children);
  }
  return { services, Session };
}

it.each(homeLists)("drops a late $name first page after an access signal for an activity it had not stored yet", async ({ useList }) => {
  const { services, Session } = sessionWrapper();
  let resolveLate!: (value: ReturnType<typeof page>) => void;
  state.read.mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve; }))
    .mockResolvedValueOnce(page(["kept"]));
  const { result } = renderHook(useList, { wrapper: Session });
  await waitFor(() => expect(state.read).toHaveBeenCalledOnce());

  act(() => announceActivityListInvalidation(services, "denied"));
  await act(async () => resolveLate(page(["denied", "kept"])));

  await waitFor(() => expect(result.current.items.map(item => item.id)).toEqual(["kept"]));
  expect(state.read).toHaveBeenCalledTimes(2);
});

it.each(homeLists)("drops a late $name next page after an access signal for an activity it had not stored yet", async ({ useList }) => {
  const { services, Session } = sessionWrapper();
  let resolveLate!: (value: ReturnType<typeof page>) => void;
  state.read.mockResolvedValueOnce(page(["first"], "ad1.next"))
    .mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve; }))
    .mockResolvedValueOnce(page(["first"]));
  const { result } = renderHook(useList, { wrapper: Session });
  await waitFor(() => expect(result.current.items).toHaveLength(1));
  act(() => { void result.current.loadMore(); });
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));

  act(() => announceActivityListInvalidation(services, "denied"));
  await act(async () => resolveLate(page(["denied"])));

  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(3));
  expect(result.current.items.map(item => item.id)).toEqual(["first"]);
  expect(state.read.mock.calls[2]![1]).not.toHaveProperty("cursor");
});

it.each(homeLists)("ignores an access signal for an unrelated activity once the $name has settled", async ({ useList }) => {
  const { services, Session } = sessionWrapper();
  state.read.mockResolvedValueOnce(page(["first"]));
  const { result } = renderHook(useList, { wrapper: Session });
  await waitFor(() => expect(result.current.items).toHaveLength(1));

  act(() => announceActivityListInvalidation(services, "elsewhere"));
  expect(result.current.items.map(item => item.id)).toEqual(["first"]);
  expect(state.read).toHaveBeenCalledOnce();
});

it.each(homeLists)("restarts the open $name with one first page when load more finds an expired approval", async ({ useList }) => {
  const initial = page(["first"], "ad1.next");
  state.read.mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...page(["second"], "ad1.expired"), expiresAt: initial.expiresAt + 60_000 })
    .mockImplementationOnce(async () => page(["renewed"], "ad1.fresh"));
  const { result } = renderHook(useList, { wrapper: withMemory() });
  await waitFor(() => expect(result.current.items).toHaveLength(1));
  await act(async () => result.current.loadMore());
  await waitFor(() => expect(result.current.items).toHaveLength(2));

  const clock = vi.spyOn(Date, "now").mockReturnValue(initial.expiresAt);
  try {
    expect(state.read).toHaveBeenCalledTimes(2);
    await act(async () => result.current.loadMore());
    await waitFor(() => expect(result.current.items.map(item => item.id)).toEqual(["renewed"]));
    expect(state.read).toHaveBeenCalledTimes(3);
    expect(state.read.mock.calls[2]![1]).toMatchObject({ limit: result.current.limit });
    expect(state.read.mock.calls[2]![1]).not.toHaveProperty("cursor");
  } finally {
    clock.mockRestore();
  }
});

it("restores the home list without re-reading and continues with the original period and cursor", async () => {
  state.read.mockResolvedValueOnce(page(["first"], "ad1.next"))
    .mockResolvedValueOnce(page(["second"], "ad1.last"))
    .mockResolvedValueOnce(page(["third"]));
  const options = { wrapper: withMemory() };
  const useHomeFeed = () => useActivities("all", [], { navigationKey: "home", feedFilters: { datePreset: "30d" } });
  const first = renderHook(useHomeFeed, options);
  await waitFor(() => expect(first.result.current.activities.map(item => item.id)).toEqual(["first"]));
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.read.mock.calls[0]![1]).toMatchObject({ limit: 10 });
  await act(async () => first.result.current.loadMore());
  first.unmount();

  const second = renderHook(useHomeFeed, options);
  expect(second.result.current.activities.map(item => item.id)).toEqual(["first", "second"]);
  expect(state.read).toHaveBeenCalledTimes(2);
  await act(async () => second.result.current.loadMore());
  expect(state.read.mock.calls[2]![1]).toMatchObject({
    cursor: "ad1.last", fromInclusive: state.read.mock.calls[0]![1].fromInclusive,
  });
  expect(second.result.current.activities.map(item => item.id)).toEqual(["first", "second", "third"]);
});

it("starts with one page after the viewer session changes or an approval expires", async () => {
  const memory = createActivityListMemory();
  const options = { wrapper: withMemory(memory) };
  const useHomeFeed = () => useActivities("all", [], { navigationKey: "home" });
  state.read.mockImplementation(async () => page(["fresh"], "ad1.next"));
  const initial = renderHook(useHomeFeed, options);
  await waitFor(() => expect(initial.result.current.loading).toBe(false));
  initial.unmount();

  const fresh = renderHook(useHomeFeed, { wrapper: withMemory() });
  await waitFor(() => expect(fresh.result.current.activities.map(item => item.id)).toEqual(["fresh"]));
  expect(state.read).toHaveBeenCalledTimes(2);
  fresh.unmount();

  const approvalExpired = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600_001);
  try {
    const revisited = renderHook(useHomeFeed, options);
    await waitFor(() => expect(revisited.result.current.loading).toBe(false));
    expect(state.read).toHaveBeenCalledTimes(3);
  } finally {
    approvalExpired.mockRestore();
  }
});

it("does not probe or continue automatically after an empty home feed page", async () => {
  state.read.mockResolvedValue(page([], "ad1.next"));
  const { result } = renderHook(() => useActivities("all", [], { navigationKey: "home", feedFilters: { sport: "bike" } }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.hasMore).toBe(true);
  expect(state.read).toHaveBeenCalledOnce();
});

it("discards a retained home list after a detail change invalidates it", async () => {
  state.read.mockResolvedValueOnce(page(["changed", "later"])).mockResolvedValueOnce(page(["later"]));
  const memory = createActivityListMemory();
  const options = { wrapper: withMemory(memory) };
  const useHomeFeed = () => useActivities("all", [], { navigationKey: "home" });
  const first = renderHook(useHomeFeed, options);
  await waitFor(() => expect(first.result.current.activities).toHaveLength(2));
  first.unmount();
  memory.invalidate("changed");
  const second = renderHook(useHomeFeed, options);
  expect(second.result.current.activities).toEqual([]);
  await waitFor(() => expect(second.result.current.activities.map(item => item.id)).toEqual(["later"]));
  expect(state.read).toHaveBeenCalledTimes(2);
});
it('does not read inactive search, forwards token/date and supports empty next pages',async()=>{
 state.read.mockResolvedValueOnce(page([],'ad1.search')).mockResolvedValueOnce(page(['match']));const {result}=renderHook(()=>useActivitySearch());expect(state.read).not.toHaveBeenCalled();
 act(()=>result.current.search('Ride 한강','30d'));await waitFor(()=>expect(result.current.loading).toBe(false));expect(state.read.mock.calls[0]![1]).toMatchObject({scope:'all',keyword:'ride',limit:20,fromInclusive:expect.any(Number)});expect(result.current.hasMore).toBe(true);act(()=>result.current.loadMore());await waitFor(()=>expect(result.current.results).toHaveLength(1));
});
it('hides old-account search results while the new request is pending',async()=>{
 state.read.mockResolvedValueOnce(page(['old'])).mockImplementationOnce(()=>new Promise(()=>{}));const {result,rerender}=renderHook(()=>useActivitySearch());act(()=>result.current.search('ride'));await waitFor(()=>expect(result.current.results).toHaveLength(1));state.user={uid:'other',isAnonymous:false};rerender();expect(result.current.results).toEqual([]);
});
it("searches the server friend scope on both cursor pages", async () => {
  state.read.mockResolvedValueOnce(page([], "ad1.search")).mockResolvedValueOnce(page(["beyond-initial-friends"]));
  const { result } = renderHook(() => useActivitySearch("friends"));
  act(() => result.current.search("ride"));
  await waitFor(() => expect(result.current.hasMoreServerResults).toBe(true));
  act(() => result.current.loadMoreServer());
  await waitFor(() => expect(result.current.results.map(item => item.id)).toEqual(["beyond-initial-friends"]));
  expect(state.read.mock.calls.map(([, request]) => request)).toEqual([
    expect.objectContaining({ scope: "friends", keyword: "ride" }),
    expect.objectContaining({ scope: "friends", keyword: "ride", cursor: "ad1.search" }),
  ]);
});
it('uses the server following scope and reset clears search rows',async()=>{
 state.read.mockResolvedValue(page(['match']));const {result}=renderHook(()=>useActivitySearch("following",{ids:['not-authority'],key:'k',ready:true}));act(()=>result.current.search('ride'));await waitFor(()=>expect(result.current.results).toHaveLength(1));expect(state.read.mock.calls[0]![1]).toMatchObject({scope:'following'});act(()=>result.current.reset());expect(result.current.results).toEqual([]);expect(result.current.active).toBe(false);
});
it('shares a current initial request across concurrent mounts',async()=>{
 let resolve!:(v:ReturnType<typeof page>)=>void;state.read.mockImplementation(()=>new Promise(r=>{resolve=r;}));const a=renderHook(()=>useActivities()),b=renderHook(()=>useActivities());await waitFor(()=>expect(state.read).toHaveBeenCalledOnce());await act(async()=>resolve(page(['shared'])));expect(a.result.current.activities).toHaveLength(1);expect(b.result.current.activities).toHaveLength(1);
});
it('keeps a successful empty feed distinct from a failed initial request and manual retry',async()=>{
 state.read.mockRejectedValue(Error('offline'));const {result}=renderHook(()=>useActivities());await waitFor(()=>expect(result.current.error).toBe(true),{timeout:3500});expect(result.current.activities).toEqual([]);state.read.mockResolvedValue(page());act(()=>result.current.retry());await waitFor(()=>expect(result.current.error).toBe(false));await waitFor(()=>expect(result.current.loading).toBe(false));expect(result.current.activities).toEqual([]);
});
it('settles a hanging initial request after a single bounded timeout retry',async()=>{
 vi.useFakeTimers();try{state.read.mockImplementation(()=>new Promise(()=>{}));const {result,unmount}=renderHook(()=>useActivities());await act(async()=>{await vi.advanceTimersByTimeAsync(25000);});expect(result.current.loading).toBe(false);expect(result.current.error).toBe(true);expect(state.read).toHaveBeenCalledTimes(2);unmount();}finally{vi.useRealTimers();}
});
it("restores search results and its original first page without new reads", async () => {
  const ids = Array.from({ length: 25 }, (_, i) => String(i));
  state.read.mockResolvedValueOnce(page(ids.slice(0, 20), "ad1.more"))
    .mockResolvedValueOnce(page(ids.slice(20), "ad1.denied"))
    .mockRejectedValueOnce({ code: "functions/permission-denied" })
    .mockResolvedValueOnce(page(["new-first-page"]));
  const options = { wrapper: withMemory() };
  const useHomeSearch = () => useActivitySearch("all", undefined, "home", { keyword: "ride", datePreset: "all" });
  const first = renderHook(useHomeSearch, options);
  await waitFor(() => expect(first.result.current.results).toHaveLength(20));
  act(() => first.result.current.loadMore());
  await waitFor(() => expect(first.result.current.results).toHaveLength(25));
  first.unmount();

  const second = renderHook(useHomeSearch, options);
  expect(second.result.current.results.map(item => item.id)).toEqual(ids);
  expect(second.result.current.firstPage?.results).toHaveLength(20);
  expect(state.read).toHaveBeenCalledTimes(2);
  act(() => second.result.current.loadMore());
  await waitFor(() => expect(second.result.current.error).toBe(true));
  expect(second.result.current.results).toEqual([]);
  second.unmount();

  const third = renderHook(useHomeSearch, options);
  await waitFor(() => expect(third.result.current.results.map(item => item.id)).toEqual(["new-first-page"]));
  expect(state.read).toHaveBeenCalledTimes(4);
});
it('sends sport and period filters to the server query and restarts the feed when they change',async()=>{
 const {result,rerender}=renderHook(({sport})=>useActivities('all',[],{feedFilters:{sport,datePreset:'30d'}}),{initialProps:{sport:'run' as 'run'|'bike'|'all'}});
 await waitFor(()=>expect(result.current.loading).toBe(false));
 expect(state.read.mock.calls[0]![1]).toEqual({scope:'all',limit:3,discipline:'run',fromInclusive:expect.any(Number)});
 const from=state.read.mock.calls[0]![1].fromInclusive as number;expect(Date.now()-from).toBeGreaterThanOrEqual(30*86400000);
 rerender({sport:'bike'});await waitFor(()=>expect(state.read.mock.calls.some(([,req])=>req.discipline==='bike')).toBe(true));
 rerender({sport:'all'});await waitFor(()=>expect(state.read.mock.calls.at(-1)![1]).not.toHaveProperty('discipline'));
});
it('falls back to an unfiltered read when an older server rejects the filter fields',async()=>{
 state.read.mockRejectedValueOnce({code:'functions/invalid-argument'}).mockResolvedValueOnce(page(['a']));
 const {result}=renderHook(()=>useActivities('all',[],{feedFilters:{sport:'bike'}}));
 await waitFor(()=>expect(result.current.activities).toHaveLength(1));
 expect(state.read.mock.calls[0]![1]).toMatchObject({discipline:'bike'});expect(state.read.mock.calls[1]![1]).toEqual({scope:'all',limit:3});
});
it('does not hide a real invalid-argument when no filter was sent',async()=>{
 state.read.mockRejectedValue({code:'functions/invalid-argument'});
 const {result}=renderHook(()=>useActivities());await waitFor(()=>expect(result.current.error).toBe(true),{timeout:3500});
 expect(state.read.mock.calls.every(([,req])=>!('discipline' in req))).toBe(true);
});
it.each([[page(),false],[page(['other']),true],[page([],'ad1.unknown'),null]] as const)('probes once without filters when the filtered feed is empty (%#)',async(probe,expected)=>{
 state.read.mockResolvedValueOnce(page()).mockResolvedValueOnce(probe);
 const {result}=renderHook(()=>useActivities('self',[],{feedFilters:{sport:'swim'}}));
 await waitFor(()=>expect(state.read).toHaveBeenCalledTimes(2));
 expect(state.read.mock.calls[1]![1]).toEqual({scope:'self',limit:1});
 await waitFor(()=>expect(result.current.hasUnfilteredActivity).toBe(expected));
});
it('does not probe without filters or when the filtered feed has rows',async()=>{
 const a=renderHook(()=>useActivities());await waitFor(()=>expect(a.result.current.loading).toBe(false));expect(state.read).toHaveBeenCalledTimes(1);
 state.read.mockReset().mockResolvedValueOnce(page(['run']));
 const b=renderHook(()=>useActivities('self',[],{feedFilters:{sport:'run'}}));await waitFor(()=>expect(b.result.current.activities).toHaveLength(1));expect(state.read).toHaveBeenCalledTimes(1);
});

it.each(["appCheck/initial-throttle", "appCheck/throttled"])("stops automatic retries on %s 403 and clears the notice on recovery", async code => {
  state.read.mockRejectedValueOnce({code, customData: {httpStatus: 403}});
  const {result} = renderHook(() => useActivities("all", [], { navigationKey: "home" }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.verificationBlocked).toBe(true);
  expect(result.current.error).toBe(true);
  expect(result.current.hasMore).toBe(false);
  expect(state.read).toHaveBeenCalledTimes(1);
  state.read.mockResolvedValue(page(["ok"]));
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.activities).toHaveLength(1));
  expect(result.current.verificationBlocked).toBe(false);
  expect(state.read).toHaveBeenCalledTimes(2);
});

it("preserves visible cards if verification fails loading more", async () => {
  state.read.mockResolvedValueOnce(page(["first"], "ad1.next")).mockRejectedValueOnce({
    code: "appCheck/throttled", customData: {httpStatus: 403},
  });
  const {result} = renderHook(() => useActivities("all", [], { navigationKey: "home" }));
  await waitFor(() => expect(result.current.activities).toHaveLength(1));
  await act(async () => result.current.loadMore());
  expect(result.current.verificationBlocked).toBe(true);
  expect(result.current.activities).toHaveLength(1);
  expect(result.current.hasMore).toBe(false);
});

it("keeps transient feed recovery distinct from attestation refusal", async () => {
  state.read.mockRejectedValueOnce({code:"appCheck/initial-throttle",customData:{httpStatus:503}})
    .mockResolvedValueOnce(page(["ok"]));
  const {result} = renderHook(() => useActivities("all", [], { navigationKey: "home" }));
  await waitFor(() => expect(result.current.activities).toHaveLength(1), {timeout: 3000});
  expect(result.current.verificationBlocked).toBe(false);
});
