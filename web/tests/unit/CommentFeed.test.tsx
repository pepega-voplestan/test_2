import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act, within } from '@testing-library/react';
import React, { useEffect } from 'react';
import {
  COMMENT_FEED_PANEL_OPEN_KEY,
  CommentFeedProvider,
  useCommentFeed,
  useCommentFeedReturn,
} from '../../context/CommentFeedContext';
import CommentFeedToggle from '../../components/CommentFeedToggle';
import CommentFeedPanel from '../../components/CommentFeedPanel';
import { previewText, hasAttachment } from '../../utils/commentFeedPreview';
import { formatCommentFeedTime } from '../../utils/commentFeedTime';

const mockUseAuth = vi.fn();
const mockUseIgnoredUsers = vi.fn();
const mockUseContentPreferences = vi.fn();
const mockNavigateTo = vi.fn();
let mockRoute: { page: string } = { page: 'feed' };
let sseHandlers: Record<string, (data: Record<string, unknown>) => void> = {};

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../context/IgnoredUsersContext', () => ({
  useIgnoredUsers: () => mockUseIgnoredUsers(),
}));

vi.mock('../../context/ContentPreferencesContext', () => ({
  useContentPreferences: () => mockUseContentPreferences(),
}));

vi.mock('../../hooks/useSSE', () => ({
  useSSE: (listeners: Record<string, (data: Record<string, unknown>) => void>) => {
    sseHandlers = listeners;
  },
}));

vi.mock('../../hooks/useRoute', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
  useRoute: () => mockRoute,
}));

function stubMatchMedia(mobile: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: mobile && String(query).includes('max-width: 767px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function stubDrawerMatchMedia() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: String(query).includes('min-width: 768px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('comment-feed-open');
  vi.unstubAllGlobals();
  // Restore default desktop matchMedia from setup.ts after mobile stubs.
  stubMatchMedia(false);
  sseHandlers = {};
  mockNavigateTo.mockReset();
});

const user = { id: 'u1', name: 'Тест', avatar: '/a.png' };
const SHOUT_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const COMMENT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const PARENT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

type Overrides = Record<string, unknown>;

function shoutOf(overrides: Overrides = {}) {
  return {
    id: SHOUT_ID,
    userId: 'shout-author',
    content: 'Текст вопля',
    isDeleted: false,
    visibilityTag: '',
    hasMedia: false,
    ...overrides,
  };
}

function commentOf(overrides: Overrides = {}) {
  return {
    id: COMMENT_ID,
    shoutId: SHOUT_ID,
    user: { id: 'u2', name: 'Аня', avatar: '' },
    content: 'привет',
    timestamp: new Date().toISOString(),
    likes: 0,
    ...overrides,
  };
}

const IMAGE = { type: 'image', url: '/m.webp', width: 1, height: 1 };

function stubHydrate(comments: unknown[] = []) {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (String(url).includes('/api/v1/comments')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ comments, hasMore: false, nextCursor: null }),
      });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function pushComment(comment: Overrides = {}, shout: Overrides = {}) {
  const c = commentOf(comment);
  const s = shoutOf({ id: c.shoutId, ...shout });
  await act(async () => {
    sseHandlers.new_comment?.({ shoutId: s.id, commentId: c.id, userId: c.user.id, comment: c, shout: s });
  });
}

async function emit(event: string, data: Record<string, unknown>) {
  await act(async () => {
    sseHandlers[event]?.(data);
  });
}

function setAuth(next: { user: typeof user | null; loading?: boolean }) {
  mockUseAuth.mockReturnValue({
    user: next.user,
    loading: next.loading ?? false,
    openModal: vi.fn(),
    logout: vi.fn(),
  });
}

function setPrefs(prefs: { showNsfw?: boolean; showPolitics?: boolean } = {}) {
  mockUseContentPreferences.mockReturnValue({
    prefs: { showMedia: true, showNsfw: false, showPolitics: false, ...prefs },
    setShowMedia: vi.fn(),
    setShowNsfw: vi.fn(),
    setShowPolitics: vi.fn(),
  });
}

function setIgnored(ids: string[]) {
  mockUseIgnoredUsers.mockReturnValue({
    ignoredUserIds: ids,
    isIgnored: (id: string) => ids.includes(id),
    addIgnoredUser: vi.fn(),
    removeIgnoredUser: vi.fn(),
    refreshIgnoredUsers: vi.fn(),
  });
}

/** Opens the panel after mount, the way a click on the toggle would. */
function OpenedFeed() {
  const { setPanelOpen } = useCommentFeed();
  useEffect(() => {
    setPanelOpen(true);
  }, [setPanelOpen]);
  return <Feed />;
}

