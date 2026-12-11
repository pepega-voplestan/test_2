import { useEffect, useState } from 'react';

const cache = new Map<string, Promise<boolean>>();

/** Whether the logged-in user should see the wheel link. Fetched once per user; guests never ask. */
export function useWheelAvailable(userId: string | null | undefined): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!userId) {
      setAvailable(false);
      return;
    }
    let cancelled = false;
    if (!cache.has(userId)) {
      cache.set(
        userId,
        fetch('/api/v1/campaigns/current', { credentials: 'include' })
          .then((res) => (res.ok ? res.json() : { campaign: null }))
          .then((data) => !!data?.campaign && data.campaign.phase !== 'closed')
          .catch(() => false)
      );
    }
    cache.get(userId)!.then((ok) => {
      if (!cancelled) setAvailable(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return available;
}
