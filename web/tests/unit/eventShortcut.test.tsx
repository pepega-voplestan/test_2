import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, createEvent } from '@testing-library/react';
import EventShortcut, { SHOW_UNTIL } from '../../components/EventShortcut';

const mockUseAuth = vi.fn();

vi.mock('../../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }));

describe('EventShortcut', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({ user: { id: 'u1' } });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is a plain link to the winter event, left to the global link handler', () => {
    vi.useFakeTimers({ now: SHOW_UNTIL - 1 });
    render(<EventShortcut />);
    const link = screen.getByTitle('Зимняя распродажа');
    expect(link.getAttribute('href')).toBe('/winter-sale-2026');
    // Handling the click here too would push a second history entry and break Ctrl/Cmd-click.
    const click = createEvent.click(link);
    fireEvent(link, click);
    expect(click.defaultPrevented).toBe(false);
  });

  it('is gone after its date', () => {
    vi.useFakeTimers({ now: SHOW_UNTIL });
    const { container } = render(<EventShortcut />);
    expect(container.innerHTML).toBe('');
  });

  it('a guest gets nothing', () => {
    mockUseAuth.mockReturnValue({ user: null });
    const { container } = render(<EventShortcut />);
    expect(container.innerHTML).toBe('');
  });
});
