import React from 'react';
import type { PointsPageState } from '../../../../types';
import { pluralize, POINT_FORMS } from '../../../../utils/plural';
import { formatMoney, PHASE_LABEL } from '../../../sections';

/** Text over the winter video gets its own dark plate so it stays readable. */
export const OVER_BACKDROP = 'inline-block rounded-lg bg-black/55 backdrop-blur-sm px-3 py-1 text-sky-50';

const card = 'bg-th-card rounded-2xl p-4 border border-th-border-2 mb-4';

export const WinterHeader: React.FC<{ state: PointsPageState }> = ({ state }) => (
  <header className="text-center mb-4">
    <div className={`text-xs uppercase tracking-wide mb-2 ${OVER_BACKDROP}`}>{PHASE_LABEL[state.event.phase]}</div>
    <h1 className="text-3xl font-bold bg-gradient-to-r from-sky-300 via-cyan-100 to-indigo-300 bg-clip-text text-transparent drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
      {state.event.title}
    </h1>
    {state.event.description && <p className={`text-sm mt-2 ${OVER_BACKDROP}`}>{state.event.description}</p>}
  </header>
);

/**
 * Points on a bar that ends at the top milestone. The gradient spans the whole bar (icy blue →
 * Christmas neon red), so the colour at the fill's edge shows how close the top prize is.
 */
export const WinterProgress: React.FC<{ state: PointsPageState }> = ({ state }) => {
  const me = state.game.me;
  const milestones = state.event.view.milestones;
  const points = me?.points ?? 0;
  const top = milestones.length ? milestones[milestones.length - 1].min_points : 1;
  const fill = Math.min(Math.max(points / top, 0), 1);
  const showNext = state.event.phase === 'active';

  return (
    <section className={card}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 mb-3">
        {me ? (
          <span className="text-th-text font-semibold whitespace-nowrap">
            {pluralize(points, POINT_FORMS)}
            {me.place != null && <span className="text-th-text-3 font-normal text-sm ml-2">{me.place}-е место</span>}
          </span>
        ) : (
          <span className="text-th-text-3 text-sm">Вы ещё не участвуете.</span>
        )}
        {me && showNext && (
          <span className="text-sm text-th-text-3">
            {me.next_milestone ? `до следующего приза ${pluralize(me.next_milestone.remaining, POINT_FORMS)}` : 'все призы за очки открыты'}
          </span>
        )}
      </div>
      {milestones.length > 0 && (
        <>
          <div className="relative h-3 rounded-full bg-th-input">
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{
                width: `${fill * 100}%`,
                backgroundImage: 'linear-gradient(90deg, #38bdf8 0%, #818cf8 40%, #e879f9 70%, #ff1744 100%)',
                backgroundSize: fill > 0 ? `${100 / fill}% 100%` : '100% 100%',
                boxShadow: `0 0 10px ${fill > 0.7 ? 'rgba(255,23,68,0.7)' : 'rgba(125,211,252,0.6)'}`,
              }}
            />
            {milestones.map((m) => (
              <div
                key={m.min_points}
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full border-2 ${
                  points >= m.min_points ? 'bg-sky-400 border-sky-100' : 'bg-th-card border-th-border-2'
                }`}
                style={{ left: `${(m.min_points / top) * 100}%` }}
                aria-hidden="true"
              />
            ))}
          </div>
          <div className="relative h-5 sm:h-10 mt-2">
            {milestones.map((m) => (
              <div
                key={m.min_points}
                className="absolute -translate-x-1/2 text-center text-xs text-th-text-3 whitespace-nowrap"
                style={{ left: `${Math.min(Math.max((m.min_points / top) * 100, 8), 92)}%` }}
                title={m.title}
              >
                <div className="font-semibold text-th-text">до {formatMoney(m.cap_minor, state.event.view.currency)}</div>
                {/* Markers sit too close for the point counts on phones; the caps still fit. */}
                <div className="hidden sm:block">{pluralize(m.min_points, POINT_FORMS)}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
};

const Crown: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="#ff1744" aria-label="Лидер">
    <path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4z" />
    <rect x="3" y="19" width="18" height="2" rx="1" />
  </svg>
);

export const WinterTopList: React.FC<{ state: PointsPageState }> = ({ state }) => {
  const myPlace = state.game.me?.place ?? null;
  const grand = state.event.view.top_rewards.find((t) => t.top_rank === 1);
  // An empty list means nobody has spun yet, unless the admin hid the list (size 0).
  if (state.event.view.top_list_size === 0) return null;
  return (
    <section className={card}>
      <h2 className="text-th-text font-semibold">Лучшие участники</h2>
      {grand && (
        <p className="text-xs text-th-text-3 mb-3">
          Главный приз за 1-е место в конце события — {grand.title}
        </p>
      )}
      {state.game.top.length === 0 ? (
        <p className="text-sm text-th-text-3">Пока никто не крутил колесо</p>
      ) : (
        <ol className="space-y-1.5">
          {state.game.top.map((row) =>
            row.place === 1 ? (
              <li
                key={row.place}
                className="flex justify-between items-center text-sm rounded-lg px-2 py-1.5 font-semibold bg-gradient-to-r from-red-500/25 via-fuchsia-500/10 to-transparent ring-1 ring-red-400/60 shadow-[0_0_14px_rgba(255,23,68,0.35)]"
              >
                <span className="text-th-text flex items-center gap-1.5">
                  <Crown />
                  {row.username}
                </span>
                <span className="text-red-400">{pluralize(row.points, POINT_FORMS)}</span>
              </li>
            ) : (
              <li
                key={row.place}
                className={`flex justify-between text-sm rounded-lg px-2 py-1 ${row.place === myPlace ? 'bg-th-input font-semibold' : ''}`}
              >
                <span className="text-th-text">
                  <span className="text-th-text-3 w-8 inline-block">{row.place}.</span>
                  {row.username}
                </span>
                <span className="text-th-text-3">{pluralize(row.points, POINT_FORMS)}</span>
              </li>
            ),
          )}
        </ol>
      )}
    </section>
  );
};
