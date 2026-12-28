import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbeddedNavigationContext } from '../embedded/EmbeddedNavigationContext';
import { track } from "../services/analytics";
import BoardPage from './BoardPage';

vi.mock("../services/analytics", () => ({ track: vi.fn(), trackEmbedded: vi.fn().mockResolvedValue(undefined) }));
const board = vi.hoisted(() => ({ content: null as string | null, list: vi.fn(), refresh: vi.fn(), goToPage: vi.fn(), mobile: false, emptyFirstPage: false, sourceSite: null as string | null }));
vi.mock('../hooks/useMobile', () => ({ useMediaQuery: () => true, useMobile: () => board.mobile }));
vi.mock('../features/board/useBoard', () => ({
  useBoardPosts: (...args: unknown[]) => {
    board.list(...args);
    if (board.emptyFirstPage) return {
      posts: [], total: 0, totalPages: 1, page: 1, loading: false, error: null,
      pagedSearch: true, searchHasMore: true, refresh: board.refresh, goToPage: board.goToPage,
    };
    return {
      posts: [{ id: 'post-1', boardType: 'free', title: '라이딩 이야기', content: board.content ?? '본문 미리보기\n![private-photo](gs://test-orider/board_images/owner/post/photo.png)\n![public-photo](https://example.com/photo.png)', createdAt: 1720000000000, tags: ['road'], nickname: 'Rider', sourceSite: board.sourceSite, viewCount: 1200, likeCount: 4, commentCount: 2, userId: 'other', imageUrls: ['https://example.com/board-image.jpg'] }],
      total: 80, totalPages: 4, page: args[5], loading: false, error: null,
      refresh: board.refresh, goToPage: board.goToPage,
    };
  },
  useBoardMeta: () => ({ tags: [{ name: 'road', count: 3 }, { name: 'AI', count: 2 }] }),
  useMyInquiryPosts: () => ({ posts: [], loading: false, error: null, refresh: vi.fn() }),
  useDeletePost: () => ({ deletePost: vi.fn(), deleting: false }),
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'test-user' } }) }));

function Surface() {
  const location = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="url">{location.pathname}{location.search}</output>
    <output data-testid="board-return-to">{location.state?.boardReturnTo}</output>
    {location.pathname.endsWith('/post-1') ? <button onClick={() => navigate(-1)}>목록으로 복귀</button> : <BoardPage />}
  </>;
}

function renderBoard(route = '/ko/community/board') {
  return render(<MemoryRouter initialEntries={[route]}><Surface /></MemoryRouter>);
}

beforeEach(() => { vi.mocked(track).mockClear(); board.mobile = false; board.sourceSite = null; board.content = null; board.list.mockClear(); board.refresh.mockClear(); board.goToPage.mockClear(); });

