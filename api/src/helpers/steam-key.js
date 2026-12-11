const PROFILE_PATH = /^\/(id|profiles)\/([^/]+)\/?$/;
const STEAM_ID64 = /^\d{17}$/;
const RESOLVE_TIMEOUT = 5000;

/** `profiles/<id>` or lower-cased `id/<vanity>`; null if not a Steam profile URL. */
export function normalizeSteamPath(urlStr) {
  let url;
  try {
    url = new URL(urlStr);
  } catch {
    return null;
  }
  const match = url.pathname.match(PROFILE_PATH);
  if (!match) return null;
  return match[1] === "profiles" ? `profiles/${match[2]}` : `id/${match[2].toLowerCase()}`;
}

/**
 * Canonical identity of a Steam account for "one participant per Steam account".
 * Must be the steamID64: a vanity /id/ link and a /profiles/ link can name the same account.
 * Deliberately not `resolveSteamDisplay` from socials.js, which returns <steamID> — the
 * persona name, which is neither unique nor stable.
 */
export async function resolveSteamKey(urlStr) {
  const path = normalizeSteamPath(urlStr);
  if (!path) return null;
  const [kind, value] = path.split("/");
  if (kind === "profiles" && STEAM_ID64.test(value)) return value;

  try {
    const res = await fetch(`https://steamcommunity.com/${path}/?xml=1`, {
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT),
    });
    if (res.ok) {
      const match = (await res.text()).match(/<steamID64>(\d{17})<\/steamID64>/);
      if (match) return match[1];
    }
  } catch {
    // Steam unreachable: fall back to the normalized path below.
  }
  return path;
}
