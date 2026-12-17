/**
 * Resolving a Steam nickname (the id/ part of a profile link) to its SteamID64, from the public
 * XML profile — no API key, the same page the profile editor reads. Called before the join or
 * link-change transaction, never inside it: it is a network request.
 */
import { EventError } from "./errors.js";

const RESOLVE_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 700;

export const STEAM_NOT_FOUND = "Профиль Steam с таким ником не найден — проверьте ссылку";
export const STEAM_UNAVAILABLE = "Steam не ответил. Попробуйте ещё раз или вставьте ссылку вида steamcommunity.com/profiles/7656119…";

/**
 * @param {{ steam_id: string } | { vanity: string }} steam - the parsed steamProfileBodySchema
 * @returns {Promise<{ steam_id: string }>}
 */
export async function resolveSteamProfile(steam) {
  if (steam.steam_id) return { steam_id: steam.steam_id };
  let text;
  try {
    text = await fetchProfileXml(steam.vanity);
  } catch (err) {
    console.warn(`[Events] Steam nickname lookup failed for "${steam.vanity}": ${err.message}${err.cause ? ` (${err.cause.code ?? err.cause.message})` : ""}`);
    // 503, not 502: Cloudflare in front of the site replaces an origin 502 with its own page, and
    // the player would lose this message.
    throw new EventError(503, STEAM_UNAVAILABLE, { field: "steam_url" });
  }
  const id = text.match(/<steamID64>(7656119\d{10})<\/steamID64>/)?.[1];
  // An unknown nickname answers 200 with <error>…</error> instead of a profile.
  if (!id) throw new EventError(400, STEAM_NOT_FOUND, { field: "steam_url" });
  return { steam_id: id };
}

/** The public profile XML; a timeout, network error, 429 or 5xx is tried once more, after a pause. */
async function fetchProfileXml(vanity) {
  const url = `https://steamcommunity.com/id/${encodeURIComponent(vanity)}/?xml=1`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS) });
      if (res.ok) return await res.text();
      const err = new Error(`HTTP ${res.status}`);
      err.retryable = res.status === 429 || res.status >= 500;
      throw err;
    } catch (err) {
      if (attempt > 1 || err.retryable === false) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}
