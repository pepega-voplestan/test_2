import React, { useState } from 'react';
import type { UseEvent } from '../../useEvent';
import { AwardsSection, EligibilityNotice, errorText, EventHeader, SafetyNote, SteamProfileSection } from '../../sections';
import { canPlay, PlayStatus, ProgressSection, TopList } from './sections';
import { pluralize, POINT_FORMS } from '../../../utils/plural';

const button =
  'px-5 py-2.5 text-base font-semibold text-th-text bg-th-ring/10 hover:bg-th-ring/20 rounded-lg transition-colors disabled:opacity-50';

/** The plain page of a points event, for an event with no front end of its own (FR-009). */
const PointsPage: React.FC<{ event: UseEvent }> = ({ event }) => {
  const state = event.state!;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <>
      <EventHeader state={state} />
      <EligibilityNotice state={state} />
      <SteamProfileSection event={event} />
      {canPlay(state) && (
        <div className="mb-4">
          <button
            className={button}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setMessage(null);
              try {
                const res = await event.act();
                setMessage(`${res.result.label}: +${pluralize(res.result.points, POINT_FORMS)}`);
                await event.settle();
              } catch (err) {
                setMessage(errorText(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Сделать ход
          </button>
          {message && <div className="text-sm text-th-text-3 mt-2">{message}</div>}
        </div>
      )}
      <PlayStatus event={event} />
      <ProgressSection state={state} />
      <AwardsSection event={event} />
      <TopList state={state} />
      <SafetyNote state={state} />
    </>
  );
};

export default PointsPage;
