import { describe, it, expect } from 'vitest';
import { frontends } from '../../events/frontends';
// The server validates events.frontend against its own map; the web draws from this one.
// Read as text (Vite `?raw`) so the web never imports API code.
import serverFile from '../../../api/src/events/frontends.js?raw';

describe('event front ends', () => {
  it('the web registry has exactly the names and mechanics the server accepts', () => {
    const map = serverFile.match(/FRONTENDS\s*=\s*\{([^}]*)\}/);
    expect(map).not.toBeNull();
    const server = Object.fromEntries([...map![1].matchAll(/["']([^"']+)["']\s*:\s*["']([^"']+)["']/g)].map((m) => [m[1], m[2]]));
    const web = Object.fromEntries(Object.entries(frontends).map(([name, f]) => [name, f.mechanic]));
    expect(web).toEqual(server);
    expect(Object.keys(web).length).toBeGreaterThan(0);
  });
});
