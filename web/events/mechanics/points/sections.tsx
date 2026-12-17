import React, { useEffect } from 'react';
import type { PointsPageState } from '../../../types';
import { plural, pluralize, POINT_FORMS, ATTEMPT_FORMS } from '../../../utils/plural';
import { formatWait, useTick } from '../../sections';
import type { UseEvent } from '../../useEvent';

/* The points mechanic's sections: progress, the play countdown and the top list. */

const card = 'bg-th-feed rounded-xl p-5 mb-4';
const NEXT_PLAY_MARGIN_MS = 2_000;

/** Points, place, milestones and the distance to the next one (US1-8). */
export const ProgressSection: React.FC<{ state: PointsPageState }> = ({ state }) => {
  const me = state.game.me;
  const { milestones, top_rewards } = state.event.view;
  const points = me?.points ?? 0;
  return (
    <div className={card}>
      {me ? (
        <div className="flex items-baseline gap-4 flex-wrap mb-3">
          <div className="text-3xl font-bold text-th-text">{pluralize(points, POINT_FORMS)}</div>
          {me.place != null && <div className="text-th-text-3 text-sm">{me.place}-е место</div>}
        </div>
      ) : (
        <div className="text-th-text-3 text-sm mb-3">Вы ещё не участвуете.</div>
      )}
      {me?.next_milestone && state.event.phase === 'active' && (
        <div className="text-sm text-th-text-3 mb-3">До следующего приза: {pluralize(me.next_milestone.remaining, POINT_FORMS)}</div>
      )}
      {milestones.length > 0 && (
        <ul className="space-y-1">
          {milestones.map((m) => (
            <li key={m.min_points} className={`text-sm flex justify-between gap-3 ${points >= m.min_points ? 'text-th-text' : 'text-th-text-4'}`}>
              <span>
                {points >= m.min_points ? '✓ ' : ''}
                {pluralize(m.min_points, POINT_FORMS)}
              </span>
              <span>{m.title}</span>
            </li>
          ))}
        </ul>
      )}
      {top_rewards.map((t) => (
        <div key={t.top_rank} className="text-sm text-th-text-3 mt-2">
          {t.top_rank}-е место в конце события: {t.title}
        </div>
      ))}
    </div>
  );
};

/**
 * Today's plays while the event is active: how many are left, or how long until the next one
 * (null when not joined or not active). Re-renders every 30 s, and fetches the page again once
 * the countdown is over, so an open tab gets the new day's plays without a reload.
 */
export function usePlayClock(event: UseEvent): { playsLeft: number; waitMs: number | null } | null {
  useTick(30_000);
  const state = event.state!;
  const me = state.game.me;
  const active = me != null && state.event.phase === 'active';
  const nextPlayAt = active && me.plays_left === 0 ? me.next_play_at : null;
  const { clockOffset, refetch } = event;
  // Depends on `state` so that a fetch landing a little early (clock skew) schedules another one.
  useEffect(() => {
    if (!nextPlayAt) return;
    const wait = new Date(nextPlayAt).getTime() - (Date.now() + clockOffset);
    const id = setTimeout(refetch, Math.max(wait, 0) + NEXT_PLAY_MARGIN_MS);
    return () => clearTimeout(id);
  }, [nextPlayAt, clockOffset, refetch, state]);
  if (!active) return null;
  return { playsLeft: me.plays_left, waitMs: nextPlayAt ? new Date(nextPlayAt).getTime() - (Date.now() + clockOffset) : null };
}

/** Plays left today, or the countdown to the next one; only while the event is active. */
export const PlayStatus: React.FC<{ event: UseEvent }> = ({ event }) => {
  const clock = usePlayClock(event);
  if (!clock) return null;
  if (clock.playsLeft > 0) {
    return <div className="text-sm text-th-text-3 mb-4">Сегодня осталось: {pluralize(clock.playsLeft, ATTEMPT_FORMS)}</div>;
  }
  if (clock.waitMs != null) return <div className="text-sm text-th-text-3 mb-4">Следующая попытка через {formatWait(clock.waitMs)}</div>;
  return null;
};

export const TopList: React.FC<{ state: PointsPageState }> = ({ state }) => {
  if (state.event.view.top_list_size === 0 || state.game.top.length === 0) return null;
  return (
    <div className={card}>
      <div className="text-th-text font-semibold mb-2">Лучшие участники</div>
      <ol className="space-y-1">
        {state.game.top.map((row) => (
          <li key={row.place} className="flex justify-between text-sm text-th-text-3">
            <span>
              {row.place}. {row.username}
            </span>
            <span>
              {row.points} {plural(row.points, POINT_FORMS)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
};

/** Can the viewer play now? The server decides; this only hides the control. */
export const canPlay = (state: PointsPageState) =>
  state.event.phase === 'active' && state.eligibility.eligible && state.game.me != null && state.game.me.plays_left > 0;
