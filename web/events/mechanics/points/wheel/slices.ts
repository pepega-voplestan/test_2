/**
 * Wheel geometry. Angles are degrees clockwise from the pointer at the top. The winter wheel
 * draws equal slices (computeSlices of equal weights); proportional slices remain possible.
 */
export interface Slice {
  start: number;
  end: number;
  mid: number;
}

export function computeSlices(weights: number[]): Slice[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let start = 0;
  return weights.map((w) => {
    const size = (w / total) * 360;
    const slice = { start, end: start + size, mid: start + size / 2 };
    start += size;
    return slice;
  });
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * The rotation, at least `minRotation`, that puts slice `index`'s middle (or a point `fromMiddle`
 * degrees past it) under the pointer.
 * Rotating the wheel by R moves a point at angle a to a + R, so we need mid + R ≡ 0 (mod 360).
 */
export function landingRotation(slices: Slice[], index: number, minRotation: number, fromMiddle = 0): number {
  const offset = mod(-(slices[index].mid + fromMiddle) - minRotation, 360);
  return minRotation + offset;
}

/** Which slice sits under the pointer at a given rotation. */
export function sliceAtPointer(slices: Slice[], rotation: number): number {
  const angle = mod(-rotation, 360);
  const i = slices.findIndex((s) => angle >= s.start && angle < s.end);
  return i === -1 ? slices.length - 1 : i;
}

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** An SVG path for one slice of a circle centred at (r, r). */
export function slicePath(slice: Slice, r: number): string {
  const point = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${r + r * Math.cos(rad)} ${r + r * Math.sin(rad)}`;
  };
  if (slice.end - slice.start >= 359.999) return `M ${r} 0 A ${r} ${r} 0 1 1 ${r - 0.01} 0 Z`;
  const large = slice.end - slice.start > 180 ? 1 : 0;
  return `M ${r} ${r} L ${point(slice.start)} A ${r} ${r} 0 ${large} 1 ${point(slice.end)} Z`;
}

/**
 * A random display order for the slices (outcome indices, clockwise from the pointer). Display
 * only: the server's outcome_index still names the outcome, and the wheel lands wherever that
 * outcome was drawn. Jackpots get at least `minApart` other slices between them all the way
 * round, or as many as there are to share out evenly. `random` is injectable for tests.
 */
export function displayOrder(outcomes: { jackpot: boolean }[], minApart = 3, random: () => number = Math.random): number[] {
  const shuffle = <T,>(items: T[]) => {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const jackpots = shuffle(outcomes.flatMap((o, i) => (o.jackpot ? [i] : [])));
  const others = shuffle(outcomes.flatMap((o, i) => (o.jackpot ? [] : [i])));
  if (jackpots.length === 0) return others;
  // Split the other slices into one gap after each jackpot: the minimum first, the rest at random.
  const floor = jackpots.length > 1 ? Math.min(minApart, Math.floor(others.length / jackpots.length)) : 0;
  const gaps = jackpots.map(() => floor);
  for (let left = others.length - floor * jackpots.length; left > 0; left--) gaps[Math.floor(random() * gaps.length)]++;
  const order: number[] = [];
  let next = 0;
  jackpots.forEach((j, k) => {
    order.push(j, ...others.slice(next, next + gaps[k]));
    next += gaps[k];
  });
  // Turn the ring by a random amount so the first slice is not always a jackpot.
  const turn = Math.floor(random() * order.length);
  return [...order.slice(turn), ...order.slice(0, turn)];
}
