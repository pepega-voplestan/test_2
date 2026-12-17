import type { PointsOutcome } from '../../../../types';

// Winter palette: deep ice blues and violets, dark enough for white labels.
const COLORS = ['#0369a1', '#3730a3', '#0e7490', '#1d4ed8', '#155e75', '#4338ca', '#0284c7'];
export const JACKPOT_COLOR = '#facc15';

/** One colour per slice, shared by the wheel and its odds row so the two match. */
export const sliceColor = (outcome: PointsOutcome, index: number) => (outcome.jackpot ? JACKPOT_COLOR : COLORS[index % COLORS.length]);
