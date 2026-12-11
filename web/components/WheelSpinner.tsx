import React, { useMemo, useState } from 'react';
import type { CampaignOutcomeDTO, CampaignPlayResult } from '../types';
import { landingRotation } from '../utils/wheel';

const SIZE = 300;
const R = SIZE / 2;
// Winter palette: deep ice blues and violets, dark enough for white labels.
const COLORS = ['#0369a1', '#3730a3', '#0e7490', '#1d4ed8', '#155e75', '#4338ca', '#0284c7'];
const JACKPOT_COLOR = '#facc15';
const MIN_LABEL_DEG = 14;

interface Slice {
  segment: CampaignOutcomeDTO;
  start: number;
  end: number;
}

function polar(angleDeg: number, radius: number): [number, number] {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return [R + radius * Math.cos(a), R + radius * Math.sin(a)];
}

function slicePath(start: number, end: number): string {
  const [x1, y1] = polar(start, R - 2);
  const [x2, y2] = polar(end, R - 2);
  return `M ${R} ${R} L ${x1} ${y1} A ${R - 2} ${R - 2} 0 ${end - start > 180 ? 1 : 0} 1 ${x2} ${y2} Z`;
}

interface Props {
  segments: CampaignOutcomeDTO[];
  disabled: boolean;
  /** Asks the server for the result; the wheel only plays out what the server decided. */
  onSpin: () => Promise<CampaignPlayResult>;
  onSettled: (result: CampaignPlayResult) => void;
}

/**
 * Slices are sized by their published chance, so the picture matches the odds — the two
 * jackpots are deliberately hair-thin. The spin is not optimistic: it settles only on the
 * segment the server returned.
 */
const WheelSpinner: React.FC<Props> = ({ segments, disabled, onSpin, onSettled }) => {
  const [rotation, setRotation] = useState(0);
  const [duration, setDuration] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slices = useMemo<Slice[]>(() => {
    const total = segments.reduce((s, x) => s + x.chancePercent, 0) || 1;
    let at = 0;
    return segments.map((segment) => {
      const span = (segment.chancePercent / total) * 360;
      const slice = { segment, start: at, end: at + span };
      at += span;
      return slice;
    });
  }, [segments]);

  const spinTransition = duration
    ? `transform ${duration}s ${duration > 2 ? 'cubic-bezier(0.15, 0.85, 0.25, 1)' : 'linear'}`
    : 'none';

  async function handleSpin() {
    if (spinning || disabled) return;
    setError(null);
    setSpinning(true);
    setDuration(1.2);
    setRotation((r) => r + 720);
    try {
      const result = await onSpin();
      const slice = slices.find((s) => s.segment.position === result.outcomePosition);
      const target = slice ? slice.start + (slice.end - slice.start) / 2 : 0;
      setDuration(4);
      setRotation((r) => landingRotation(r, target));
      window.setTimeout(() => {
        setSpinning(false);
        onSettled(result);
      }, 4000);
    } catch (err) {
      setDuration(0);
      setSpinning(false);
      setError(err instanceof Error ? err.message : 'Не удалось крутануть колесо');
    }
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative" style={{ width: SIZE, height: SIZE }}>
        <div
          className="absolute left-1/2 -translate-x-1/2 -top-2 z-10 w-0 h-0 border-l-[10px] border-r-[10px] border-t-[18px] border-l-transparent border-r-transparent border-t-th-text"
          aria-hidden="true"
        />
        <svg
          width={SIZE}
          height={SIZE}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-label="Колесо с очками"
        >
          {/* Rotating a group, not the <svg>: a rotated square's bounding box spills past narrow screens. */}
          <g
            style={{
              transform: `rotate(${rotation}deg)`,
              transformBox: 'view-box',
              transformOrigin: `${R}px ${R}px`,
              transition: spinTransition,
            }}
          >
            {slices.map(({ segment, start, end }, i) => (
              <path
                key={segment.position}
                d={slicePath(start, end)}
                fill={segment.isJackpot ? JACKPOT_COLOR : COLORS[i % COLORS.length]}
                stroke="rgba(224,242,254,0.45)"
                strokeWidth={1}
              />
            ))}
            {slices
              .filter(({ start, end }) => end - start >= MIN_LABEL_DEG)
              .map(({ segment, start, end }) => {
                const mid = start + (end - start) / 2;
                const [x, y] = polar(mid, R * 0.68);
                return (
                  <text
                    key={`l${segment.position}`}
                    x={x}
                    y={y}
                    fill="#fff"
                    fontSize="14"
                    fontWeight="700"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    // Counter-rotates with the wheel's own timing, so every label stays upright on screen.
                    style={{
                      transform: `rotate(${-rotation}deg)`,
                      transformBox: 'view-box',
                      transformOrigin: `${x}px ${y}px`,
                      transition: spinTransition,
                    }}
                  >
                    {segment.label}
                  </text>
                );
              })}
            <circle cx={R} cy={R} r={R - 2} fill="none" stroke="rgba(224,242,254,0.6)" strokeWidth={3} />
            <circle cx={R} cy={R} r={18} fill="#0c4a6e" stroke="#e0f2fe" strokeWidth={2} />
          </g>
        </svg>
      </div>

      <button
        type="button"
        onClick={handleSpin}
        disabled={disabled || spinning}
        className="px-6 py-2.5 rounded-full font-semibold text-white bg-gradient-to-r from-sky-500 to-indigo-500 shadow-[0_0_18px_rgba(56,189,248,0.45)] hover:from-sky-400 hover:to-indigo-400 disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed transition-all"
      >
        {spinning ? 'Крутится…' : 'Крутить колесо'}
      </button>
      {error && <p className="text-sm text-red-500 text-center">{error}</p>}
    </div>
  );
};

export default WheelSpinner;
