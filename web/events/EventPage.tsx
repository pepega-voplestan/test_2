import React, { Suspense, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useEvent, type UseEvent } from './useEvent';
import { frontends } from './frontends';
import EventNotFound from './EventNotFound';
import {
  ActionStatus,
  AwardsSection,
  EligibilityNotice,
  errorText,
  EventHeader,
  ProgressSection,
  SafetyNote,
  SteamProfileSection,
  TopList,
} from './sections';
import { pluralize, POINT_FORMS } from '../utils/plural';

const button =
  'px-5 py-2.5 text-base font-semibold text-th-text bg-th-ring/10 hover:bg-th-ring/20 rounded-lg transition-colors disabled:opacity-50';

/** The generic event page: every event without its own front end (FR-009). */
export const GenericEventPage: React.FC<{ event: UseEvent }> = ({ event }) => {
  const state = event.state!;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const me = state.me;
  const canAct = state.event.phase === 'active' && state.eligibility.eligible && me != null && me.actions_left > 0;

  return (
    <>
      <EventHeader state={state} />
      <EligibilityNotice state={state} />
      <SteamProfileSection event={event} />
      {canAct && (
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
      <ActionStatus event={event} />
      <ProgressSection state={state} />
      <AwardsSection event={event} />
      <TopList state={state} />
      <SafetyNote state={state} />
    </>
  );
};

const Loading: React.FC = () => <div className="text-th-text-4 text-center py-10">Загрузка…</div>;

/** Shown when the server names a front end this build does not have (FR-009). */
const FrontendMissing: React.FC<{ name: string }> = ({ name }) => {
  useEffect(() => {
    console.error(`[Events] Unknown frontend "${name}"; check web/events/frontends.ts`);
  }, [name]);
  return (
    <div className="bg-th-feed rounded-xl p-8 text-center">
      <div className="text-th-text text-lg font-semibold mb-2">Оформление события не найдено</div>
      <div className="text-th-text-4 text-sm">Попробуйте обновить страницу позже.</div>
    </div>
  );
};

/** One event by slug: loading, not found, then the front end named by the event. */
const EventBySlug: React.FC<{ slug: string }> = ({ slug }) => {
  const event = useEvent(slug);
  if (event.loading) return <Loading />;
  if (event.notFound) return <EventNotFound />;
  if (!event.state) return <div className="text-th-text-4 text-center py-10">{event.loadError}</div>;
  const name = event.state.event.frontend;
  if (!name) return <GenericEventPage event={event} />;
  const Frontend = frontends[name];
  if (!Frontend) return <FrontendMissing name={name} />;
  return (
    <Suspense fallback={<Loading />}>
      <Frontend event={event} />
    </Suspense>
  );
};

const LoginPrompt: React.FC = () => {
  const { openModal } = useAuth();
  return (
    <div className="bg-th-feed rounded-xl p-8 text-center">
      <div className="text-th-text text-lg font-semibold mb-2">Войдите, чтобы участвовать</div>
      <button
        className="px-4 py-2 text-sm font-medium text-th-text bg-th-ring/10 hover:bg-th-ring/20 rounded-lg transition-colors"
        onClick={() => openModal()}
      >
        Войти
      </button>
    </div>
  );
};

/**
 * Route entry for `/events/:slug` and `/:slug`. A guest gets the login prompt for any
 * such path, known or not, so a guest learns nothing about which events exist (FR-010).
 */
const EventPage: React.FC<{ slug: string }> = ({ slug }) => {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <LoginPrompt />;
  return <EventBySlug slug={slug} />;
};

export default EventPage;
