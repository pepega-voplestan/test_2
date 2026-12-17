import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import type { PointsOutcome } from '../../../../types';
import { computeSlices, displayOrder, easeOutCubic, landingRotation, slicePath } from './slices';

export interface WheelHandle {
  /** Start spinning at once, on press; keeps going until settle or stop. */
  start(): void;
  /** Ease out onto the server's result. Resolves when the wheel has stopped. */
  settle(index: number): Promise<void>;
  /** Stop where it is (on an error). */
  stop(): void;
}

/** What the hub shows: a big value over a small caption (today's spins left). */
export interface WheelCenter {
  value: string;
  caption: string;
}

const SIZE = 300;
const R = SIZE / 2;
const RIM = 10;
const FACE = R - RIM; // the slices end inside the rim
const HUB = 46;
const PAD = 8; // the pointer reaches a little above the rim
const SPEED = 0.72; // degrees per ms while waiting for the server
const SETTLE_MS = 3500;
// Jackpots: the red of the background's string lights (#ca3d3f at the rim), deepening towards
// the hub, so they glow softly instead of a flat neon red.
const JACKPOT_FILL = 'url(#wheel-jackpot)';
const LABEL_AT = HUB + (FACE - HUB) * 0.55;
const LABEL_FONT = 14;
const LABEL_FONT_MIN = 9;

// Every regular prize its own colour, by value from the smallest: two warm bulb tones (+3 yellow,
// +5 carrot when seeded), then distinct winter hues. Colour follows the prize, not its position,
// so the shuffle never puts two look-alike slices on the wheel.
const PRIZE_COLORS = ['#c99a1e', '#d0702a', '#1f7fb8', '#178a8a', '#3b45b0', '#6a3fb5', '#94379b', '#2457c5'];

/** Slice colour per outcome index for the regular prizes; jackpots are drawn red separately. */
function prizeColors(outcomes: PointsOutcome[]): Map<number, string> {
  const regular = outcomes
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => !o.jackpot)
    .sort((x, y) => x.o.points - y.o.points);
  return new Map(regular.map(({ i }, rank) => [i, PRIZE_COLORS[rank % PRIZE_COLORS.length]]));
}

/** Jackpots are named without a number («Суперджекпот»): show their points instead, starred. */
const labelText = (o: PointsOutcome) => (o.jackpot && !/\d/.test(o.label) ? `★ +${o.points}` : o.label);

/**
 * Draws the outcomes as equal slices in a shuffled order and animates by writing the transform
 * directly (no re-render per frame). It only ever shows a result the server already recorded.
 */
