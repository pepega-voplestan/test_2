import React from 'react';
import type { CampaignTierDTO } from '../types';
import { pluralPoints } from '../utils/plural';
import { progressFraction, milestonePositions } from '../utils/wheel';

interface Props {
  points: number;
  tiers: CampaignTierDTO[];
  nextTier: { threshold: number; pointsAway: number } | null;
}

const WheelProgress: React.FC<Props> = ({ points, tiers, nextTier }) => {
  const fill = progressFraction(points, tiers);
  const marks = milestonePositions(tiers);

  return (
    <section className="bg-th-card rounded-2xl p-4 border border-th-border-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 mb-3">
        <span className="text-th-text font-semibold whitespace-nowrap">{pluralPoints(points)}</span>
        <span className="text-sm text-th-text-3">
          {nextTier ? `до следующего подарка ${pluralPoints(nextTier.pointsAway)}` : 'все подарки открыты'}
        </span>
      </div>
      <div className="relative h-3 rounded-full bg-th-input overflow-visible">
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{
            width: `${fill * 100}%`,
            // The gradient spans the whole bar (icy blue → Christmas neon red), so the colour at the
            // fill's edge shows how close the top prize is.
            backgroundImage: 'linear-gradient(90deg, #38bdf8 0%, #818cf8 40%, #e879f9 70%, #ff1744 100%)',
            backgroundSize: fill > 0 ? `${100 / fill}% 100%` : '100% 100%',
            boxShadow: `0 0 10px ${fill > 0.7 ? 'rgba(255,23,68,0.7)' : 'rgba(125,211,252,0.6)'}`,
          }}
        />
        {marks.map((pos, i) => (
          <div
            key={tiers[i].threshold}
            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full border-2 ${
              points >= tiers[i].threshold ? 'bg-sky-400 border-sky-100' : 'bg-th-card border-th-border-2'
            }`}
            style={{ left: `${pos * 100}%` }}
            aria-hidden="true"
          />
        ))}
      </div>
      <div className="relative h-5 sm:h-10 mt-2">
        {marks.map((pos, i) => (
          <div
            key={tiers[i].threshold}
            className="absolute -translate-x-1/2 text-center text-xs text-th-text-3 whitespace-nowrap"
            style={{ left: `${Math.min(Math.max(pos * 100, 8), 92)}%` }}
          >
            <div className="font-semibold text-th-text">до {tiers[i].capEur} €</div>
            {/* Markers sit too close for the point counts on phones; the euro caps still fit. */}
            <div className="hidden sm:block">{pluralPoints(tiers[i].threshold)}</div>
          </div>
        ))}
      </div>
    </section>
  );
};

export default WheelProgress;
