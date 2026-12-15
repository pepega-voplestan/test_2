import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventActResult, EventPageState } from '../types';

export class EventRequestError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new EventRequestError(res.status, typeof data.error === 'string' ? data.error : 'Не удалось выполнить запрос', data);
  return data as T;
}

/**
 * The event page state, straight from the server. Not optimistic: an action's result is
 * decided and recorded by the server, so the UI changes only from responses (FR-023).
 */
export function useEvent(slug: string) {
  const [state, setState] = useState<EventPageState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // server_now − local now; used only for countdowns, never to decide anything.
  const [clockOffset, setClockOffset] = useState(0);
  // One key per press, kept for retries of that same press so a lost response replays (R4).
  const pendingKey = useRef<string | null>(null);
  const base = `/api/v1/events/${encodeURIComponent(slug)}`;

  const refetch = useCallback(async () => {
    try {
      const data = await call<EventPageState>('GET', base);
      setState(data);
      setNotFound(false);
      setLoadError(null);
      setClockOffset(new Date(data.server_now).getTime() - Date.now());
    } catch (err) {
      if (err instanceof EventRequestError && err.status === 404) setNotFound(true);
      else setLoadError('Не удалось загрузить событие');
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    setLoading(true);
    refetch();
  }, [refetch]);

  const guard = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (err) {
        if (err instanceof EventRequestError && (err.status === 410 || err.status === 404)) refetch();
        throw err;
      }
    },
    [refetch],
  );

  const act = useCallback(
    () =>
      guard(async () => {
        if (!pendingKey.current) pendingKey.current = crypto.randomUUID();
        try {
          const result = await call<EventActResult>('POST', `${base}/act`, { idempotency_key: pendingKey.current, input: {} });
          pendingKey.current = null;
          // State is not updated here: the front end shows the points only after its
          // animation lands, by calling settle().
          return result;
        } catch (err) {
          // A refusal is final for this press; only a network failure keeps the key for a retry.
          if (err instanceof EventRequestError) pendingKey.current = null;
          throw err;
        }
      }),
    [base, guard],
  );

  /** Refresh place, top list and awards once a front end has finished showing a result. */
  const settle = useCallback(() => refetch(), [refetch]);

  /** «Участвовать»: the Steam profile is the one thing a user gives to join (FR-016). */
  const join = useCallback((steamUrl: string) => guard(async () => {
    await call('POST', `${base}/join`, { steam_url: steamUrl });
    await refetch();
  }), [base, guard, refetch]);

  /** While the event is active; after that only the administration can change it. */
  const changeSteamProfile = useCallback((steamUrl: string) => guard(async () => {
    await call('PUT', `${base}/steam-profile`, { steam_url: steamUrl });
    await refetch();
  }), [base, guard, refetch]);

  const saveAwardChoice = useCallback((awardId: string, appUrl: string) => guard(async () => {
    await call('PUT', `${base}/awards/${encodeURIComponent(awardId)}/choice`, { app_url: appUrl });
    await refetch();
  }), [base, guard, refetch]);

  return { state, loading, notFound, loadError, clockOffset, refetch, act, settle, join, changeSteamProfile, saveAwardChoice };
}

export type UseEvent = ReturnType<typeof useEvent>;
