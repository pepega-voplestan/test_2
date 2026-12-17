import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import WheelFrontend from '../../events/mechanics/points/wheel/WheelFrontend';
import { computeSlices, sliceAtPointer } from '../../events/mechanics/points/wheel/slices';
import type { UseEvent } from '../../events/useEvent';
import type { EventPageState } from '../../types';

const outcomes = [
  { label: '+10', points: 10, weight: 3, jackpot: false },
  { label: '+20', points: 20, weight: 1, jackpot: false },
];

const STEAM = 'https://steamcommunity.com/profiles/76561198000000001';
const GAME_ME = { points: 0, place: null, next_milestone: null, plays_left: 1, next_play_at: null };

function makeEvent(over: { joined?: boolean; phase?: 'active' | 'claiming' } = {}): UseEvent {
  const joined = over.joined ?? true;
  const state = {
    server_now: new Date().toISOString(),
    event: {
      slug: 'winter-sale-2026', frontend: 'winter-wheel', mechanic: 'points', title: 'Колесо', description: '', phase: over.phase ?? 'active',
      dates: { starts_at: null, ends_at: null, claim_ends_at: null },
      view: { outcomes, allowance: { per_period: 1, period: 'calendar_day' }, milestones: [], top_rewards: [], top_list_size: 10, currency: 'EUR' },
    },
    eligibility: { eligible: true, reasons: [] },
    me: joined ? { steam_url: STEAM } : null,
    game: { me: joined ? GAME_ME : null, top: [] },
    awards: [],
  } as unknown as EventPageState;
  return {
    state, loading: false, notFound: false, loadError: null, clockOffset: 0,
    act: vi.fn().mockResolvedValue({ result: { outcome_index: 1, label: '+20', points: 20, jackpot: false }, replayed: false, game: { me: null, top: [] }, server_now: '' }),
    settle: vi.fn().mockResolvedValue(undefined),
    join: vi.fn().mockResolvedValue(undefined),
    changeSteamProfile: vi.fn().mockResolvedValue(undefined),
    refetch: vi.fn().mockResolvedValue(undefined),
  } as unknown as UseEvent;
}

