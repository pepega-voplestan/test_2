/**
 * Resolving a Steam nickname (the id/ part of a profile link) to its SteamID64. With
 * STEAM_API_KEY set, Steam's Web API (ISteamUser/ResolveVanityURL) answers first; the public XML
 * profile, which needs no key but is less dependable from datacenter IPs, is the fallback.
 * Called before the join or link-change transaction, never inside it: it is a network request.
 */
import { EventError } from "./errors.js";
import { createLogger } from "../logger.js";

const log = createLogger("events");

const RESOLVE_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 700;
// ResolveVanityURL's "no match" code.
const NO_MATCH = 42;

export const STEAM_NOT_FOUND = "Профиль Steam с таким ником не найден — проверьте ссылку";
export const STEAM_UNAVAILABLE = "Steam не ответил. Попробуйте ещё раз или вставьте ссылку вида steamcommunity.com/profiles/7656119…";

/**
 * @param {{ steam_id: string } | { vanity: string }} steam - the parsed steamProfileBodySchema
 * @returns {Promise<{ steam_id: string }>}
 */
export async function resolveSteamProfile(steam) {
  if (steam.steam_id) return { steam_id: steam.steam_id };
  const key = process.env.STEAM_API_KEY;
  if (key) {
    try {
      const id = await resolveWithWebApi(steam.vanity, key);
      if (!id) throw new EventError(400, STEAM_NOT_FOUND, { field: "steam_url" });
      return { steam_id: id };
    } catch (err) {
      if (err instanceof EventError) throw err;
      logFailure("Web API", steam.vanity, err);
    }
  }
  let text;
  try {
    text = await fetchProfileXml(steam.vanity);
  } catch (err) {
    logFailure("XML profile", steam.vanity, err);
    // 503, not 502: Cloudflare in front of the site replaces an origin 502 with its own page, and
    // the player would lose this message.
    throw new EventError(503, STEAM_UNAVAILABLE, { field: "steam_url" });
  }
  const id = text.match(/<steamID64>(7656119\d{10})<\/steamID64>/)?.[1];
  // An unknown nickname answers 200 with <error>…</error> instead of a profile.
  if (!id) throw new EventError(400, STEAM_NOT_FOUND, { field: "steam_url" });
  return { steam_id: id };
}

/** The SteamID64 for a nickname, or null when Steam has no such nickname; throws when Steam does not answer. */
async function resolveWithWebApi(vanity, key) {
  const url = `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?key=${encodeURIComponent(key)}&vanityurl=${encodeURIComponent(vanity)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS) });
  // A bad key is 403 too: the XML fallback still serves, and the log says why.
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { response } = await res.json();
  if (response?.success === 1 && /^7656119\d{10}$/.test(response.steamid ?? "")) return response.steamid;
  if (response?.success === NO_MATCH) return null;
  throw new Error(`unexpected answer ${JSON.stringify(response)}`);
}

// The message only: the Web API URL carries the key.
function logFailure(source, vanity, err) {
  log.info({ source, vanity, cause: `${err.message}${err.cause ? ` (${err.cause.code ?? err.cause.message})` : ""}` }, "steam nickname lookup failed");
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