const WheelSpinner = forwardRef<WheelHandle, { outcomes: PointsOutcome[]; center?: WheelCenter | null }>(({ outcomes, center }, ref) => {
  // Shuffled once per set of outcomes: a page refetch after each spin brings a new but equal
  // array, which must not reshuffle the wheel under the player.
  const shuffled = useRef<{ key: string; order: number[] } | null>(null);
  const key = JSON.stringify(outcomes);
  if (shuffled.current?.key !== key) shuffled.current = { key, order: displayOrder(outcomes) };
  const order = shuffled.current.order;
  const drawn = useMemo(() => order.map((i) => outcomes[i]), [order, outcomes]);
  // Equal slices: the real chances are the server's weights, not the drawing (FR-058).
  const slices = useMemo(() => computeSlices(drawn.map(() => 1)), [drawn]);
  const colors = useMemo(() => prizeColors(outcomes), [outcomes]);
  const restRotation = useMemo(() => landingRotation(slices, 0, 0), [slices]);
  const rotor = useRef<SVGGElement>(null);
  const rotation = useRef(0);
  const frame = useRef<number | null>(null);

  const paint = () => {
    rotor.current?.setAttribute('transform', `rotate(${rotation.current} ${R} ${R})`);
  };

  // Rest with the pointer in the middle of the first slice.
  useLayoutEffect(() => {
    if (frame.current != null) return;
    rotation.current = restRotation;
    paint();
  }, [restRotation]);
  const cancel = () => {
    if (frame.current != null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  useImperativeHandle(ref, () => ({
    start() {
      cancel();
      let last = performance.now();
      const loop = (now: number) => {
        rotation.current += (now - last) * SPEED;
        last = now;
        paint();
        frame.current = requestAnimationFrame(loop);
      };
      frame.current = requestAnimationFrame(loop);
    },
    settle(index) {
      cancel();
      const from = rotation.current;
      const slice = slices[order.indexOf(index)];
      // Stop somewhere inside the slice, not always dead centre, like a real wheel.
      const fromMiddle = (Math.random() - 0.5) * (slice.end - slice.start) * 0.7;
      const to = landingRotation(slices, order.indexOf(index), from + 720, fromMiddle);
      return new Promise<void>((resolve) => {
        const began = performance.now();
        const loop = (now: number) => {
          const t = Math.min(1, (now - began) / SETTLE_MS);
          rotation.current = from + (to - from) * easeOutCubic(t);
          paint();
          if (t < 1) frame.current = requestAnimationFrame(loop);
          else {
            frame.current = null;
            resolve();
          }
        };
        frame.current = requestAnimationFrame(loop);
      });
    },
    stop: cancel,
  }));

  // One label size for all: the largest at which every label fits across its slice.
  const chord = 2 * LABEL_AT * Math.sin(Math.PI / Math.max(drawn.length, 2));
  const longest = Math.max(...drawn.map((o) => labelText(o).length));
  const fontSize = Math.max(LABEL_FONT_MIN, Math.min(LABEL_FONT, chord / (longest * 0.62)));

  return (
    <div className="relative mx-auto w-full" style={{ maxWidth: SIZE + 2 * PAD }}>
      <svg viewBox={`${-PAD} ${-PAD} ${SIZE + 2 * PAD} ${SIZE + 2 * PAD}`} width="100%" className="block" role="img" aria-label="Колесо">
        <defs>
          <linearGradient id="wheel-rim" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="50%" stopColor="#7dd3fc" />
            <stop offset="100%" stopColor="#a5b4fc" />
          </linearGradient>
          {/* In the slices' own coordinates (shifted by the rim), so centred on FACE, not R. */}
          <radialGradient id="wheel-jackpot" gradientUnits="userSpaceOnUse" cx={FACE} cy={FACE} r={FACE}>
            <stop offset="30%" stopColor="#8f2a33" />
            <stop offset="100%" stopColor="#ca3d3f" />
          </radialGradient>
        </defs>
        <circle cx={R} cy={R} r={R - RIM / 2} fill="none" stroke="url(#wheel-rim)" strokeWidth={RIM} />
        <g ref={rotor}>
          {slices.map((s, i) => {
            const o = drawn[i];
            const rad = ((s.mid - 90) * Math.PI) / 180;
            const x = R + LABEL_AT * Math.cos(rad);
            const y = R + LABEL_AT * Math.sin(rad);
            return (
              <g key={i}>
                <path
                  d={slicePath(s, FACE)}
                  transform={`translate(${RIM} ${RIM})`}
                  fill={o.jackpot ? JACKPOT_FILL : colors.get(order[i])}
                  stroke="rgba(224,242,254,0.35)"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={y}
                  fill="#fff"
                  fontSize={fontSize}
                  fontWeight={400}
                  textAnchor="middle"
                  dominantBaseline="central"
                  transform={`rotate(${s.mid} ${x} ${y})`}
                >
                  {labelText(o)}
                </text>
              </g>
            );
          })}
        </g>
        <circle cx={R} cy={R} r={HUB} fill="#0b2540" stroke="#e0f2fe" strokeWidth={2.5} />
        {center && (
          <g data-testid="wheel-center">
            <text x={R} y={R - 5} fill="#fde68a" fontSize={30} fontWeight={800} textAnchor="middle" dominantBaseline="central">
              {center.value}
            </text>
            <text x={R} y={R + 20} fill="#bae6fd" fontSize={11} fontWeight={600} textAnchor="middle" dominantBaseline="central">
              {center.caption}
            </text>
          </g>
        )}
        <polygon points={`${R - 11},${-PAD} ${R + 11},${-PAD} ${R},${RIM + 14}`} fill="#e0f2fe" stroke="#0c4a6e" strokeWidth={2} strokeLinejoin="round" />
      </svg>
    </div>
  );
});

WheelSpinner.displayName = 'WheelSpinner';
export default WheelSpinner;
