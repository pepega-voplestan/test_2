import { computeSlices, landingRotation, sliceAtPointer, spreadAngles } from '../../events/mechanics/points/wheel/slices';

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

  it('spreadAngles keeps far markers where they are and fans out close ones around their mean', () => {
    expect(spreadAngles([10, 100], 8)).toEqual([10, 100]);
    const [a, b] = spreadAngles([358, 359.6], 8);
    expect(b - a).toBeCloseTo(8);
    expect((a + b) / 2).toBeCloseTo(358.8);
    // A fanned-out pair that now reaches a third marker absorbs it.
    const three = spreadAngles([350, 358, 359.6], 8);
    expect(three[1] - three[0]).toBeCloseTo(8);
    expect(three[2] - three[1]).toBeCloseTo(8);
  });
});
