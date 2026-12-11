import React from 'react';
import type { LeaderboardEntry } from '../types';
import { pluralPoints } from '../utils/plural';

interface Props {
  entries: LeaderboardEntry[];
  myUsername: string | null;
  grandPrizeCapEur: number;
}

const WheelLeaderboard: React.FC<Props> = ({ entries, myUsername, grandPrizeCapEur }) => (
  <section className="bg-th-card rounded-2xl p-4 border border-th-border-2">
    <h2 className="text-th-text font-semibold">Топ-10</h2>
    <p className="text-xs text-th-text-3 mb-3">Главный приз — игра до {grandPrizeCapEur} € за 1-е место</p>
    {entries.length === 0 ? (
      <p className="text-sm text-th-text-3">Пока никто не крутил колесо</p>
    ) : (
      <ol className="space-y-1.5">
        {entries.map((e) =>
          e.rank === 1 ? (
            <li
              key={e.rank}
              className="flex justify-between items-center text-sm rounded-lg px-2 py-1.5 font-semibold bg-gradient-to-r from-red-500/25 via-fuchsia-500/10 to-transparent ring-1 ring-red-400/60 shadow-[0_0_14px_rgba(255,23,68,0.35)]"
            >
              <span className="text-th-text flex items-center gap-1.5">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="#ff1744" aria-label="Лидер">
                  <path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4z" />
                  <rect x="3" y="19" width="18" height="2" rx="1" />
                </svg>
                {e.username}
              </span>
              <span className="text-red-400">{pluralPoints(e.points)}</span>
            </li>
          ) : (
            <li
              key={e.rank}
              className={`flex justify-between text-sm rounded-lg px-2 py-1 ${e.username === myUsername ? 'bg-th-input font-semibold' : ''}`}
            >
              <span className="text-th-text">
                <span className="text-th-text-3 w-8 inline-block">{e.rank}.</span>
                {e.username}
              </span>
              <span className="text-th-text-3">{pluralPoints(e.points)}</span>
            </li>
          )
        )}
      </ol>
    )}
  </section>
);

export default WheelLeaderboard;
