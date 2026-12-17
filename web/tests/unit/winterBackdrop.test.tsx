import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import WinterBackdrop from '../../events/mechanics/points/wheel/WinterBackdrop';

function stubScreen(portrait: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-aspect-ratio') ? portrait : false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

const sources = () => [...document.querySelectorAll('.winter-backdrop source')].map((s) => s.getAttribute('src'));

describe('WinterBackdrop', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('a landscape screen gets the 16:9 clip with its poster, the 2560 file only on wide screens', () => {
    stubScreen(false);
    render(<WinterBackdrop />);
    const video = document.querySelector('video.winter-backdrop')!;
    expect(video.classList.contains('winter-backdrop-tall')).toBe(false);
    expect(video.getAttribute('poster')).toBe('/winter-bg-wide-poster.jpg');
    expect(sources()).toEqual(['/winter-bg-wide-2560.webm', '/winter-bg-wide-2560.mp4', '/winter-bg-wide-1920.mp4']);
    expect(document.querySelector('source[src="/winter-bg-wide-2560.webm"]')!.getAttribute('media')).toBe('(min-width: 1921px)');
  });

  it('a portrait screen keeps the 4:3 clip, marked for the CSS', () => {
    stubScreen(true);
    render(<WinterBackdrop />);
    expect(document.querySelector('video.winter-backdrop')!.classList.contains('winter-backdrop-tall')).toBe(true);
    expect(sources()).toEqual(['/winter-bg.webm', '/winter-bg.mp4']);
  });
});
