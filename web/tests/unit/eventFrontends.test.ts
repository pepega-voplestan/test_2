import { describe, it, expect } from 'vitest';
import { frontends } from '../../events/frontends';
// The server validates events.frontend against its own list; the web draws from this one.
// Read as text (Vite `?raw`) so the web never imports API code.
import serverFile from '../../../api/src/events/frontends.js?raw';

describe('event front ends', () => {
  it('the web registry has exactly the names the server accepts', () => {
    const list = serverFile.match(/FRONTENDS\s*=\s*\[([^\]]*)\]/);
    expect(list).not.toBeNull();
    const names = [...list![1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
    expect(Object.keys(frontends).sort()).toEqual(names.sort());
  });
});
