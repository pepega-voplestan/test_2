import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import EventShortcut, { SHOW_UNTIL } from '../../components/EventShortcut';

const mockUseAuth = vi.fn();
const mockNavigateTo = vi.fn();

vi.mock('../../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
vi.mock('../../hooks/useRoute', () => ({ navigateTo: (p: string) => mockNavigateTo(p) }));

describe('EventShortcut', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({ user: { id: 'u1' } });
    mockNavigateTo.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('links to the winter event and navigates inside the app', () => {
    vi.useFakeTimers({ now: SHOW_UNTIL - 1 });
    render(<EventShortcut />);
    const link = screen.getByTitle('Зимняя распродажа');
    expect(link.getAttribute('href')).toBe('/winter-sale-2026');
    fireEvent.click(link);
    expect(mockNavigateTo).toHaveBeenCalledWith('/winter-sale-2026');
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
