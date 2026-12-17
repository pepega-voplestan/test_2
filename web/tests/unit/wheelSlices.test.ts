import { computeSlices, displayOrder, landingRotation, sliceAtPointer } from '../../events/mechanics/points/wheel/slices';

describe('wheel slices', () => {
  it('slice sizes are proportional to the weights', () => {
    const slices = computeSlices([3, 1]);
    expect(slices[0]).toEqual({ start: 0, end: 270, mid: 135 });
    expect(slices[1]).toEqual({ start: 270, end: 360, mid: 315 });
  });

  it('the seeded jackpots are visibly thin', () => {
    const slices = computeSlices([291, 250, 180, 120, 80, 50, 20, 7, 2]);
    expect(slices[8].end - slices[8].start).toBeCloseTo(0.72, 2);
    expect(slices[0].end - slices[0].start).toBeCloseTo(104.76, 2);
  });

  it('landingRotation puts the slice middle under the pointer, at least the minimum', () => {
    const slices = computeSlices([291, 250, 180, 120, 80, 50, 20, 7, 2]);
    for (let i = 0; i < slices.length; i++) {
      for (const min of [0, 720, 1234.5]) {
        const r = landingRotation(slices, i, min);
        expect(r).toBeGreaterThanOrEqual(min);
        expect(r - min).toBeLessThan(360);
        expect(sliceAtPointer(slices, r)).toBe(i);
      }
    }
  });

  describe('displayOrder', () => {
    const wheel = (jackpots: number, others: number) => [
      ...Array.from({ length: others }, () => ({ jackpot: false })),
      ...Array.from({ length: jackpots }, () => ({ jackpot: true })),
    ];
    /** The fewest other slices between two jackpots, going all the way round. */
    const tightestGap = (order: number[], outcomes: { jackpot: boolean }[]) => {
      const at = order.flatMap((i, p) => (outcomes[i].jackpot ? [p] : []));
      return Math.min(...at.map((p, k) => ((at[(k + 1) % at.length] - p + order.length) % order.length) - 1));
    };
    // A small seeded generator, so each run covers the same many shuffles.
    const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

    it('uses every outcome once and keeps jackpots at least 3 slices apart all the way round', () => {
      const outcomes = wheel(2, 7);
      const random = seeded(42);
      const orders = new Set<string>();
      for (let run = 0; run < 200; run++) {
        const order = displayOrder(outcomes, 3, random);
        expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
        expect(tightestGap(order, outcomes)).toBeGreaterThanOrEqual(3);
        orders.add(order.join());
      }
      expect(orders.size).toBeGreaterThan(50); // really shuffled
    });

    it('with too few other slices for the minimum, jackpots are spread as evenly as there is room', () => {
      const outcomes = wheel(3, 4);
      const order = displayOrder(outcomes, 3, seeded(7));
      expect(tightestGap(order, outcomes)).toBe(1);
    });

    it('a wheel without jackpots is just shuffled', () => {
      expect(displayOrder(wheel(0, 5), 3, seeded(1)).sort()).toEqual([0, 1, 2, 3, 4]);
    });
  });
});
