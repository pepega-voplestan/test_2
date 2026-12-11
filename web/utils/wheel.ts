import type { CampaignTierDTO } from '../types';

/** Position on the progress bar, 0..1, where the top milestone is the end of the bar. */
export function progressFraction(points: number, tiers: CampaignTierDTO[]): number {
  const top = tiers.length ? tiers[tiers.length - 1].threshold : 1;
  return Math.min(Math.max(points / top, 0), 1);
}

/** Where each milestone marker sits on the bar, 0..1. */
export function milestonePositions(tiers: CampaignTierDTO[]): number[] {
  const top = tiers.length ? tiers[tiers.length - 1].threshold : 1;
  return tiers.map((t) => t.threshold / top);
}

/**
 * Secondary guard mirroring the server's Zod rule (§IV): an https link to a game page on
 * store.steampowered.com. The server stays authoritative.
 */
export function isSteamStoreAppUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' && url.hostname === 'store.steampowered.com' && /^\/app\/\d{1,10}(\/.*)?$/.test(url.pathname);
  } catch {
    return false;
  }
}

const MSK = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});

/** "17 декабря в 00:00 МСК" */
export function formatMsk(iso: string): string {
  return `${MSK.format(new Date(iso)).replace(',', ' в')} МСК`;
}

const MSK_DAY = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' });

/** "2 января" */
export function formatMskDay(iso: string): string {
  return MSK_DAY.format(new Date(iso));
}

/** Rotation (degrees, clockwise) that brings `targetAngle` on the wheel under the top pointer. */
export function landingRotation(current: number, targetAngle: number, extraTurns = 5): number {
  const base = Math.ceil(current / 360) * 360 + extraTurns * 360;
  return base + ((360 - targetAngle) % 360);
}