describe('board navigation and independent controls', () => {
  it('lets tablet readers expand one community post, react and still open its detail', async () => {
    render(<MemoryRouter initialEntries={['/ko/embed/explore?page=community']}>
      <EmbeddedNavigationContext.Provider value={vi.fn()}><BoardPage community /></EmbeddedNavigationContext.Provider>
    </MemoryRouter>);
    const title = screen.getByRole('button', { name: '라이딩 이야기' });
    expect(title).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(title);
    expect(title).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '글 보기' })).toHaveAttribute('href', '/ko/community/board/post-1');
    expect(screen.queryByText(/gs:\/\/|private-photo|public-photo/)).not.toBeInTheDocument();
    const like = await screen.findByRole('button', { name: '좋아요 4' });
    await waitFor(() => expect(like).toBeEnabled());
    fireEvent.click(like);
    await waitFor(() => expect(like).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(title);
    expect(screen.queryByRole('link', { name: '글 보기' })).toBeNull();
  });

  it('renders markdown and body images when a post is expanded, without unsafe links', () => {
    board.content = '## 소제목\n\n**굵게** [안전](https://example.com/a) [위험](javascript:alert(1))\n\n![풍경](https://example.com/photo.png)';
    render(<MemoryRouter initialEntries={['/ko/embed/explore?page=community']}>
      <EmbeddedNavigationContext.Provider value={vi.fn()}><BoardPage community /></EmbeddedNavigationContext.Provider>
    </MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '라이딩 이야기' }));
    expect(screen.getByRole('heading', { name: '소제목' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '안전' })).toHaveAttribute('href', 'https://example.com/a');
    expect(screen.queryByRole('link', { name: '위험' })).toBeNull();
    expect(screen.getByRole('img', { name: '풍경' })).toHaveAttribute('src', 'https://example.com/photo.png');
  });

  it('keeps image alt text and storage paths out of post excerpts', () => {
    renderBoard();
    expect(screen.getByText('본문 미리보기')).toBeInTheDocument();
    expect(screen.queryByText(/gs:\/\/|private-photo|public-photo|example\.com\/photo/)).not.toBeInTheDocument();
  });

  it('reads archive deep links and follows browser history for category changes', async () => {
    renderBoard('/ko/community/board?type=archive&page=3');
    expect(screen.getByRole('heading', { level: 1, name: '게시판' })).toBeVisible();
    expect(screen.getByRole('button', { name: '이맘쯤 우리는' })).toHaveAttribute('aria-pressed', 'true');
    expect(board.list).toHaveBeenLastCalledWith('archive', 20, undefined, '', [], 3, false);
    fireEvent.click(screen.getByRole('button', { name: '작업일지' }));
    expect(screen.getByTestId('url')).toHaveTextContent('?type=devlog');
    expect(screen.queryByRole('button', { name: '글쓰기' })).not.toBeInTheDocument();
  });

  it('keeps query, tag and exclusions while paginating and returning from a title link', async () => {
    renderBoard('/ko/community/board?type=archive&q=bike&tag=road&exclude=AI');
    fireEvent.click(screen.getByRole('button', { name: '다음 페이지' }));
    expect(screen.getByTestId('url')).toHaveTextContent('type=archive&q=bike&tag=road&exclude=AI&page=2');
    fireEvent.click(screen.getByRole('link', { name: '라이딩 이야기' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/ko/community/board/post-1');
    expect(screen.getByTestId('board-return-to')).toHaveTextContent('/ko/community/board?type=archive&q=bike&tag=road&exclude=AI&page=2');
    fireEvent.click(screen.getByRole('button', { name: '목록으로 복귀' }));
    await waitFor(() => expect(board.list).toHaveBeenLastCalledWith('archive', 20, 'road', 'bike', ['AI'], 2, false));
    expect(screen.getByRole('searchbox')).toHaveValue('bike');
  });

  it('submits a new search from page one and updates the URL', () => {
    renderBoard('/ko/community/board?page=3');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' gravel ' } });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(screen.getByTestId('url')).toHaveTextContent('?q=gravel');
    expect(board.list).toHaveBeenLastCalledWith('all', 20, undefined, 'gravel', [], 1, false);
    fireEvent.click(screen.getByTitle('검색 초기화'));
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('lets tag controls filter without opening the post and identifies exclusion state', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: '태그 제외' }));
    const exclude = screen.getByRole('button', { name: 'AI 태그 제외' });
    expect(exclude).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(exclude);
    expect(exclude).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('url')).toHaveTextContent('/ko/community/board?exclude=AI');
    expect(screen.getByRole('link', { name: '라이딩 이야기' })).toHaveAttribute('href', '/ko/community/board/post-1');
  });

  it('counts only the excluded tags that filter the list, including ones outside the panel', () => {
    renderBoard('/ko/community/board?exclude=gravel&exclude=gravel');
    fireEvent.click(screen.getByRole('button', { name: '태그 제외 1개' }));
    fireEvent.click(screen.getByRole('button', { name: 'AI 태그 제외' }));
    expect(screen.getByRole('button', { name: '태그 제외 2개' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '필터 초기화' }));
    expect(screen.getByRole('button', { name: '태그 제외' })).toBeInTheDocument();
  });

  it('marks a crawled post as a summary and names its source instead of a rider', () => {
    board.sourceSite = 'clien';
    renderBoard();
    expect(screen.getByText('외부 글 요약')).toBeInTheDocument();
    expect(screen.getByText('출처: clien')).toBeInTheDocument();
    expect(screen.queryByText('Rider')).not.toBeInTheDocument();
  });

  it('keeps mobile metadata and title full width and groups only the preview with the thumbnail', () => {
    board.mobile = true;
    renderBoard();
    const thumbnail = screen.getByRole('img', { name: '썸네일' });
    const summary = thumbnail.closest('.board-list-summary');
    expect(summary).not.toBeNull();
    expect(summary).toHaveTextContent('본문 미리보기');
    expect(summary).not.toContainElement(screen.getByRole('heading', { name: '라이딩 이야기' }));
    expect(summary).not.toContainElement(screen.getByText('Rider'));
    expect(screen.getAllByRole('img', { name: '썸네일' })).toHaveLength(1);
  });

  it('clears stale search and category state when entering my posts', () => {
    renderBoard('/ko/community/board?type=devlog&q=bike&page=2');
    fireEvent.click(screen.getByRole('button', { name: '내 글' }));
    expect(screen.getByTestId('url')).toHaveTextContent('/ko/community/board?view=mine');
    expect(screen.getByRole('searchbox')).toBeDisabled();
    expect(board.list).toHaveBeenLastCalledWith('all', 20, undefined, '', [], 1, true);
  });
});

