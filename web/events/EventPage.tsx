import React, { Suspense, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useEvent } from './useEvent';
import { frontends } from './frontends';
import { mechanicPages } from './mechanics';
import EventNotFound from './EventNotFound';

const Loading: React.FC = () => <div className="text-th-text-4 text-center py-10">Загрузка…</div>;

/** Shown when the server names a front end (or mechanic) this build does not have, or one of another mechanic (FR-009). */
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
  const { frontend: name, mechanic } = event.state.event;
  if (!name) {
    const Page = mechanicPages[mechanic];
    return Page ? <Page event={event} /> : <FrontendMissing name={mechanic} />;
  }
  const entry = frontends[name];
  if (!entry || entry.mechanic !== mechanic) return <FrontendMissing name={name} />;
  const Frontend = entry.component;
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
