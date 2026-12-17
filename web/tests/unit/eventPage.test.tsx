import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

const auth = vi.hoisted(() => ({ user: { id: 'u1' } as unknown, loading: false, openModal: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));

import EventPage from '../../events/EventPage';

function serve(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body }));
}

const state = (frontend: string | null) => ({
  server_now: new Date().toISOString(),
  event: {
    slug: 'winter-sale-2026', title: 'Зима', description: '', mechanic: 'points', frontend, phase: 'active',
    dates: { starts_at: null, ends_at: null, claim_ends_at: null },
    view: { outcomes: [], allowance: { per_period: 1, period: 'calendar_day' }, milestones: [], top_rewards: [], top_list_size: 10, currency: 'EUR' },
  },
  eligibility: { eligible: true, reasons: [] },
  me: null, awards: [], game: { me: null, top: [] },
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  auth.user = { id: 'u1' };
});

describe('EventPage', () => {
  it('an unknown frontend shows «Оформление события не найдено» and logs an error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    serve(state('no-such-frontend'));
    render(<EventPage slug="winter-sale-2026" />);
    await waitFor(() => expect(screen.getByText('Оформление события не найдено')).toBeTruthy());
    // Logged from an effect, which can run after the text is on screen.
    await waitFor(() => expect(spy.mock.calls.some((c) => String(c[0]).includes('no-such-frontend'))).toBe(true));
    spy.mockRestore();
  });

  it('a frontend of another mechanic is refused the same way', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const body = state('winter-wheel');
    serve({ ...body, event: { ...body.event, mechanic: 'quiz' } });
    render(<EventPage slug="winter-sale-2026" />);
    await waitFor(() => expect(screen.getByText('Оформление события не найдено')).toBeTruthy());
    spy.mockRestore();
  });

  it('a read-only event after «Выбрать игру до» says «Выдача призов» and «Выбор игры закрыт»', async () => {
    const body = state(null);
    serve({
      ...body,
      event: { ...body.event, phase: 'delivering' },
      me: { steam_url: 'https://steamcommunity.com/profiles/76561198000000001' },
      awards: [{ id: 'a1', status: 'pending_choice', reward: { title: 'Игра до 5 €', cap_minor: 500, min_points: 300 }, currency: 'EUR', choice: null, reason: null, delivered_at: null, can_choose: false }],
      game: { me: { points: 300, place: 1, next_milestone: null, plays_left: 0, next_play_at: null }, top: [] },
    });
    render(<EventPage slug="winter-sale-2026" />);
    await waitFor(() => expect(screen.getByText('Выдача призов')).toBeTruthy());
    expect(screen.getByText('Выбор игры закрыт')).toBeTruthy();
    expect(screen.queryByText(/Следующая попытка/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Выбрать' })).toBeNull();
  });

  it('no frontend gets the generic page with the join form', async () => {
    serve(state(null));
    render(<EventPage slug="winter-sale-2026" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Участвовать' })).toBeTruthy());
  });

  it('a 404 renders «Не найдено»', async () => {
    serve({ error: 'Событие не найдено' }, 404);
    render(<EventPage slug="nothing-here" />);
    await waitFor(() => expect(screen.getByText('Не найдено')).toBeTruthy());
  });

  it('a guest gets the login prompt without any request', () => {
    auth.user = null;
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<EventPage slug="whatever-path" />);
    expect(screen.getByText('Войдите, чтобы участвовать')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