describe('app explore community list (#1929)', () => {
  function renderCommunity(route: string) {
    return render(<MemoryRouter initialEntries={[route]}><BoardPage community /></MemoryRouter>);
  }

  it('drops its own title and search box, keeps every board chip and floats the write button', () => {
    renderCommunity('/ko/embed/explore?hubPage=community');
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    // 문의·작업일지는 앱 문의 진입이 새 자리를 찾을 때까지 그대로 둔다.
    for (const name of ['전체', '작업일지', '문의/신고', '이맘쯤 우리는']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    // 글쓰기는 칩 줄이 아니라 오른쪽 아래 떠 있는 + 버튼 — 접근성 이름은 문구 그대로.
    const write = screen.getByRole('button', { name: '글쓰기' });
    expect(write.closest('.board-write-fab')).not.toBeNull();
    expect(write.closest('.board-list-controls')).toBeNull();
    expect(write).toHaveTextContent('');
    expect(screen.getAllByRole('button', { name: '글쓰기' })).toHaveLength(1);
  });

  it('labels the floating button for inquiries and hides it on the devlog chip', () => {
    const { unmount } = renderCommunity('/ko/embed/explore?hubPage=community&type=inquiry');
    expect(screen.getByRole('button', { name: '문의하기' }).closest('.board-write-fab')).not.toBeNull();
    unmount();
    renderCommunity('/ko/embed/explore?hubPage=community&type=devlog');
    expect(document.querySelector('.board-write-fab')).toBeNull();
    expect(screen.queryByRole('button', { name: '글쓰기' })).toBeNull();
  });

  it('keeps the web board write button in the header without a floating button', () => {
    renderBoard();
    expect(screen.getByRole('button', { name: '글쓰기' }).closest('.board-list-header')).not.toBeNull();
    expect(document.querySelector('.board-write-fab')).toBeNull();
  });

  it('reports an empty first search page with a next cursor as nonzero', () => {
    board.emptyFirstPage = true;
    try {
      renderCommunity('/ko/community/board?q=bike');
      expect(vi.mocked(track).mock.calls.filter(([name]) => name === "search_results")).toEqual([
        ["search_results", { category: "board", source: "page", count: 0, zero: false, has_more: true, q_len: 4, page_location: location.origin }],
      ]);
    } finally {
      board.emptyFirstPage = false;
    }
  });

  it('keeps the inquiry query and searches posts by the community query', () => {
    renderCommunity('/ko/embed/explore?hubPage=community&type=inquiry&q=bike');
    expect(screen.getByRole('button', { name: '문의/신고' })).toHaveAttribute('aria-pressed', 'true');
    expect(board.list).toHaveBeenLastCalledWith('inquiry', 20, undefined, 'bike', [], 1, false);
  });
});

it('TC-1-11: board chip, tag, mine, search and page each replace the embedded entry', () => {
  function HistoryAction() {
    return <output data-testid="history-action">{useNavigationType()}</output>;
  }
  render(<MemoryRouter initialEntries={['/ko/embed/explore?hubPage=community']}>
    <EmbeddedNavigationContext.Provider value={() => {}}>
      <HistoryAction /><Surface />
    </EmbeddedNavigationContext.Provider>
  </MemoryRouter>);
  const changes = [
    () => fireEvent.click(screen.getByRole('button', { name: '이맘쯤 우리는' })),
    () => {
      fireEvent.click(screen.getByRole('button', { name: '태그 제외' }));
      fireEvent.click(screen.getByRole('button', { name: 'AI 태그 제외' }));
    },
    () => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'gravel' } });
      fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    },
    () => fireEvent.click(screen.getByRole('button', { name: '다음 페이지' })),
    () => fireEvent.click(screen.getByRole('button', { name: '내 글' })),
  ];
  for (const change of changes) {
    const previous = screen.getByTestId('url').textContent;
    change();
    expect(screen.getByTestId('url').textContent).not.toBe(previous);
    expect(screen.getByTestId('history-action')).toHaveTextContent('REPLACE');
  }
});
