/** Steam store `appdetails` access: shared by the public proxy route and the event price check (R5). */

const APPDETAILS_URL = "https://store.steampowered.com/api/appdetails";
const TIMEOUT_MS = 5000;

/** Raw appdetails JSON for one app (`{ [appId]: { success, data } }`). Throws on network or HTTP failure. */
export async function fetchAppDetails(appId, { cc, lang = "russian", filters } = {}) {
  const params = new URLSearchParams({ appids: String(appId), l: lang });
  if (cc) params.set("cc", cc);
  if (filters) params.set("filters", filters);
  const response = await fetch(`${APPDETAILS_URL}?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Steam API returned ${response.status}`);
  return response.json();
}

/**
 * Current price of a game in one store country, discounts included.
 * Never throws: any failure — including a reply in another currency than the prize's —
 * is `{ ok: false }`, so the caller saves the choice as "price not checked" instead of
 * comparing across currencies.
 * @returns {Promise<{ok: true, priceMinor: number, currency: string, name: string} | {ok: false, reason: string, name?: string}>}
 */
export async function lookupPrice(appId, { storeCountry, currency }) {
  let body;
  try {
    body = await fetchAppDetails(appId, { cc: storeCountry, filters: "price_overview,basic" });
  } catch (err) {
    return { ok: false, reason: err.name === "TimeoutError" ? "timeout" : "network" };
  }
  const entry = body?.[String(appId)];
  if (!entry?.success || !entry.data) return { ok: false, reason: "not_found" };
  const name = entry.data.name;
  const price = entry.data.price_overview;
  if (!price) return { ok: false, reason: "no_price", name };
  if (price.currency !== currency) return { ok: false, reason: "currency_mismatch", name };
  return { ok: true, priceMinor: price.final, currency: price.currency, name };
}
