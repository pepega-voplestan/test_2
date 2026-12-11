import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { navigateTo } from '../hooks/useRoute';
import type { CampaignDTO, CampaignIneligibleReason, CampaignMe, CampaignPlayResult, LeaderboardEntry } from '../types';
import { pluralPoints } from '../utils/plural';
import { formatMsk, formatMskDay } from '../utils/wheel';
import WheelSpinner from './WheelSpinner';
import WheelProgress from './WheelProgress';
import WheelClaimForm from './WheelClaimForm';
import WheelLeaderboard from './WheelLeaderboard';

// The winter video sits behind the page text, so text over it gets its own dark plate.
const OVER_BACKDROP = 'inline-block rounded-lg bg-black/55 backdrop-blur-sm px-3 py-1 text-sky-50';

const INELIGIBLE: Record<CampaignIneligibleReason, string> = {
  registered_after_cutoff: 'Участвуют аккаунты, зарегистрированные до 1 декабря 2026 года.',
  no_shout_before_cutoff: 'Участвуют аккаунты, у которых есть хотя бы один вопль, опубликованный до 1 декабря 2026 года.',
  banned: 'Заблокированные аккаунты не участвуют в «Зимнем колесе».',
  no_steam_link: 'Добавьте ссылку на свой профиль Steam в профиль на Воплях — на неё придёт подарок.',
  steam_account_taken: 'Этот аккаунт Steam уже участвует в «Зимнем колесе» под другим пользователем.',
};

/** playEndsAt is the exclusive midnight after the last play day. */
const lastPlayDay = (playEndsAt: string) => new Date(new Date(playEndsAt).getTime() - 1).toISOString();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('Не удалось загрузить колесо');
  return res.json();
}

