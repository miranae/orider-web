import { act, renderHook, waitFor } from '@testing-library/react';
import { getDocs, startAfter, where, orderBy, setDoc, updateDoc } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockCallableInvocations, setCallableImplementation, setCollectionDocs } from '../../__tests__/mocks/firebase';
import { clearBoardPageCursors } from './pageCursorCache';
import { useBoardPosts, useMyInquiryPosts, useCreatePost, useDeletePost } from './useBoard';

const auth = vi.hoisted(() => ({ user: { uid: 'first-user' } as { uid: string } | null }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => auth }));

const searchPosts = Array.from({ length: 7 }, (_, index) => ({
  id: `post-${index}`, title: `Post ${index}`, createdAt: 100, pinned: index < 2,
}));

beforeEach(() => {
  clearBoardPageCursors();
  auth.user = { uid: 'first-user' };
  vi.mocked(getDocs).mockClear();
  vi.mocked(startAfter).mockClear();
  setCallableImplementation('searchBoardPosts', (value) => {
    const params = value as { pageCursor?: { id: string } };
    const start = params.pageCursor ? searchPosts.findIndex(post => post.id === params.pageCursor?.id) + 1 : 0;
    const posts = searchPosts.slice(start, start + 2);
    return { data: { posts, hasMore: start + 2 < searchPosts.length, nextCursor: posts.length ? { createdAt: 100, id: posts[posts.length - 1].id } : null } };
  });
});