beforeEach(() => {
  // One frame jumps far ahead, so the settle animation finishes on its first frame.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now() + 60_000), 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('WheelFrontend', () => {
  it('spins and lands on the outcome the server returned, then shows it', async () => {
    const event = makeEvent();
    const { container } = render(<WheelFrontend event={event} />);
    fireEvent.click(screen.getByRole('button', { name: 'Крутить колесо' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('+20 очков'));
    const rotor = container.querySelector('svg path')!.parentElement!.parentElement!;
    const rotation = Number(rotor.getAttribute('transform')!.match(/rotate\(([-\d.]+)/)![1]);
    expect(rotation).toBeGreaterThanOrEqual(720);
    // The slices are drawn in a shuffled order: read it back from the labels.
    const drawn = [...rotor.querySelectorAll(':scope > g > text')].map((t) => outcomes.find((o) => o.label === t.textContent)!);
    expect(drawn[sliceAtPointer(computeSlices(drawn.map(() => 1)), rotation)].label).toBe('+20');
    expect(event.settle).toHaveBeenCalled();
  });

  it('before joining: no spin button, the Steam link form joins', async () => {
    const event = makeEvent({ joined: false });
    render(<WheelFrontend event={event} />);
    expect(screen.queryByRole('button', { name: 'Крутить колесо' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Ссылка на ваш профиль Steam, куда дарить подарок'), { target: { value: STEAM } });
    fireEvent.click(screen.getByRole('button', { name: 'Участвовать' }));
    await waitFor(() => expect(event.join).toHaveBeenCalledWith(STEAM));
  });

  it('a refused link shows the server message inline', async () => {
    const event = makeEvent({ joined: false });
    const { EventRequestError } = await import('../../events/useEvent');
    (event.join as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new EventRequestError(409, 'Этот профиль Steam уже участвует'));
    render(<WheelFrontend event={event} />);
    fireEvent.change(screen.getByLabelText('Ссылка на ваш профиль Steam, куда дарить подарок'), { target: { value: STEAM } });
    fireEvent.click(screen.getByRole('button', { name: 'Участвовать' }));
    await waitFor(() => expect(screen.getByText('Этот профиль Steam уже участвует')).toBeTruthy());
  });

  it('a participant can change the link while active, not while claiming', async () => {
    const event = makeEvent();
    render(<WheelFrontend event={event} />);
    fireEvent.click(screen.getByRole('button', { name: 'Изменить' }));
    // The saved link, unchanged (give or take spaces), cannot be sent again.
    const save = screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Новая ссылка на ваш профиль Steam'), { target: { value: ` ${event.state!.me!.steam_url} ` } });
    expect(save.disabled).toBe(true);
    const next = 'https://steamcommunity.com/profiles/76561198000000002';
    fireEvent.change(screen.getByLabelText('Новая ссылка на ваш профиль Steam'), { target: { value: next } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(event.changeSteamProfile).toHaveBeenCalledWith(next));
    cleanup();

    render(<WheelFrontend event={makeEvent({ phase: 'claiming' })} />);
    expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull();
    expect(screen.getByText(/Сменить его теперь может только администрация/)).toBeTruthy();
  });

  it('out of spins: fetches the page again once the next day starts, with no reload', () => {
    vi.useFakeTimers();
    try {
      const event = makeEvent();
      event.state!.game.me = { ...GAME_ME, plays_left: 0, next_play_at: new Date(Date.now() + 60_000).toISOString() };
      render(<WheelFrontend event={event} />);
      act(() => vi.advanceTimersByTime(59_000));
      expect(event.refetch).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(3_000));
      expect(event.refetch).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('top list size 0 hides the top list instead of saying nobody has spun (FR-027)', () => {
    const event = makeEvent();
    render(<WheelFrontend event={event} />);
    expect(screen.getByText('Пока никто не крутил колесо')).toBeTruthy();
    cleanup();

    const hidden = makeEvent();
    hidden.state!.event.view.top_list_size = 0;
    render(<WheelFrontend event={hidden} />);
    expect(screen.queryByText('Лучшие участники')).toBeNull();
    expect(screen.queryByText('Пока никто не крутил колесо')).toBeNull();
  });

  it('the «Вы не можете участвовать» notice shows only while active, not to a winner choosing a game', () => {
    const ineligible = (phase: 'active' | 'claiming') => {
      const event = makeEvent({ phase });
      event.state!.eligibility = { eligible: false, reasons: ['Недостаточно воплей для участия'] };
      return event;
    };
    render(<WheelFrontend event={ineligible('active')} />);
    expect(screen.getByText('Вы не можете участвовать')).toBeTruthy();
    cleanup();

    render(<WheelFrontend event={ineligible('claiming')} />);
    expect(screen.queryByText('Вы не можете участвовать')).toBeNull();
  });

  it('the seeded wheel: equal slices, every label inside at one regular size, jackpots starred in red, no chances shown', () => {
    const seeded = [
      ...[[3, 291], [5, 250], [10, 180], [15, 120], [20, 80], [30, 50], [60, 20]].map(([points, weight]) => ({ label: `+${points}`, points, weight, jackpot: false })),
      { label: 'Джекпот', points: 300, weight: 7, jackpot: true },
      { label: 'Суперджекпот', points: 600, weight: 2, jackpot: true },
    ];
    const event = makeEvent();
    event.state!.event.view.outcomes = seeded;
    const { container } = render(<WheelFrontend event={event} />);
    const labels = [...container.querySelectorAll('svg g > g > path + text')];
    expect(labels.map((t) => t.textContent).sort()).toEqual(['+10', '+15', '+20', '+3', '+30', '+5', '+60', '★ +300', '★ +600']);
    expect(new Set(labels.map((t) => t.getAttribute('font-size'))).size).toBe(1);
    expect(new Set(labels.map((t) => t.getAttribute('font-weight')))).toEqual(new Set(['400']));
    const jackpotFills = labels.filter((t) => t.textContent!.startsWith('★')).map((t) => t.previousElementSibling!.getAttribute('fill'));
    expect(jackpotFills).toEqual(['url(#wheel-jackpot)', 'url(#wheel-jackpot)']);
    const fillOf = (label: string) => labels.find((t) => t.textContent === label)!.previousElementSibling!.getAttribute('fill');
    expect([fillOf('+3'), fillOf('+5')]).toEqual(['#c99a1e', '#d0702a']);
    // Every regular prize its own colour, whatever the shuffle.
    const regular = labels.filter((t) => !t.textContent!.startsWith('★')).map((t) => t.previousElementSibling!.getAttribute('fill'));
    expect(new Set(regular).size).toBe(7);
    // Every slice spans the same angle, whatever its weight.
    const turns = [...container.querySelectorAll('svg g > g > text')].map((t) => Number(t.getAttribute('transform')!.match(/rotate\(([-\d.]+)/)![1]));
    const steps = turns.slice(1).map((t, i) => t - turns[i]);
    for (const step of steps) expect(step).toBeCloseTo(40);
    expect(container.textContent).not.toMatch(/%/);
  });

  it('the hub shows the spins left today; the wait is a line under the button', () => {
    const event = makeEvent();
    event.state!.game.me = { ...GAME_ME, plays_left: 3 };
    render(<WheelFrontend event={event} />);
    expect(screen.getByTestId('wheel-center').textContent).toBe('3попытки');
    expect(screen.queryByText(/Следующая попытка/)).toBeNull();
    cleanup();

    const used = makeEvent();
    used.state!.game.me = { ...GAME_ME, plays_left: 0, next_play_at: new Date(Date.now() + 2 * 3600_000).toISOString() };
    render(<WheelFrontend event={used} />);
    expect(screen.getByTestId('wheel-center').textContent).toBe('0попыток');
    expect(screen.getByText('Следующая попытка через 2 ч')).toBeTruthy();
  });
});
