import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import type { PointsOutcome } from '../../../../types';
import { computeSlices, easeOutCubic, landingRotation, slicePath, spreadAngles } from './slices';
import { JACKPOT_COLOR, sliceColor } from './palette';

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
// Room around the wheel for the jackpot badges; the SVG scales down to fit narrow screens.
const PAD = 30;
const VIEW = SIZE + 2 * PAD;
// Labels: one size for all, along the radius, ending near the rim.
const LABEL_FONT = 12;
const LABEL_END = R * 0.9;
const LABEL_ROOM = LABEL_END - 26; // up to the hub
const BADGE_R = 11;
const BADGE_AT = R + 17;
const BADGE_GAP_DEG = 9;

const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
const at = (radius: number, deg: number) => ({ x: R + radius * Math.cos(toRad(deg)), y: R + radius * Math.sin(toRad(deg)) });

/** Does a label fit inside its slice: wide enough at mid-radius for one line, long enough along it? */
const labelFits = (label: string, sizeDeg: number) =>
  ((sizeDeg * Math.PI) / 180) * (R * 0.72) >= LABEL_FONT * 1.1 && label.length * LABEL_FONT * 0.62 <= LABEL_ROOM;

/**
 * Draws the outcomes as slices and animates by writing the transform directly (no
 * re-render per frame). It only ever shows a result the server already recorded.
 */
const WheelSpinner = forwardRef<WheelHandle, { outcomes: PointsOutcome[] }>(({ outcomes }, ref) => {
  const slices = useMemo(() => computeSlices(outcomes.map((o) => o.weight)), [outcomes]);
  // Rest with the pointer in the middle of the first slice, not on the boundary where the last
  // slices (the jackpots, by convention) meet it and their badges would crowd the pointer.
  const restRotation = useMemo(() => landingRotation(slices, 0, 0), [slices]);
  const rotor = useRef<SVGGElement>(null);
  const rotation = useRef(0);
  const frame = useRef<number | null>(null);

  const paint = () => {
    rotor.current?.setAttribute('transform', `rotate(${rotation.current} ${R} ${R})`);
  };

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

  const labelled = slices.map((s, i) => labelFits(outcomes[i].label, s.end - s.start));
  // Jackpots too thin for a label get a gold badge outside the rim, turning with the wheel.
  const badges = outcomes.flatMap((o, i) => (o.jackpot && !labelled[i] ? [i] : []));
  const badgeAngles = spreadAngles(badges.map((i) => slices[i].mid), BADGE_GAP_DEG);

  return (
    <div className="relative mx-auto w-full" style={{ maxWidth: VIEW }}>
      <svg viewBox={`${-PAD} ${-PAD} ${VIEW} ${VIEW}`} width="100%" className="block" role="img" aria-label="Колесо">
        <g ref={rotor}>
          {slices.map((s, i) => {
            const o = outcomes[i];
            const end = at(LABEL_END, s.mid);
            // Along the radius; on the left half at rest turned around so it reads upright.
            const shown = (s.mid + restRotation) % 360;
            const flip = shown > 180 && shown < 359.5; // 359.99… is the top, from rounding
            return (
              <g key={i}>
                <path d={slicePath(s, R)} fill={sliceColor(o, i)} stroke="rgba(224,242,254,0.45)" strokeWidth={1} />
                {labelled[i] && (
                  <text
                    x={end.x}
                    y={end.y}
                    fill={o.jackpot ? '#422006' : '#fff'}
                    fontSize={LABEL_FONT}
                    fontWeight={700}
                    textAnchor={flip ? 'start' : 'end'}
                    dominantBaseline="middle"
                    transform={`rotate(${s.mid + (flip ? 90 : -90)} ${end.x} ${end.y})`}
                  >
                    {o.label}
                  </text>
                )}
              </g>
            );
          })}
          <circle cx={R} cy={R} r={R - 1.5} fill="none" stroke="rgba(224,242,254,0.6)" strokeWidth={3} />
          <circle cx={R} cy={R} r={18} fill="#0c4a6e" stroke="#e0f2fe" strokeWidth={2} />
          {badges.map((i, k) => {
            const rim = at(R, slices[i].mid);
            const angle = badgeAngles[k];
            const near = at(BADGE_AT - BADGE_R, angle);
            const c = at(BADGE_AT, angle);
            return (
              <g key={`badge-${i}`} data-testid="jackpot-badge">
                <line x1={rim.x} y1={rim.y} x2={near.x} y2={near.y} stroke={JACKPOT_COLOR} strokeWidth={1.5} />
                <circle cx={c.x} cy={c.y} r={BADGE_R} fill={JACKPOT_COLOR} stroke="#92400e" strokeWidth={1.5} />
                <text
                  x={c.x}
                  y={c.y}
                  fill="#422006"
                  fontSize={outcomes[i].points >= 1000 ? 7 : 9}
                  fontWeight={800}
                  textAnchor="middle"
                  dominantBaseline="central"
                  transform={`rotate(${angle} ${c.x} ${c.y})`}
                >
                  {outcomes[i].points}
                </text>
              </g>
            );
          })}
        </g>
        <polygon points={`${R - 9},-5 ${R + 9},-5 ${R},13`} fill="#e0f2fe" stroke="#0c4a6e" strokeWidth={2} />
      </svg>
    </div>
  );
});

WheelSpinner.displayName = 'WheelSpinner';
export default WheelSpinner;
