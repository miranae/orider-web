import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbeddedNavigationContext } from '../embedded/EmbeddedNavigationContext';
import BoardPage from './BoardPage';

const store = vi.hoisted(() => ({ liked: false, fail: false, finish: null as null | (() => void), hold: false }));
const list = vi.hoisted(() => ({ posts: [] as Record<string, unknown>[] }));
const freshPost = () => ({ id: 'post-1', boardType: 'free', title: '라이딩 이야기', content: '본문', createdAt: 1720000000000, tags: [], nickname: 'Rider', viewCount: 1, likeCount: 4, commentCount: 0, userId: 'other' });

vi.mock('firebase/firestore', async (importOriginal) => {
  const write = (liked: boolean) => async () => {
    if (store.hold) await new Promise<void>(resolve => { store.finish = resolve; });
    if (store.fail) throw new Error('write failed');
    store.liked = liked;
  };
  return {
    ...await importOriginal<typeof import('firebase/firestore')>(),
    doc: vi.fn(() => ({})),
    onSnapshot: vi.fn((_ref, next: (snap: { exists: () => boolean }) => void) => { next({ exists: () => store.liked }); return () => {}; }),
    setDoc: vi.fn(write(true)),
    deleteDoc: vi.fn(write(false)),
  };
});
vi.mock('../services/analytics', () => ({ track: vi.fn(), trackEmbedded: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../hooks/useMobile', () => ({ useMediaQuery: () => true, useMobile: () => false }));
vi.mock('../features/board/useBoard', () => ({
  useBoardPosts: () => ({ posts: list.posts, total: 1, totalPages: 1, page: 1, loading: false, error: null, refresh: vi.fn(), goToPage: vi.fn() }),
  useBoardMeta: () => ({ tags: [] }),
  useMyInquiryPosts: () => ({ posts: [], loading: false, error: null, refresh: vi.fn() }),
  useDeletePost: () => ({ deletePost: vi.fn(), deleting: false }),
}));
vi.mock('../features/board/useBoardBlocks', () => ({ useBoardBlocks: () => ({ blockedUsers: [], loading: false, error: null, retry: vi.fn(), unblock: vi.fn(), pending: false }) }));
vi.mock('../contexts/AuthContext', () => {
  const user = { uid: 'test-user' };
  return { useAuth: () => ({ user }) };
});

const page = () => <MemoryRouter initialEntries={['/ko/embed/explore?page=community']}>
  <EmbeddedNavigationContext.Provider value={vi.fn()}><BoardPage community /></EmbeddedNavigationContext.Provider>
</MemoryRouter>;
const title = () => screen.getByRole('button', { name: '라이딩 이야기' });
const like = async (count: number) => {
  const button = await screen.findByRole('button', { name: `좋아요 ${count}` });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};

beforeEach(() => { Object.assign(store, { liked: false, fail: false, finish: null, hold: false }); list.posts = [freshPost()]; });

describe('tablet community likes', () => {
  it('keeps the saved count through collapse and reopen', async () => {
    render(page());
    fireEvent.click(title());
    fireEvent.click(await like(4));
    await waitFor(() => expect(screen.getByRole('button', { name: '좋아요 5' })).toBeEnabled());
    fireEvent.click(title());
    expect(screen.getByText('좋아요 5')).toBeInTheDocument();
    fireEvent.click(title());
    const reopened = await like(5);
    expect(reopened).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(reopened);
    await like(4);
    fireEvent.click(title());
    expect(screen.getByText('좋아요 4')).toBeInTheDocument();
  });

  it('applies a save that finishes after collapsing, until the list is read again', async () => {
    store.hold = true;
    const view = render(page());
    fireEvent.click(title());
    fireEvent.click(await like(4));
    fireEvent.click(title());
    store.finish!();
    expect(await screen.findByText('좋아요 5')).toBeInTheDocument();
    list.posts = [freshPost()];
    view.rerender(page());
    expect(screen.getByText('좋아요 4')).toBeInTheDocument();
  });

  it('leaves the list count unchanged when saving fails', async () => {
    store.fail = true;
    render(page());
    fireEvent.click(title());
    fireEvent.click(await like(4));
    await like(4);
    fireEvent.click(title());
    expect(screen.getByText('좋아요 4')).toBeInTheDocument();
  });
});
