import React, { useEffect, useState } from 'react';
import type { EventAward, EventPageState, EventPhase } from '../types';
import { EventRequestError, type UseEvent } from './useEvent';

/* The shell's building blocks, shared by every mechanic's page and every front end. */

export function formatMoney(minor: number, currency: string): string {
  const value = (minor / 100).toLocaleString('ru-RU', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return `${value} ${currency === 'EUR' ? '€' : currency}`;
}

/** "3 ч 12 мин": abbreviations avoid plural forms. */
export function formatWait(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  if (minutes < 1) return 'меньше минуты';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} мин`;
  return m === 0 ? `${h} ч` : `${h} ч ${m} мин`;
}

export const errorText = (err: unknown): string =>
  err instanceof EventRequestError ? err.message : 'Нет связи с сервером. Попробуйте ещё раз';

export const PHASE_LABEL: Record<EventPhase, string> = {
  active: 'Идёт',
  claiming: 'Выбор игр',
  delivering: 'Выдача призов',
};

const card = 'bg-th-feed rounded-xl p-5 mb-4';
const button =
  'px-4 py-2 text-sm font-medium text-th-text bg-th-ring/10 hover:bg-th-ring/20 rounded-lg transition-colors disabled:opacity-50';
const input =
  'flex-1 min-w-0 bg-th-ring/5 rounded-lg px-3 py-2 text-base text-th-text outline-none ring-1 ring-th-ring/10 placeholder:text-th-text-4 focus:ring-2 focus:ring-th-ring/20';

/** Re-render every `ms` (countdowns). */
export function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export const EventHeader: React.FC<{ state: EventPageState }> = ({ state }) => (
  <div className={card}>
    <div className="text-xs uppercase tracking-wide text-th-text-4 mb-1">{PHASE_LABEL[state.event.phase]}</div>
    <h1 className="text-2xl font-bold text-th-text">{state.event.title}</h1>
    {state.event.description && <p className="text-th-text-3 text-sm mt-2">{state.event.description}</p>}
  </div>
);

/** Only while active: afterwards the conditions decide nothing, and a winner may still choose a game (FR-016). */
export const EligibilityNotice: React.FC<{ state: EventPageState }> = ({ state }) => {
  if (state.eligibility.eligible || state.event.phase !== 'active') return null;
  return (
    <div className={card} role="alert">
      <div className="text-th-text font-semibold mb-2">Вы не можете участвовать</div>
      <ul className="list-disc pl-5 text-sm text-th-text-3 space-y-1">
        {state.eligibility.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </div>
  );
};

// The server also accepts the id/ form, a bare nickname and a bare SteamID64.
const STEAM_PLACEHOLDER = 'steamcommunity.com/id/ваш-ник или просто ник';

/** One Steam profile link field; errors are shown inline like the profile socials. */
const SteamLinkForm: React.FC<{ label: string; cta: string; initial?: string; onSave: (url: string) => Promise<void>; onCancel?: () => void }> = ({
  label,
  cta,
  initial = '',
  onSave,
  onCancel,
}) => {
  const [url, setUrl] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Saving the link already on file would only cost a request (and a Steam lookup for a nickname).
  const unchanged = !url.trim() || url.trim() === initial.trim();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (unchanged) return;
        setBusy(true);
        setError(null);
        try {
          await onSave(url.trim());
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-sm text-th-text-3 mb-2" htmlFor="event-steam-url">
        {label}
      </label>
      <div className="flex gap-2 flex-wrap">
        <input
          id="event-steam-url"
          className={input}
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          placeholder={STEAM_PLACEHOLDER}
          autoComplete="off"
        />
        <button className={button} disabled={busy || unchanged} type="submit">
          {cta}
        </button>
        {onCancel && (
          <button className={button} type="button" onClick={onCancel}>
            Отмена
          </button>
        )}
      </div>
      {error && <div className="mt-2 text-xs text-red-400">{error}</div>}
    </form>
  );
};

/**
 * Joining and the Steam profile (FR-016, FR-017): before joining, the link and
 * «Участвовать»; after, the link, changeable only while the event is active.
 */
export const SteamProfileSection: React.FC<{ event: UseEvent }> = ({ event }) => {
  const state = event.state!;
  const me = state.me;
  const [editing, setEditing] = useState(false);
  const active = state.event.phase === 'active';

  if (!me) {
    if (!active || !state.eligibility.eligible) return null;
    return (
      <div className={card}>
        <SteamLinkForm label="Ссылка на ваш профиль Steam, куда дарить подарок" cta="Участвовать" onSave={event.join} />
      </div>
    );
  }
  if (editing && active) {
    return (
      <div className={card}>
        <SteamLinkForm
          label="Новая ссылка на ваш профиль Steam"
          cta="Сохранить"
          initial={me.steam_url ?? ''}
          onSave={async (url) => {
            await event.changeSteamProfile(url);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </div>
    );
  }
  return (
    <div className={`${card} text-sm text-th-text-3`}>
      Подарки придут на профиль{' '}
      {me.steam_url ? (
        <a href={me.steam_url} target="_blank" rel="noreferrer" className="underline break-all">
          {me.steam_url.replace('https://', '')}
        </a>
      ) : (
        '—'
      )}
      .{' '}
      {active ? (
        <button className="underline text-th-text-4 hover:text-th-text" onClick={() => setEditing(true)}>
          Изменить
        </button>
      ) : (
        <span className="text-th-text-4">Сменить его теперь может только администрация.</span>
      )}
    </div>
  );
};

/** A Steam store link form; the server checks only that it is a store game page (FR-036). */
const StoreLinkForm: React.FC<{ cta: string; onSave: (url: string) => Promise<void> }> = ({ cta, onSave }) => {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mt-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSave(url.trim());
          setUrl('');
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex gap-2">
        <input
          className={input}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://store.steampowered.com/app/…"
          aria-label="Ссылка на игру в магазине Steam"
        />
        <button className={button} disabled={busy || !url.trim()} type="submit">
          {cta}
        </button>
      </div>
      {error && <div className="text-sm text-red-500 mt-2">{error}</div>}
    </form>
  );
};

const ChoiceLine: React.FC<{ choice: EventAward['choice'] }> = ({ choice }) => {
  if (!choice) return null;
  return (
    <div className="text-sm text-th-text-3 mt-1 break-all">
      Игра:{' '}
      <a href={choice.app_url} target="_blank" rel="noreferrer" className="underline">
        {choice.app_url.replace('https://', '')}
      </a>
    </div>
  );
};

const AWARD_STATUS: Record<EventAward['status'], string> = {
  pending_choice: 'Ждёт выбора игры',
  chosen: 'Игра выбрана',
  rejected: 'Выбор отклонён',
  delivered: 'Подарено',
  forfeited: 'Аннулирован',
};

export const AwardsSection: React.FC<{ event: UseEvent }> = ({ event }) => {
  const state = event.state!;
  if (state.awards.length === 0) return null;
  const closed = state.event.phase === 'delivering';
  return (
    <div className={card}>
      <div className="text-th-text font-semibold mb-2">Ваши призы</div>
      {state.event.phase === 'claiming' && (
        <div className="text-xs text-th-text-4 mb-3">
          Выберите игру в магазине Steam не дороже лимита. Администрация проверит цену перед подарком.
        </div>
      )}
      {closed && <div className="text-sm text-th-text-3 mb-3">Выбор игры закрыт</div>}
      <ul className="space-y-4">
        {state.awards.map((a) => (
          <li key={a.id}>
            <div className="flex justify-between gap-3 text-sm">
              <span className="text-th-text">{a.reward.title}</span>
              <span className="text-th-text-3">{AWARD_STATUS[a.status]}</span>
            </div>
            <div className="text-xs text-th-text-4">Лимит цены: {formatMoney(a.reward.cap_minor, a.currency)}</div>
            <ChoiceLine choice={a.choice} />
            {a.reason && (a.status === 'rejected' || a.status === 'forfeited') && (
              <div className="text-sm text-th-text-3 mt-1">Причина: {a.reason}</div>
            )}
            {a.can_choose && (
              <StoreLinkForm cta={a.choice ? 'Заменить' : 'Выбрать'} onSave={(url) => event.saveAwardChoice(a.id, url)} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

/** FR-058: warn against scams. */
export const SafetyNote: React.FC = () => (
  <div className="text-xs text-th-text-4 mb-4">Мы никогда не просим пароль или оплату.</div>
);
