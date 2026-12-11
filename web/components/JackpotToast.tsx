import React, { useEffect, useState } from 'react';
import { useSSEContext } from '../context/SSEContext';

const VISIBLE_MS = 6000;

interface Jackpot {
  username: string;
  points: number;
}

/** Site-wide «Игрок … сорвал джекпот!» toast. Only logged-in users receive SSE events. */
const JackpotToast: React.FC = () => {
  const { subscribe } = useSSEContext();
  const [jackpot, setJackpot] = useState<Jackpot | null>(null);

  useEffect(
    () =>
      subscribe('campaign_jackpot', (raw) => {
        const data = raw as unknown as Jackpot;
        if (data?.username) setJackpot({ username: data.username, points: data.points });
      }),
    [subscribe]
  );

  useEffect(() => {
    if (!jackpot) return;
    const t = window.setTimeout(() => setJackpot(null), VISIBLE_MS);
    return () => window.clearTimeout(t);
  }, [jackpot]);

  if (!jackpot) return null;
  return (
    <a
      href="/wheel"
      role="status"
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] px-5 py-3 rounded-2xl bg-yellow-400 text-zinc-900 font-semibold shadow-lg no-underline"
    >
      🎉 Игрок {jackpot.username} сорвал джекпот! +{jackpot.points}
    </a>
  );
};

export default JackpotToast;
