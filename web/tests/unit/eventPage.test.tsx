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
    view: { outcomes: [], allowance: { per_period: 1, period: 'calendar_day' }, milestones: [], top_prizes: [] },
  },
  eligibility: { eligible: true, reasons: [] },
  me: null, top: [], awards: [], gifting_profile_url: null,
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
    expect(spy.mock.calls.some((c) => String(c[0]).includes('no-such-frontend'))).toBe(true);
    spy.mockRestore();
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
