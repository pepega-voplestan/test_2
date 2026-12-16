import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import type { PointsOutcome } from '../../../../types';
import { computeSlices, easeOutCubic, landingRotation, slicePath } from './slices';

export interface WheelHandle {
  /** Start spinning at once, on press; keeps going until settle or stop. */
  start(): void;
  /** Ease out onto the server's result. Resolves when the wheel has stopped. */
  settle(index: number): Promise<void>;
  /** Stop where it is (on an error). */
  stop(): void;
}

const SIZE = 300;
const R = SIZE / 2;
const SPEED = 0.72; // degrees per ms while waiting for the server
const SETTLE_MS = 3500;
// Winter palette: deep ice blues and violets, dark enough for white labels.
const COLORS = ['#0369a1', '#3730a3', '#0e7490', '#1d4ed8', '#155e75', '#4338ca', '#0284c7'];
const JACKPOT_COLOR = '#facc15';

/**
 * Draws the outcomes as slices and animates by writing the transform directly (no
 * re-render per frame). It only ever shows a result the server already recorded.
 */
const WheelSpinner = forwardRef<WheelHandle, { outcomes: PointsOutcome[] }>(({ outcomes }, ref) => {
  const slices = useMemo(() => computeSlices(outcomes.map((o) => o.weight)), [outcomes]);
  const rotor = useRef<SVGGElement>(null);
  const rotation = useRef(0);
  const frame = useRef<number | null>(null);

  const paint = () => {
    rotor.current?.setAttribute('transform', `rotate(${rotation.current} ${R} ${R})`);
  };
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
      const to = landingRotation(slices, index, from + 720);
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

  return (
    <div className="relative mx-auto" style={{ width: SIZE, height: SIZE + 14 }}>
      <svg viewBox={`0 -14 ${SIZE} ${SIZE + 14}`} width={SIZE} height={SIZE + 14} role="img" aria-label="Колесо">
        <g ref={rotor}>
          {slices.map((s, i) => {
            const o = outcomes[i];
            const size = s.end - s.start;
            const labelRad = ((s.mid - 90) * Math.PI) / 180;
            return (
              <g key={i}>
                <path d={slicePath(s, R)} fill={o.jackpot ? JACKPOT_COLOR : COLORS[i % COLORS.length]} stroke="rgba(224,242,254,0.45)" strokeWidth={1} />
                {size >= 10 && (
                  <text
                    x={R + R * 0.62 * Math.cos(labelRad)}
                    y={R + R * 0.62 * Math.sin(labelRad)}
                    fill="#fff"
                    fontSize={size >= 25 ? 14 : 11}
                    fontWeight={700}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    transform={`rotate(${s.mid} ${R + R * 0.62 * Math.cos(labelRad)} ${R + R * 0.62 * Math.sin(labelRad)})`}
                  >
                    {o.label}
                  </text>
                )}
              </g>
            );
          })}
          <circle cx={R} cy={R} r={R - 1.5} fill="none" stroke="rgba(224,242,254,0.6)" strokeWidth={3} />
          <circle cx={R} cy={R} r={18} fill="#0c4a6e" stroke="#e0f2fe" strokeWidth={2} />
        </g>
        <polygon points={`${R - 10},-14 ${R + 10},-14 ${R},10`} fill="#e0f2fe" stroke="#0c4a6e" strokeWidth={2} />
      </svg>
    </div>
  );
});

WheelSpinner.displayName = 'WheelSpinner';
export default WheelSpinner;
