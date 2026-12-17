import points from "./points/index.js";

/**
 * name → mechanic module (contracts/mechanic-interface.md). The names are the values of the
 * `event_mechanic` enum. A change that makes the same rules behave differently is a new
 * name here, never a silent change to an existing mechanic (FR-005).
 */
export const mechanics = {
  // Getters: a mechanic's modules import the shell, which imports this registry, so the
  // modules must not be read while this file loads (import cycle).
  get points() { return points; },
};

export function getMechanic(name) {
  const mechanic = Object.hasOwn(mechanics, name) ? mechanics[name] : undefined;
  if (!mechanic) throw new Error(`Unknown mechanic ${name}`);
  return mechanic;
}
