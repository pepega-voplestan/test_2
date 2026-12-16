/**
 * Wheel geometry. Slices are proportional to outcome weights, so jackpots are visibly
 * thin (FR-058). Angles are degrees clockwise from the pointer at the top.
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
 * The rotation, at least `minRotation`, that puts slice `index`'s middle under the pointer.
 * Rotating the wheel by R moves a point at angle a to a + R, so we need mid + R ≡ 0 (mod 360).
 */
export function landingRotation(slices: Slice[], index: number, minRotation: number): number {
  const offset = mod(-slices[index].mid - minRotation, 360);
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
