import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import ShoutCard from '../../components/ShoutCard';
import type { Shout } from '../../types';

const prefs = vi.hoisted(() => ({ showNsfw: false, showPolitics: false }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: null, openModal: vi.fn() }) }));
vi.mock('../../context/ContentPreferencesContext', () => ({
  useContentPreferences: () => ({ prefs }),
}));
vi.mock('../../context/IgnoredUsersContext', () => ({
  useIgnoredUsers: () => ({ ignoredIds: new Set<string>(), isIgnored: () => false }),
}));

afterEach(() => {
  cleanup();
  prefs.showNsfw = false;
  prefs.showPolitics = false;
});

function makeShout(visibilityTag: string): Shout {
  return {
    id: 's1',
    content: 'текст поста',
    createdAt: new Date().toISOString(),
    author: { id: 'u1', name: 'Автор', username: 'author' },
    likeCount: 0,
    likedByMe: false,
    commentCount: 0,
    comments: [],
    visibilityTag,
    media: { type: 'image', url: '/media/i/960.webp', width: 960, height: 640 },
  } as unknown as Shout;
}

const HIDE_AGAIN = 'Нажмите, чтобы скрыть';
const hideAgain = () => screen.queryByTitle(HIDE_AGAIN);
// The hidden state's overlay button, told apart from the badge, which shares its label once clickable.
const revealOverlay = (label: string) =>
  screen.queryAllByRole('button', { name: new RegExp(label) }).find((b) => b.title !== HIDE_AGAIN) ?? null;

describe('ShoutCard — tag badge hides revealed content again', () => {
  it.each([
    ['politics', 'ПОЛИТИКА'],
    ['spoiler', 'СПОЙЛЕР'],
    ['nsfw', 'NSFW'],
  ])('re-hides revealed %s content', (tag, overlayLabel) => {
    render(<ShoutCard shout={makeShout(tag)} />);
    expect(hideAgain()).toBeNull();

    fireEvent.click(revealOverlay(overlayLabel)!);
    expect(revealOverlay(overlayLabel)).toBeNull();

    fireEvent.click(hideAgain()!);
    expect(revealOverlay(overlayLabel)).toBeTruthy();
    expect(hideAgain()).toBeNull();
  });

  it('leaves the badge inert when the profile settings already show the content', () => {
    prefs.showNsfw = true;
    render(<ShoutCard shout={makeShout('nsfw')} />);
    expect(screen.getByText('NSFW')).toBeTruthy();
    expect(hideAgain()).toBeNull();
  });
});
