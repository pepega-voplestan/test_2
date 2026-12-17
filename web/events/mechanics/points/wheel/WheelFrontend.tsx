import React, { useRef, useState } from 'react';
import type { FrontendProps } from '../../../frontends';
import WheelSpinner, { type WheelCenter, type WheelHandle } from './WheelSpinner';
import WinterBackdrop from './WinterBackdrop';
import { WinterHeader, WinterProgress, WinterTopList } from './winterSections';
import { AwardsSection, EligibilityNotice, errorText, formatWait, SafetyNote, SteamProfileSection } from '../../../sections';
import { canPlay, usePlayClock } from '../sections';
import type { PointsPageState } from '../../../../types';
import { ATTEMPT_FORMS, plural, pluralize, POINT_FORMS } from '../../../../utils/plural';

/** The wheel: the `winter-wheel` front end for the points mechanic. */
const WheelFrontend: React.FC<FrontendProps> = ({ event }) => {
  // The registry only routes points events here.
  const state = event.state as PointsPageState;
  const wheel = useRef<WheelHandle>(null);
  const [spinning, setSpinning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const canSpin = canPlay(state);
  // The hub shows today's spins left; the wait for the next one is a line under the button.
  const clock = usePlayClock(event);
  const center: WheelCenter | null = clock && { value: String(clock.playsLeft), caption: plural(clock.playsLeft, ATTEMPT_FORMS) };

  const spin = async () => {
    setSpinning(true);
    setMessage(null);
    wheel.current?.start();
    try {
      const res = await event.act();
      await wheel.current?.settle(res.result.outcome_index);
      setMessage(
        res.result.points > 0
          ? `${res.result.jackpot ? `${res.result.label}! ` : ''}+${pluralize(res.result.points, POINT_FORMS)}`
          : 'В этот раз без очков',
      );
      await event.settle();
    } catch (err) {
      wheel.current?.stop();
      setMessage(errorText(err));
    } finally {
      setSpinning(false);
    }
  };

  return (
    <div className="relative z-10">
      <WinterBackdrop />
      <WinterHeader state={state} />
      <EligibilityNotice state={state} />
      <SteamProfileSection event={event} />
      <div className="wheel-card neon-frame neon-winter bg-th-card rounded-2xl p-6 flex flex-col items-center gap-3 mx-2 my-3 mb-6 text-center">
        <div className="wheel-snow" aria-hidden="true" />
        <WheelSpinner ref={wheel} outcomes={state.event.view.outcomes} center={center} />
        {canSpin && (
          <button
            className="px-6 py-2.5 rounded-full font-semibold text-white bg-gradient-to-r from-sky-500 to-indigo-500 shadow-[0_0_18px_rgba(56,189,248,0.45)] hover:from-sky-400 hover:to-indigo-400 disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed transition-all"
            disabled={spinning}
            onClick={spin}
          >
            {spinning ? 'Крутится…' : 'Крутить колесо'}
          </button>
        )}
        {message && (
          <div className="text-th-text font-semibold" role="status">
            {message}
          </div>
        )}
        {clock?.playsLeft === 0 && clock.waitMs != null && (
          <div className="text-sm text-th-text-3">Следующая попытка через {formatWait(clock.waitMs)}</div>
        )}
      </div>
      <WinterProgress state={state} />
      <AwardsSection event={event} />
      <WinterTopList state={state} />
      <SafetyNote />
    </div>
  );
};

export default WheelFrontend;
