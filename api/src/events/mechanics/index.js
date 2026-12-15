import points from "./points.js";

/**
 * name → mechanic module. A change that makes the same config behave differently is a
 * new name here, never a silent change to an existing mechanic (FR-005).
 */
export const mechanics = {
  points,
};

/** `{ value, label }` for the admin «Механика» select. */
export const mechanicOptions = () =>
  Object.entries(mechanics).map(([value, mechanic]) => ({ value, label: mechanic.title ?? value }));

export function getMechanic(name) {
  const mechanic = mechanics[name];
  if (!mechanic) throw new Error(`Unknown mechanic ${name}`);
  return mechanic;
}