describe('board URL pagination', () => {
  it('loads one bounded search page per click and retains same-timestamp results without duplicates', async () => {
    const { result } = renderHook(() => useBoardPosts('all', 20, undefined, 'bike'));
    await waitFor(() => expect(result.current.posts.map(post => post.id)).toEqual(['post-0', 'post-1']));
    act(() => { result.current.loadMoreSearch?.(); result.current.loadMoreSearch?.(); });
    await waitFor(() => expect(result.current.posts.map(post => post.id)).toEqual(['post-0', 'post-1', 'post-2', 'post-3']));
    expect(mockCallableInvocations.at(-1)?.data).toMatchObject({ keyword: 'bike', limitCount: 20, pageOnly: true, publicOnly: true, pageCursor: { createdAt: 100, id: 'post-1' } });
  });

  it('reuses the prior page anchor across remounts without reading preceding pages again', async () => {
    setCollectionDocs('board_posts', searchPosts);
    const first = renderHook(() => useBoardPosts('all', 2));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    first.unmount();
    vi.mocked(getDocs).mockClear(); vi.mocked(startAfter).mockClear();
    const second = renderHook(() => useBoardPosts('all', 2, undefined, undefined, [], 2));
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    // 저장된 앵커로 페이지 본문만 한 번 읽는다.
    expect(vi.mocked(getDocs).mock.calls.length).toBe(1);
    expect(startAfter).toHaveBeenCalledWith(100, 'post-6');
    second.unmount();
  });

  it('keeps a board fetch successful when a fixture has no usable cursor timestamp', async () => {
    setCollectionDocs('board_posts', [{ id: 'legacy', title: 'Legacy post' }]);
    const { result } = renderHook(() => useBoardPosts('all'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.posts.map(post => post.id)).toEqual(['legacy']);
  });

  it('uses the bounded cursor search for archives too', async () => {
    const { result } = renderHook(() => useBoardPosts('archive'));
    await waitFor(() => expect(result.current.posts.map(post => post.id)).toEqual(['post-0', 'post-1']));
    expect(mockCallableInvocations.at(-1)?.data).toMatchObject({ boardType: 'archive', pageOnly: true, pageCursor: null, limitCount: 20 });
  });

  it('does not reuse a previous category cursor after changing filters', async () => {
    setCollectionDocs('board_posts', searchPosts);
    const { result, rerender } = renderHook(({ tag, page }) => useBoardPosts('all', 2, tag, undefined, [], page), { initialProps: { tag: 'road', page: 1 } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const previousSnapshot = await vi.mocked(getDocs).mock.results.at(-1)!.value;
    const previousCursor = previousSnapshot.docs.at(-1);
    vi.mocked(getDocs).mockClear();
    vi.mocked(startAfter).mockClear();
    rerender({ tag: 'gravel', page: 2 });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.page).toBe(2);
    // 캐시가 없는 새 필터는 앞 문서를 새로 읽어 offset을 계산한다.
    expect(vi.mocked(getDocs).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(vi.mocked(startAfter).mock.calls.every(call => call[0] !== previousCursor)).toBe(true);
  });

  it('reads only the requested page when filters change from a later page', async () => {
    setCollectionDocs('board_posts', searchPosts);
    const { result, rerender } = renderHook(({ tag, page }) => useBoardPosts('all', 2, tag, undefined, [], page), { initialProps: { tag: 'road', page: 3 } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.mocked(getDocs).mockClear();
    rerender({ tag: 'gravel', page: 1 });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.page).toBe(1);
    expect(vi.mocked(getDocs)).toHaveBeenCalledTimes(1);
  });

  it('limits only latest undeleted inquiries rather than arbitrary owner posts', async () => {
    const { result } = renderHook(() => useMyInquiryPosts());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(where).toHaveBeenCalledWith('boardType', '==', 'inquiry');
    expect(where).toHaveBeenCalledWith('deletedAt', '==', null);
    expect(orderBy).toHaveBeenCalledWith('createdAt', 'desc');
  });

  it('hides private inquiry results while another account is loading', async () => {
    setCollectionDocs('board_posts', [{ ...searchPosts[0]!, boardType: 'inquiry', deletedAt: null }]);
    const { result, rerender } = renderHook(() => useMyInquiryPosts());
    await waitFor(() => expect(result.current.posts).toHaveLength(1));
    vi.mocked(getDocs).mockImplementationOnce(() => new Promise(() => {}));
    act(() => { auth.user = { uid: 'second-user' }; rerender(); });
    expect(result.current.posts).toEqual([]);
    expect(result.current.loading).toBe(true);
  });

  it('never returns another account’s private inquiries when the new account request fails', async () => {
    setCollectionDocs('board_posts', [{ ...searchPosts[0]!, boardType: 'inquiry', deletedAt: null }]);
    const { result, rerender } = renderHook(() => useMyInquiryPosts());
    await waitFor(() => expect(result.current.posts).toHaveLength(1));
    vi.mocked(getDocs).mockRejectedValueOnce(new Error('permission-denied'));
    act(() => { auth.user = { uid: 'second-user' }; rerender(); });
    await waitFor(() => expect(result.current.error?.message).toBe('permission-denied'));
    expect(result.current.loading).toBe(false);
    expect(result.current.posts).toEqual([]);
  });

  it('never returns another owner’s posts when the new owner request fails', async () => {
    setCollectionDocs('board_posts', searchPosts);
    const { result, rerender } = renderHook(() => useBoardPosts('all', 2, undefined, undefined, [], 1, true));
    await waitFor(() => expect(result.current.posts).toHaveLength(7));
    vi.mocked(getDocs).mockRejectedValueOnce(new Error('permission-denied'));
    act(() => { auth.user = { uid: 'second-user' }; rerender(); });
    await waitFor(() => expect(result.current.error?.message).toBe('permission-denied'));
    expect(result.current.loading).toBe(false);
    expect(result.current.posts).toEqual([]);
  });

  it('clears owner data immediately when the signed-in account signs out' , async () => {
    setCollectionDocs('board_posts', searchPosts);
    const { result, rerender } = renderHook(() => useBoardPosts('all', 2, undefined, undefined, [], 1, true));
    await waitFor(() => expect(result.current.posts).toHaveLength(7));
    act(() => { auth.user = null; rerender(); });
    expect(result.current.posts).toEqual([]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.total).toBe(0);
  });
});

 it('creates the post at the ID allocated before protected attachment upload', async () => {
  const { result } = renderHook(() => useCreatePost());
  let id: string | undefined;
  await act(async () => { id = await result.current.createPost({ boardType: 'inquiry', title: 'Private', content: 'Body', isPrivate: true, imageUrls: ['gs://bucket/board_images/first-user/preallocated/image.png'] }, 'preallocated'); });
  expect(id).toBe('preallocated');
  expect(setDoc).toHaveBeenCalledWith(expect.objectContaining({ path: 'board_posts/preallocated' }), expect.objectContaining({ userId: 'first-user', isPrivate: true }));
 });


describe('retained board mutation refresh', () => {
  it('refreshes mounted posts and inquiry lists after create and delete while preserving the page', async () => {
    setCollectionDocs('board_posts', [{...searchPosts[0]!, boardType:'inquiry', deletedAt:null}]);
    const { result } = renderHook(() => ({
      list: useBoardPosts('all', 2, undefined, undefined, [], 2),
      inquiries: useMyInquiryPosts(), create: useCreatePost(), remove: useDeletePost(),
    }));
    await waitFor(() => expect(result.current.list.posts).toHaveLength(1));
    await waitFor(() => expect(result.current.inquiries.posts).toHaveLength(1));
    setCollectionDocs('board_posts', [...searchPosts.slice(0,2).map(post=>({...post,boardType:'inquiry',deletedAt:null}))]);
    await act(async () => { await result.current.create.createPost({boardType:'inquiry',title:'New',content:'Body'},'new'); });
    await waitFor(() => expect(result.current.list.posts).toHaveLength(2));
    await waitFor(() => expect(result.current.inquiries.posts).toHaveLength(2));
    expect(result.current.list.page).toBe(2);
    setCollectionDocs('board_posts', []);
    await act(async () => { await result.current.remove.deletePost('post-0'); });
    await waitFor(() => expect(result.current.list.posts).toEqual([]));
    await waitFor(() => expect(result.current.inquiries.posts).toEqual([]));
    expect(result.current.list.page).toBe(2);
  });
  it('invalidates an existing search cursor after a successful post mutation', async () => {
    const { result } = renderHook(() => ({list:useBoardPosts('archive'),remove:useDeletePost()}));
    await waitFor(() => expect(result.current.list.posts[0]?.id).toBe('post-0'));
    setCallableImplementation('searchBoardPosts',()=>({data:{posts:[{...searchPosts[1]!,title:'Current'}],hasMore:false,nextCursor:null}}));
    await act(async () => { await result.current.remove.deletePost('post-0'); });
    await waitFor(() => expect(result.current.list.posts.map(post=>post.id)).toEqual(['post-1']));
  });
  it('keeps the current list when the mutation fails', async () => {
    setCollectionDocs('board_posts',searchPosts);
    const { result } = renderHook(() => ({list:useBoardPosts('all'),remove:useDeletePost()}));
    await waitFor(() => expect(result.current.list.posts).toHaveLength(7));
    const reads=vi.mocked(getDocs).mock.calls.length;
    vi.mocked(updateDoc).mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => { await expect(result.current.remove.deletePost('post-0')).rejects.toThrow('unavailable'); });
    expect(vi.mocked(getDocs).mock.calls.length).toBe(reads);
    expect(result.current.list.posts).toHaveLength(7);
  });
});
