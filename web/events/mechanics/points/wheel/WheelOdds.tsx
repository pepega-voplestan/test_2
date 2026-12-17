import React from 'react';
import type { PointsOutcome } from '../../../../types';
import { sliceColor } from './palette';

/** "29 %", or one decimal under 1 % so the jackpots do not read as 0. */
const formatChance = (p: number) => `${p >= 1 ? Math.round(p) : p.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}\u00a0%`;

/** Every outcome with its slice colour and chance: the thin jackpots are readable here too. */
const WheelOdds: React.FC<{ outcomes: PointsOutcome[] }> = ({ outcomes }) => {
  const total = outcomes.reduce((sum, o) => sum + o.weight, 0);
  return (
    <ul className="flex flex-wrap justify-center gap-1.5 text-xs" aria-label="Шансы">
      {outcomes.map((o, i) => (
        <li
          key={i}
          className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 ${o.jackpot ? 'bg-yellow-400/15 text-yellow-300 ring-1 ring-yellow-400/50 font-semibold' : 'bg-th-ring/10 text-th-text-3'}`}
        >
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: sliceColor(o, i) }} aria-hidden="true" />
          {o.jackpot && '★ '}
          {/\d/.test(o.label) ? o.label : `${o.label} +${o.points}`}
          <span className="opacity-70 whitespace-nowrap">{formatChance((o.weight / total) * 100)}</span>
        </li>
      ))}
    </ul>
  );
};

export default WheelOdds;
