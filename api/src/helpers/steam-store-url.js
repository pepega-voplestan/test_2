const STORE_HOST = "store.steampowered.com";

/**
 * Parse a Steam store game link into its app id. Exact host only, never fetched:
 * the server only ever calls appdetails by id (FR-036, R6).
 * @returns {{ appId: number, canonicalUrl: string } | null}
 */
export function parseSteamStoreUrl(input) {
  if (typeof input !== "string") return null;
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hostname.toLowerCase() !== STORE_HOST) return null;
  if (url.username || url.password || url.port) return null;
  const match = url.pathname.match(/^\/app\/(\d{1,10})(?:\/.*)?$/);
  if (!match) return null;
  const appId = Number(match[1]);
  if (!Number.isSafeInteger(appId) || appId <= 0) return null;
  return { appId, canonicalUrl: `https://${STORE_HOST}/app/${appId}/` };
}