function Feed() {
  return (
    <>
      <CommentFeedToggle />
      <CommentFeedPanel />
    </>
  );
}

// A fresh element per call: re-rendering the same element object makes React bail out.
function feedTree(ui: React.ReactElement = <Feed />) {
  return <CommentFeedProvider>{ui}</CommentFeedProvider>;
}

function renderFeed(ui: React.ReactElement = <OpenedFeed />) {
  return render(feedTree(ui));
}

async function renderOpenFeed() {
  const view = renderFeed();
  await screen.findByLabelText('Лента комментов');
  return view;
}

const isBlurred = (el: HTMLElement) => el.closest('.blur-sm') !== null;

/** What the real navigateTo does after its pushState: announce the route change. */
function firePopState() {
  window.dispatchEvent(new PopStateEvent('popstate'));
}

beforeEach(() => {
  setAuth({ user });
  setIgnored([]);
  setPrefs();
  stubHydrate([]);
  mockNavigateTo.mockImplementation(firePopState);
  mockRoute = { page: 'feed' };
});

describe('commentFeedPreview helpers', () => {
  it('previewText keeps mention and spoiler tokens for rich render', () => {
    expect(previewText('привет @[alice:uuid] ||secret||')).toBe(
      'привет @[alice:uuid] ||secret||',
    );
  });

  it('previewText truncates by visible length without cutting mid-mention', () => {
    const long = `${'слово '.repeat(40)}@[alice:uuid] хвост`;
    const out = previewText(long);
    expect(out.endsWith('…') || out.includes('@[alice:uuid]')).toBe(true);
    expect(out.includes('@[alice:')).toBe(out.includes('@[alice:uuid]'));
  });

  it('hasAttachment detects media and gallery', () => {
    expect(hasAttachment({ type: 'image', url: '/x', width: 1, height: 1 })).toBe(true);
    expect(hasAttachment(null, [{ type: 'image', url: '/x', width: 1, height: 1 }])).toBe(true);
    expect(hasAttachment(undefined, [])).toBe(false);
  });
});

describe('formatCommentFeedTime', () => {
  it('returns «только что» for recent timestamps', () => {
    expect(formatCommentFeedTime(new Date().toISOString())).toBe('только что');
  });

  it('keeps «только что» up to 59 seconds and switches to minutes at 60', () => {
    const ago = (sec: number) => new Date(Date.now() - sec * 1000).toISOString();
    expect(formatCommentFeedTime(ago(50))).toBe('только что');
    expect(formatCommentFeedTime(ago(59))).toBe('только что');
    expect(formatCommentFeedTime(ago(60))).toBe('1 минуту назад');
  });
});

