import React, { useState } from 'react';
import type { CampaignClaimDTO } from '../types';
import { isSteamStoreAppUrl, formatMsk } from '../utils/wheel';

interface Props {
  slug: string;
  claim: CampaignClaimDTO | null;
  /** The tier the user has reached now (before the lock the claim follows current points). */
  currentCapEur: number | null;
  canCreate: boolean;
  choiceDeadlineAt: string;
  repickDeadlineAt: string;
  onSaved: (claim: CampaignClaimDTO) => void;
}

const STATUS_TEXT: Record<CampaignClaimDTO['status'], string> = {
  open: 'Игра выбрана — её можно поменять до срока ниже.',
  locked: 'Уровень зафиксирован. Подарок скоро отправят в Steam.',
  sent_back: 'Администратор попросил выбрать другую игру — причина ниже.',
  delivered: 'Подарок отправлен в Steam — проверьте входящие подарки.',
  forfeited: 'Подарок не был вручён до конца распродажи и сгорел.',
};

const WheelClaimForm: React.FC<Props> = ({ slug, claim, currentCapEur, canCreate, choiceDeadlineAt, repickDeadlineAt, onSaved }) => {
  const [url, setUrl] = useState(claim?.steamAppUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const capEur = claim?.tierCapEur ?? currentCapEur;
  const editable = claim ? claim.canEditGame : canCreate;
  if (!claim && !capEur) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!isSteamStoreAppUrl(url)) {
      setError('Нужна ссылка на страницу игры в магазине Steam');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/campaigns/${slug}/claim`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ steamAppUrl: url.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Не удалось сохранить игру');
      onSaved(data.claim);
      setUrl(data.claim.steamAppUrl ?? url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить игру');
    } finally {
      setSaving(false);
    }
  }

  const deadline = claim?.status === 'sent_back' ? repickDeadlineAt : choiceDeadlineAt;

  return (
    <section className="bg-th-card rounded-2xl p-4 border border-th-border-2">
      <h2 className="text-th-text font-semibold">
        {claim?.isGrandPrize ? `Главный приз: любая игра до ${capEur} €` : `Вы открыли подарок до ${capEur} €`}
      </h2>
      <p className="text-sm text-th-text-3 mt-1">
        {claim ? STATUS_TEXT[claim.status] : 'Выберите игру из своего списка желаемого в Steam.'}
      </p>
      {claim?.reason && claim.status === 'sent_back' && (
        <p className="text-sm text-red-500 mt-2">Причина: {claim.reason}</p>
      )}

      {editable && (
        <form onSubmit={submit} className="mt-3 flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://store.steampowered.com/app/…"
            className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-th-input text-th-text text-sm outline-none focus:ring-2 focus:ring-blue-500"
            aria-label="Ссылка на игру в магазине Steam"
          />
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-500 text-white text-sm font-semibold hover:from-sky-400 hover:to-indigo-400 disabled:opacity-50"
          >
            {saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </form>
      )}
      {editable && (
        <p className="text-xs text-th-text-3 mt-2">
          Цена игры в евро-регионе Steam на момент отправки — не больше {capEur} €. Выбрать можно до {formatMsk(deadline)}.
        </p>
      )}
      {!editable && claim?.steamAppUrl && (
        <a href={claim.steamAppUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-500 hover:underline mt-2 inline-block">
          Выбранная игра в Steam
        </a>
      )}
      {error && <p className="text-sm text-red-500 mt-2">{error}</p>}
    </section>
  );
};

export default WheelClaimForm;
