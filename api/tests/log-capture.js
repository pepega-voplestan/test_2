import { vi } from "vitest";

/**
 * Logging is off under NODE_ENV=test and is configured when logger.js loads: set another
 * NODE_ENV and call vi.resetModules() before importing what is tested.
 */
export function captureLogs() {
  const raw = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    raw.push(String(chunk));
    return true;
  });
  return {
    text: () => raw.join(""),
    lines: () => raw.join("").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)),
    clear: () => { raw.length = 0; },
    restore: () => spy.mockRestore(),
  };
}