describe('CommentFeed — open / empty / guest', () => {
  it('shows the toggle for signed-in users and opens the empty panel', async () => {
    renderFeed();
    expect(screen.getByTitle('Скрыть ленту комментов')).toBeInTheDocument();
    expect(await screen.findByText('Пока нет комментов — ждём обновления…')).toBeInTheDocument();
    expect(document.documentElement.classList.contains('comment-feed-open')).toBe(true);
  });

  it('closes the panel on second toggle', async () => {
    await renderOpenFeed();
    fireEvent.click(screen.getByTitle('Скрыть ленту комментов'));
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
    expect(document.documentElement.classList.contains('comment-feed-open')).toBe(false);
  });

  it('renders body text at the main feed size on mobile and at 13px beside it on desktop', async () => {
    await renderOpenFeed();
    // Rows are authored for an 11.25px body.
    const css = document.querySelector('style')!.textContent!;
    const [desktop, mobile] = css.split('@media (max-width: 767px)');
    expect(desktop).toMatch(/--comment-feed-zoom:\s*1\.1555/);
    expect(mobile).toMatch(/--comment-feed-zoom:\s*1\.3333/);
    expect(screen.getByLabelText('Лента комментов').firstElementChild).toHaveStyle({
      zoom: `var(--comment-feed-zoom, ${13 / 11.25})`,
    });
  });

  it('closes the drawer on Escape and on a backdrop click, but not the desktop sidebar', async () => {
    await renderOpenFeed();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByLabelText('Лента комментов')).toBeInTheDocument();

    stubDrawerMatchMedia();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Показать ленту комментов'));
    fireEvent.click(document.getElementById('comment-feed-backdrop')!);
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
  });

  it('never shows the panel to a guest, even with a stored open preference', () => {
    localStorage.setItem(COMMENT_FEED_PANEL_OPEN_KEY, '1');
    setAuth({ user: null });
    const fetchMock = stubHydrate([]);
    renderFeed(<Feed />);
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
    expect(document.documentElement.classList.contains('comment-feed-open')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('CommentFeed — hydrate', () => {
  it('loads the newest 100 comments from /comments, excluding own comments and own shouts', async () => {
    const fetchMock = stubHydrate([
      {
        ...commentOf({ user: { id: 'u2', name: 'Боб', avatar: '' }, content: 'Ответ' }),
        shout: shoutOf(),
      },
    ]);

    await renderOpenFeed();

    expect(await screen.findByText('Боб')).toBeInTheDocument();
    expect(screen.getByText('Ответ')).toBeInTheDocument();
    expect(screen.getByText('Текст вопля')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/comments?limit=100&excludeMine=true&excludeMyShouts=true',
      { credentials: 'include' },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a comment that arrived over SSE while the listing was loading', async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise((resolve) => (resolveFetch = resolve))),
    );
    renderFeed();
    await screen.findByLabelText('Лента комментов');

    await pushComment({ id: 'live', content: 'из SSE' });
    await act(async () => {
      resolveFetch({
        ok: true,
        json: () =>
          Promise.resolve({
            comments: [{ ...commentOf({ id: 'listed', content: 'из списка' }), shout: shoutOf() }],
          }),
      });
    });

    expect(await screen.findByText('из списка')).toBeInTheDocument();
    expect(screen.getByText('из SSE')).toBeInTheDocument();
  });
});

describe('CommentFeed — live SSE', () => {
  it('highlights the toggle while closed and clears the highlight on open', async () => {
    renderFeed(<Feed />);
    const toggle = () => screen.getByTitle('Показать ленту комментов');
    expect(toggle()).not.toHaveClass('text-th-text');

    await pushComment();
    expect(toggle()).toHaveClass('text-th-text');
    expect(screen.queryByText('1')).not.toBeInTheDocument();

    fireEvent.click(toggle());
    await screen.findByText('Аня');
    fireEvent.click(screen.getByTitle('Скрыть ленту комментов'));
    expect(screen.getByTitle('Показать ленту комментов')).not.toHaveClass('text-th-text');
  });

  it('does not highlight for an ignored author commenting under their own shout', async () => {
    setIgnored(['u2']);
    renderFeed(<Feed />);
    await pushComment({ user: { id: 'u2', name: 'Аня', avatar: '' } }, { userId: 'u2' });
    expect(screen.getByTitle('Показать ленту комментов')).not.toHaveClass('text-th-text');
  });

  it("does not highlight for someone else's comment under an ignored author's shout", async () => {
    setIgnored(['shout-author']);
    renderFeed(<Feed />);
    await pushComment({ user: { id: 'u2', name: 'Аня', avatar: '' } });
    expect(screen.getByTitle('Показать ленту комментов')).not.toHaveClass('text-th-text');
  });

  it('applies edit_comment and delete_comment', async () => {
    await renderOpenFeed();
    await pushComment({ content: 'было' });
    expect(screen.getByText('было')).toBeInTheDocument();

    await emit('edit_comment', { commentId: COMMENT_ID, content: 'стало' });
    expect(screen.getByText('стало')).toBeInTheDocument();

    await emit('delete_comment', { commentId: COMMENT_ID });
    expect(screen.queryByText('стало')).not.toBeInTheDocument();
  });

  it("ignores the viewer's own comments and comments on the viewer's shouts", async () => {
    renderFeed(<Feed />);
    await pushComment({ id: 'mine', user: { id: user.id, name: 'Тест', avatar: '' } });
    await pushComment({ id: 'on-mine' }, { userId: user.id });
    await pushComment({ id: 'on-deleted' }, { isDeleted: true });

    // Neither the buffer nor the unseen highlight may pick them up.
    expect(screen.getByTitle('Показать ленту комментов')).not.toHaveClass('text-th-text');
    fireEvent.click(screen.getByTitle('Показать ленту комментов'));
    expect(await screen.findByText('Пока нет комментов — ждём обновления…')).toBeInTheDocument();
  });

  it('ignores a new_comment event that carries no shout summary', async () => {
    await renderOpenFeed();
    await emit('new_comment', { shoutId: SHOUT_ID, commentId: COMMENT_ID, comment: commentOf() });
    expect(screen.queryByTestId('comment-feed-row')).not.toBeInTheDocument();
  });

  it('removes every comment of a deleted shout', async () => {
    await renderOpenFeed();
    await pushComment({ id: 'c1', content: 'первый' });
    await pushComment({ id: 'c2', content: 'второй' });
    await pushComment({ id: 'c3', shoutId: 'other-shout', content: 'чужой вопль' });

    await emit('delete_shout', { shoutId: SHOUT_ID });

    expect(screen.queryByText('первый')).not.toBeInTheDocument();
    expect(screen.queryByText('второй')).not.toBeInTheDocument();
    expect(screen.getByText('чужой вопль')).toBeInTheDocument();
  });

  it('follows an edit of the quoted shout', async () => {
    await renderOpenFeed();
    await pushComment({}, { content: 'старый вопль' });

    await emit('edit_shout', { shoutId: SHOUT_ID, content: 'новый вопль' });

    expect(screen.getByText('новый вопль')).toBeInTheDocument();
    expect(screen.queryByText('старый вопль')).not.toBeInTheDocument();
  });

  it('follows an edit and a deletion of the comment a row replies to', async () => {
    await renderOpenFeed();
    await pushComment({
      replyToId: PARENT_ID,
      quote: { text: 'было', deleted: false, author: { id: 'u3', name: 'Боря' } },
    });
    expect(screen.getByText('было')).toBeInTheDocument();

    await emit('edit_comment', {
      commentId: PARENT_ID,
      content: 'стало',
      quote: { text: 'стало', deleted: false, author: { id: 'u3', name: 'Боря' } },
    });
    expect(screen.getByText('стало')).toBeInTheDocument();
    expect(screen.getByText('привет')).toBeInTheDocument();

    await emit('delete_comment', { commentId: PARENT_ID });
    expect(screen.getByText('Комментарий удалён')).toBeInTheDocument();
    expect(screen.getByText('привет')).toBeInTheDocument();
  });
});

describe('CommentFeed — soft-hide', () => {
  it('shows ignore overlay for ignored authors and reveals on click', async () => {
    setIgnored(['bad']);
    await renderOpenFeed();
    await pushComment({ user: { id: 'bad', name: 'Скрытый', avatar: '' }, content: 'секрет' });

    expect(screen.getByTestId('comment-feed-ignore-overlay')).toBeInTheDocument();
    expect(screen.queryByText('секрет')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('comment-feed-ignore-overlay'));
    expect(screen.getByText('секрет')).toBeInTheDocument();
  });

  it('shows ignored-quote copy when reply author is ignored', async () => {
    setIgnored(['u3']);
    await renderOpenFeed();
    await pushComment({
      replyToId: PARENT_ID,
      quote: { text: 'скрыто', deleted: false, author: { id: 'u3', name: 'Игнор' } },
    });

    expect(
      screen.getByText('Ответ на комментарий игнорируемого пользователя'),
    ).toBeInTheDocument();
    expect(screen.queryByText('скрыто')).not.toBeInTheDocument();
  });

  it("hides every comment under an ignored author's shout, whoever wrote it", async () => {
    setIgnored(['shout-author']);
    await renderOpenFeed();
    await pushComment({ content: 'чужой коммент' });

    expect(screen.queryByTestId('comment-feed-row')).not.toBeInTheDocument();
    expect(screen.queryByText('чужой коммент')).not.toBeInTheDocument();
  });

  it("renders nothing for an ignored author's comment under their own shout, and restores it on un-ignore", async () => {
    setIgnored(['u2']);
    const view = await renderOpenFeed();
    await pushComment({ content: 'сам себе' }, { userId: 'u2' });

    expect(screen.queryByTestId('comment-feed-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('comment-feed-ignore-overlay')).not.toBeInTheDocument();

    setIgnored([]);
    view.rerender(feedTree(<Feed />));
    expect(await screen.findByText('сам себе')).toBeInTheDocument();
    expect(screen.getByTestId('comment-feed-shout-quote')).toBeInTheDocument();
  });
});

describe('CommentFeed — click targets', () => {
  it('goes to the comment from its text and to the shout from its quote', async () => {
    await renderOpenFeed();
    await pushComment({ content: 'прыжок' });

    fireEvent.click(screen.getByText('прыжок'));
    expect(mockNavigateTo).toHaveBeenLastCalledWith(`/shout/${SHOUT_ID}?comment=${COMMENT_ID}`);

    fireEvent.click(screen.getByText('Текст вопля'));
    expect(mockNavigateTo).toHaveBeenLastCalledWith(`/shout/${SHOUT_ID}`);
  });

  it('goes to the parent comment from the reply line and to the profile from its mention', async () => {
    await renderOpenFeed();
    await pushComment({
      user: { id: 'u2', name: 'Аня', avatar: '/ava.png' },
      replyToId: PARENT_ID,
      quote: { text: 'цитата', deleted: false, author: { id: 'u3', name: 'Боря' } },
    });

    expect(screen.getByAltText('Аня')).toHaveAttribute('src', '/ava.png');

    fireEvent.click(screen.getByText('цитата'));
    expect(mockNavigateTo).toHaveBeenLastCalledWith(`/shout/${SHOUT_ID}?comment=${PARENT_ID}`);

    fireEvent.click(screen.getByRole('link', { name: '@Боря:' }));
    expect(mockNavigateTo).toHaveBeenLastCalledWith('/profile/u3');
    expect(mockNavigateTo).toHaveBeenCalledTimes(2);
  });

  it('goes to the profile from the nickname and the avatar', async () => {
    await renderOpenFeed();
    await pushComment({ user: { id: 'u2', name: 'Аня', avatar: '/ava.png' } });

    fireEvent.click(screen.getByText('Аня'));
    fireEvent.click(screen.getByAltText('Аня'));
    expect(mockNavigateTo.mock.calls).toEqual([['/profile/u2'], ['/profile/u2']]);
  });

  it('shows a link as plain text that leads to the comment, not to the URL', async () => {
    await renderOpenFeed();
    await pushComment({ content: 'смотри https://example.com/page' });

    const body = screen.getByTestId('comment-feed-body');
    expect(within(body).queryByRole('link')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('смотри https://example.com/page'));
    expect(mockNavigateTo).toHaveBeenLastCalledWith(`/shout/${SHOUT_ID}?comment=${COMMENT_ID}`);
  });

  it('SPA-navigates an @mention and keeps the sidebar open on desktop', async () => {
    await renderOpenFeed();
    await pushComment({ content: 'смотри @[alice:dddddddd-dddd-dddd-dddd-dddddddddddd]' });

    fireEvent.click(screen.getByRole('link', { name: '@alice' }));
    expect(mockNavigateTo).toHaveBeenCalledWith('/profile/dddddddd-dddd-dddd-dddd-dddddddddddd');
    expect(mockNavigateTo).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Лента комментов')).toBeInTheDocument();
  });

  it('closes the overlay before navigating on mobile', async () => {
    stubMatchMedia(true);
    await renderOpenFeed();
    await pushComment({ content: 'прыжок' });

    fireEvent.click(screen.getByText('прыжок'));
    expect(mockNavigateTo).toHaveBeenCalledWith(`/shout/${SHOUT_ID}?comment=${COMMENT_ID}`);
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
  });
});

describe('CommentFeed — media icon', () => {
  const icons = (testId: string) =>
    within(screen.getByTestId(testId)).queryAllByTestId('comment-feed-media-icon');

  it('puts the icon after the text of a shout quote and of a comment', async () => {
    await renderOpenFeed();
    await pushComment({ content: 'с картинкой', media: IMAGE }, { hasMedia: true });

    expect(icons('comment-feed-shout-quote')).toHaveLength(1);
    expect(icons('comment-feed-body')).toHaveLength(1);
    expect(screen.getByText('с картинкой')).toBeInTheDocument();
    expect(screen.queryByText('[медиа]')).not.toBeInTheDocument();
  });

  it('shows only the icon when a shout or a comment is media-only', async () => {
    await renderOpenFeed();
    await pushComment({ content: '', media: IMAGE }, { content: '', hasMedia: true });

    expect(screen.getByTestId('comment-feed-shout-quote').textContent).toBe('Медиа');
    expect(screen.getByTestId('comment-feed-body').textContent).toBe('Медиа');

    fireEvent.click(icons('comment-feed-body')[0]);
    expect(mockNavigateTo).toHaveBeenLastCalledWith(`/shout/${SHOUT_ID}?comment=${COMMENT_ID}`);
  });

  it('shows no icon without attachments', async () => {
    await renderOpenFeed();
    await pushComment();
    expect(screen.queryByTestId('comment-feed-media-icon')).not.toBeInTheDocument();
  });

  it('marks a quoted comment that has media, and drops the placeholder text of a media-only one', async () => {
    await renderOpenFeed();
    await pushComment({
      id: 'with-text',
      replyToId: PARENT_ID,
      quote: { text: 'цитата', hasMedia: true, deleted: false, author: { id: 'u3', name: 'Боря' } },
    });
    expect(icons('comment-feed-reply')).toHaveLength(1);
    expect(screen.getByText('цитата')).toBeInTheDocument();

    await emit('edit_comment', {
      commentId: PARENT_ID,
      content: '',
      quote: {
        text: 'Прикрепленное изображение',
        mediaOnly: true,
        hasMedia: true,
        deleted: false,
        author: { id: 'u3', name: 'Боря' },
      },
    });
    expect(icons('comment-feed-reply')).toHaveLength(1);
    expect(screen.queryByText('Прикрепленное изображение')).not.toBeInTheDocument();
  });
});

describe('CommentFeed — shout tags', () => {
  async function pushTagged(tag: string) {
    await pushComment(
      {
        content: 'текст комментария @[alice:dddddddd-dddd-dddd-dddd-dddddddddddd]',
        media: IMAGE,
        replyToId: PARENT_ID,
        quote: { text: 'цитата ответа', deleted: false, author: { id: 'u3', name: 'Боря' } },
      },
      { content: 'текст вопля', visibilityTag: tag },
    );
  }

  it('blurs the quotes, the text and the media icon, but not names and mentions', async () => {
    await renderOpenFeed();
    await pushTagged('nsfw');

    expect(isBlurred(screen.getByText('текст вопля'))).toBe(true);
    expect(isBlurred(screen.getByText('цитата ответа'))).toBe(true);
    expect(isBlurred(screen.getByText(/текст комментария/))).toBe(true);
    expect(isBlurred(screen.getByTestId('comment-feed-media-icon'))).toBe(true);

    expect(isBlurred(screen.getByText('Аня'))).toBe(false);
    expect(isBlurred(screen.getByRole('link', { name: '@alice' }))).toBe(false);
    expect(isBlurred(screen.getByRole('link', { name: '@Боря:' }))).toBe(false);
  });

  it('reveals on the first click and navigates on the second', async () => {
    await renderOpenFeed();
    await pushTagged('politics');

    fireEvent.click(screen.getByText(/текст комментария/));
    expect(mockNavigateTo).not.toHaveBeenCalled();
    expect(isBlurred(screen.getByText(/текст комментария/))).toBe(false);
    expect(isBlurred(screen.getByText('текст вопля'))).toBe(false);

    fireEvent.click(screen.getByText(/текст комментария/));
    expect(mockNavigateTo).toHaveBeenCalledWith(`/shout/${SHOUT_ID}?comment=${COMMENT_ID}`);
  });

  it('lets a mention navigate without revealing the row', async () => {
    await renderOpenFeed();
    await pushTagged('nsfw');

    fireEvent.click(screen.getByRole('link', { name: '@alice' }));
    expect(mockNavigateTo).toHaveBeenCalledWith('/profile/dddddddd-dddd-dddd-dddd-dddddddddddd');
    expect(isBlurred(screen.getByText('текст вопля'))).toBe(true);
  });

  it('does not close the mobile overlay on the revealing click', async () => {
    stubMatchMedia(true);
    await renderOpenFeed();
    await pushTagged('nsfw');

    fireEvent.click(screen.getByText('текст вопля'));
    expect(screen.getByLabelText('Лента комментов')).toBeInTheDocument();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it.each([
    ['nsfw', { showNsfw: true }],
    ['politics', { showPolitics: true }],
  ])('does not blur a %s shout when the profile setting shows it', async (tag, prefs) => {
    setPrefs(prefs);
    await renderOpenFeed();
    await pushTagged(tag);

    expect(isBlurred(screen.getByText('текст вопля'))).toBe(false);
    fireEvent.click(screen.getByText('текст вопля'));
    expect(mockNavigateTo).toHaveBeenCalledWith(`/shout/${SHOUT_ID}`);
  });

  it('each setting only lifts its own tag, and a spoiler tag is blurred regardless', async () => {
    setPrefs({ showNsfw: true, showPolitics: true });
    await renderOpenFeed();
    await pushTagged('spoiler');
    expect(isBlurred(screen.getByText('текст вопля'))).toBe(true);

    cleanup();
    setPrefs({ showPolitics: true });
    await renderOpenFeed();
    await pushTagged('nsfw');
    expect(isBlurred(screen.getByText('текст вопля'))).toBe(true);
  });

  it('keeps an inline spoiler hidden whatever the settings, toggled by its own click', async () => {
    setPrefs({ showNsfw: true, showPolitics: true });
    await renderOpenFeed();
    await pushComment({ content: 'до ||тайна|| после' });

    const spoiler = screen.getByTitle('Нажмите, чтобы раскрыть спойлер');
    expect(spoiler).toHaveTextContent('тайна');
    fireEvent.click(spoiler);
    expect(screen.getByTitle('Нажмите, чтобы скрыть')).toBeInTheDocument();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });
});

describe('CommentFeed — panel open persistence', () => {
  it('persists the open state in localStorage and restores it on refresh', async () => {
    const { unmount } = await renderOpenFeed();
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBe('1');

    unmount();
    renderFeed(<Feed />);
    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
  });

  it('forgets the open state once the user closes the panel', async () => {
    await renderOpenFeed();
    fireEvent.click(screen.getByTitle('Скрыть ленту комментов'));
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBeNull();
  });

  it('hides the panel on sign-out and brings it back on the next sign-in', async () => {
    localStorage.setItem(COMMENT_FEED_PANEL_OPEN_KEY, '1');
    const { rerender } = render(feedTree());
    await screen.findByLabelText('Лента комментов');
    await pushComment({ content: 'для первого' });

    setAuth({ user: null });
    rerender(feedTree());
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBe('1');

    setAuth({ user: { id: 'u9', name: 'Другой', avatar: '' } });
    rerender(feedTree());
    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
    // The buffer was filtered for the previous viewer and must not carry over.
    expect(screen.queryByText('для первого')).not.toBeInTheDocument();
  });

  it('waits for auth to resolve before showing a restored panel, without losing the preference', async () => {
    localStorage.setItem(COMMENT_FEED_PANEL_OPEN_KEY, '1');
    setAuth({ user: null, loading: true });

    const { rerender } = render(feedTree());
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBe('1');

    setAuth({ user });
    rerender(feedTree());
    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBe('1');
  });

  it('the event page hides an open panel and leaving it brings the panel back; the saved choice stays', async () => {
    localStorage.setItem(COMMENT_FEED_PANEL_OPEN_KEY, '1');
    mockRoute = { page: 'event' };
    const { rerender } = render(feedTree());
    await waitFor(() => expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument());
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBe('1');

    mockRoute = { page: 'feed' };
    rerender(feedTree());
    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
  });

  it('the header button still opens the panel on the event page', async () => {
    mockRoute = { page: 'event' };
    renderFeed(<Feed />);
    fireEvent.click(screen.getByTitle('Показать ленту комментов'));
    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
  });

  it('starts closed on mobile and leaves the desktop preference alone', async () => {
    localStorage.setItem(COMMENT_FEED_PANEL_OPEN_KEY, '1');
    stubMatchMedia(true);
    renderFeed(<Feed />);
    await waitFor(() => {
      expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle('Показать ленту комментов'));
    fireEvent.click(screen.getByTitle('Скрыть ленту комментов'));
    expect(localStorage.getItem(COMMENT_FEED_PANEL_OPEN_KEY)).toBe('1');
  });
});

describe('CommentFeed — follow newest / jump button', () => {
  const now = Date.now();
  const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString();

  /** jsdom has no layout: place each row's bottom edge relative to the list's top (0). */
  function layoutRows(bottoms: Record<string, number>) {
    for (const row of screen.getAllByTestId('comment-feed-row')) {
      const bottom = bottoms[row.dataset.commentId as string];
      row.getBoundingClientRect = () => ({ bottom }) as DOMRect;
    }
  }

  function scrollTo(scrollTop: number) {
    const list = screen.getByTestId('comment-feed-list');
    list.scrollTop = scrollTop;
    fireEvent.scroll(list);
  }

  async function setup() {
    await renderOpenFeed();
    await pushComment({ id: 'newest', timestamp: at(0) });
    await pushComment({ id: 'recent', timestamp: at(3) });
    await pushComment({ id: 'old', timestamp: at(60) });
  }

  const jumpButton = () => screen.queryByRole('button', { name: 'К новым' });

  it('shows the button after scrolling away and hides it again at the top', async () => {
    await setup();
    expect(jumpButton()).not.toBeInTheDocument();

    layoutRows({ newest: -200, recent: -100, old: 50 });
    scrollTo(300);
    expect(jumpButton()).toBeInTheDocument();

    scrollTo(0);
    expect(jumpButton()).not.toBeInTheDocument();
  });

  it('jumps to the newest comment and resumes following on click', async () => {
    await setup();
    layoutRows({ newest: -200, recent: -100, old: 50 });
    scrollTo(300);

    fireEvent.click(jumpButton() as HTMLElement);
    expect(jumpButton()).not.toBeInTheDocument();
    expect(screen.getByTestId('comment-feed-list').scrollTop).toBe(0);
  });

  it('treats a row within 5 seconds of the newest as the top when scrolling back up', async () => {
    await setup();
    layoutRows({ newest: -200, recent: -100, old: 50 });
    scrollTo(300);

    // Still on a row a minute older than the newest one.
    scrollTo(200);
    expect(jumpButton()).toBeInTheDocument();

    layoutRows({ newest: -10, recent: 80, old: 180 });
    scrollTo(100);
    expect(jumpButton()).not.toBeInTheDocument();
    expect(screen.getByTestId('comment-feed-list').scrollTop).toBe(0);
  });

  it('lets the user scroll away through comments posted within the same 5 seconds', async () => {
    await setup();
    layoutRows({ newest: -10, recent: 80, old: 180 });
    scrollTo(100);
    expect(jumpButton()).toBeInTheDocument();
  });

  it('keeps the view in place for a new comment while scrolled away', async () => {
    await setup();
    layoutRows({ newest: -200, recent: -100, old: 50 });
    scrollTo(300);

    await pushComment({ id: 'incoming', timestamp: at(-1) });
    expect(screen.getByTestId('comment-feed-list').scrollTop).toBe(300);
    expect(jumpButton()).toBeInTheDocument();
  });
});

describe('CommentFeed — mobile overlay and navigation', () => {
  it('closes the overlay when the page navigates elsewhere (header, notification, back)', async () => {
    stubMatchMedia(true);
    await renderOpenFeed();

    act(() => firePopState());
    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
  });

  it('keeps the desktop sidebar open across navigation', async () => {
    await renderOpenFeed();

    act(() => firePopState());
    expect(screen.getByLabelText('Лента комментов')).toBeInTheDocument();
  });
});

describe('CommentFeed — back to the comment feed from a shout', () => {
  const SHOUT_PATH = `/shout/${SHOUT_ID}`;

  /** Stands in for ShoutPage: offers the way back for the shout at `path`. */
  function ReturnButton({ path }: { path: string }) {
    const back = useCommentFeedReturn(path);
    return back ? <button onClick={back}>Назад к ленте комментариев</button> : null;
  }

  const returnButton = () => screen.queryByRole('button', { name: 'Назад к ленте комментариев' });

  let rowOffset = 0;
  beforeEach(() => {
    rowOffset = 0;
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.commentId === COMMENT_ID ? rowOffset : 0;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  async function leaveFeedFromRow() {
    renderFeed(
      <>
        <OpenedFeed />
        <ReturnButton path={SHOUT_PATH} />
      </>,
    );
    await screen.findByLabelText('Лента комментов');
    await pushComment({ content: 'прыжок' });
    rowOffset = 100;
    screen.getByTestId('comment-feed-list').scrollTop = 130;
    fireEvent.click(screen.getByText('прыжок'));
  }

  it('offers the way back only on the shout reached from the mobile overlay', async () => {
    stubMatchMedia(true);
    await leaveFeedFromRow();

    expect(screen.queryByLabelText('Лента комментов')).not.toBeInTheDocument();
    expect(returnButton()).toBeInTheDocument();
  });

  it('does not offer it on desktop, where the sidebar never closes', async () => {
    await leaveFeedFromRow();
    expect(returnButton()).not.toBeInTheDocument();
  });

  it('does not offer it on another shout', async () => {
    stubMatchMedia(true);
    renderFeed(
      <>
        <OpenedFeed />
        <ReturnButton path="/shout/other" />
      </>,
    );
    await screen.findByLabelText('Лента комментов');
    await pushComment({ content: 'прыжок' });
    fireEvent.click(screen.getByText('прыжок'));

    expect(returnButton()).not.toBeInTheDocument();
  });

  it('reopens the overlay on the tapped row, even after newer rows pushed it down', async () => {
    stubMatchMedia(true);
    await leaveFeedFromRow();

    rowOffset = 160; // newer comments arrived above the tapped row meanwhile
    fireEvent.click(returnButton()!);

    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
    expect(screen.getByTestId('comment-feed-list').scrollTop).toBe(190);
    expect(screen.getByRole('button', { name: 'К новым' })).toBeInTheDocument();
    expect(returnButton()).not.toBeInTheDocument();
  });

  it('offers no jump to the newest after coming back to the top row', async () => {
    stubMatchMedia(true);
    renderFeed(
      <>
        <OpenedFeed />
        <ReturnButton path={SHOUT_PATH} />
      </>,
    );
    await screen.findByLabelText('Лента комментов');
    await pushComment({ content: 'прыжок' });
    fireEvent.click(screen.getByText('прыжок'));

    fireEvent.click(returnButton()!);

    expect(await screen.findByLabelText('Лента комментов')).toBeInTheDocument();
    expect(screen.getByTestId('comment-feed-list').scrollTop).toBe(0);
    expect(screen.queryByRole('button', { name: 'К новым' })).not.toBeInTheDocument();
  });

  it('forgets the spot once the feed is opened the usual way', async () => {
    stubMatchMedia(true);
    await leaveFeedFromRow();

    fireEvent.click(screen.getByTitle('Показать ленту комментов'));
    expect(returnButton()).not.toBeInTheDocument();
  });
});