const WheelPage: React.FC = () => {
  const { user, loading: authLoading, openModal } = useAuth();
  const [campaign, setCampaign] = useState<CampaignDTO | null | undefined>(undefined);
  const [me, setMe] = useState<CampaignMe | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);

  const loadPersonal = useCallback(async (slug: string) => {
    const base = `/api/v1/campaigns/${slug}`;
    const [mine, board] = await Promise.all([
      getJson<CampaignMe>(`${base}/me`),
      getJson<{ leaderboard: LeaderboardEntry[] }>(`${base}/leaderboard`),
    ]);
    setMe(mine);
    setLeaderboard(board.leaderboard);
  }, []);

  const load = useCallback(async () => {
    try {
      const { campaign: current } = await getJson<{ campaign: CampaignDTO | null }>('/api/v1/campaigns/current');
      setCampaign(current);
      if (current) await loadPersonal(current.slug);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить колесо');
    }
  }, [loadPersonal]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigateTo('/');
      openModal();
      return;
    }
    load();
  }, [authLoading, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function play(): Promise<CampaignPlayResult> {
    const res = await fetch(`/api/v1/campaigns/${campaign!.slug}/play`, { method: 'POST', credentials: 'include' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Не удалось крутануть колесо');
    return data as CampaignPlayResult;
  }

  function handleSettled(result: CampaignPlayResult) {
    const parts = [`+${pluralPoints(result.points)}`];
    if (result.isJackpot) parts.unshift(`${result.label}!`);
    if (result.unlockedTier) parts.push(`Вы открыли подарок до ${result.unlockedTier.capEur} €`);
    setAnnouncement(parts.join(' · '));
    if (campaign) loadPersonal(campaign.slug).catch(() => {});
  }

  if (!user || authLoading) return null;
  if (error) return <p className="text-center text-red-500 py-10">{error}</p>;
  if (campaign === undefined || (campaign && !me)) return <p className="text-center text-th-text-3 py-10">Загрузка…</p>;
  if (!campaign || !me) return <p className="text-center text-th-text-3 py-10">Сейчас «Зимнее колесо» не проводится</p>;

  const eligible = me.eligibility.eligible;
  const reason = me.eligibility.eligible ? null : me.eligibility.reason;
  const canPlay = eligible && campaign.phase === 'playing' && !me.playedToday;

  return (
    <>
    <div className="relative z-10 space-y-4">
      <header className="text-center">
        <h1 className="text-3xl font-bold bg-gradient-to-r from-sky-300 via-cyan-100 to-indigo-300 bg-clip-text text-transparent">Зимнее колесо</h1>
        <p className={`text-sm mt-2 ${OVER_BACKDROP}`}>
          Крутите колесо раз в день до {formatMskDay(lastPlayDay(campaign.playEndsAt))}, копите очки и получите игру из своего списка желаемого в Steam.
        </p>
      </header>

      {campaign.phase === 'before' && (
        <p className="text-center"><span className={OVER_BACKDROP}>Колесо откроется {formatMsk(campaign.playStartsAt)}</span></p>
      )}
      {campaign.phase === 'locked' && (
        <p className="text-center"><span className={OVER_BACKDROP}>Вращения закончились. Уровни зафиксированы — подарки отправляются до {formatMsk(campaign.saleEndsAt)}.</span></p>
      )}
      {campaign.phase === 'closed' && (
        <p className="text-center"><span className={OVER_BACKDROP}>«Зимнее колесо» завершено. Спасибо за участие!</span></p>
      )}

      {reason && (
        <div className="bg-th-card rounded-2xl p-4 border border-yellow-500/50 text-sm text-th-text">{INELIGIBLE[reason]}</div>
      )}

      {campaign.phase !== 'closed' && (
        <div className="wheel-card neon-frame neon-winter bg-th-card rounded-2xl p-6 flex flex-col items-center gap-3 mx-2 my-3">
          <div className="wheel-snow" aria-hidden="true" />
          <WheelSpinner segments={campaign.outcomes} disabled={!canPlay} onSpin={play} onSettled={handleSettled} />
          {announcement && <p className="text-th-text font-semibold text-center">{announcement}</p>}
          {eligible && campaign.phase === 'playing' && me.playedToday && (
            <p className="text-sm text-th-text-3">
              {me.nextPlayAt ? 'Следующее вращение — завтра в 00:00 МСК' : 'Это было последнее вращение — дальше подведём итоги'}
            </p>
          )}
        </div>
      )}

      <WheelProgress points={me.points} tiers={campaign.tiers} nextTier={me.nextTier} />

      {(eligible || me.claim) && (
        <WheelClaimForm
          key={me.claim?.status ?? 'none'}
          slug={campaign.slug}
          claim={eligible ? me.claim : me.claim && { ...me.claim, canEditGame: false }}
          currentCapEur={eligible ? me.currentTier?.capEur ?? null : null}
          canCreate={eligible && campaign.phase === 'playing' && !!me.currentTier}
          choiceDeadlineAt={campaign.choiceDeadlineAt}
          repickDeadlineAt={campaign.repickDeadlineAt}
          onSaved={(saved) => setMe((m) => (m ? { ...m, claim: saved } : m))}
        />
      )}

      <WheelLeaderboard entries={leaderboard} myUsername={user.name} grandPrizeCapEur={campaign.grandPrizeCapEur} />

      <footer className="text-xs text-th-text-3 text-center space-y-1">
        {campaign.giftingSteamUrl && (
          <p>
            Подарки отправляет только{' '}
            <a href={campaign.giftingSteamUrl} target="_blank" rel="noopener noreferrer" className="text-blue-500 hover:underline">
              официальный профиль Воплей в Steam
            </a>
            .
          </p>
        )}
        <p>Мы никогда не просим пароль или оплату.</p>
        <p>Если у вас нет ПК и только консоль, а вы что-то выиграли — напишите администрации, решим индивидуально.</p>
        {me.pendingSteamChange && <p>Смена ссылки на Steam ждёт подтверждения администратора — до этого подарок уйдёт на прежний профиль.</p>}
      </footer>
    </div>
    </>
  );
};

export default WheelPage;
