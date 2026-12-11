const TIMEOUT_MS = 5000;

/**
 * A Steam app's name and current price in the EUR store (cc=de), looked up by its numeric id only:
 * the URL a user typed is never fetched. Returns { name, cents, currency } — cents/currency are null
 * for a free or unpriced app — or null when the app or Steam is unavailable.
 */
export async function fetchSteamAppEur(appId) {
  if (!Number.isInteger(appId) || appId <= 0) return null;
  try {
    const res = await fetch(
      `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=de&filters=basic,price_overview`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) }
    );
    if (!res.ok) return null;
    const data = (await res.json())?.[appId]?.data;
    if (!data || typeof data.name !== "string") return null;
    const price = data.price_overview;
    const priced = price && Number.isInteger(price.final) && typeof price.currency === "string";
    return { name: data.name, cents: priced ? price.final : null, currency: priced ? price.currency : null };
  } catch {
    return null;
  }
}

/**
 * Stores an app's name and EUR price on a claim. Written only while the claim still holds that app,
 * so a slow lookup cannot overwrite a newer choice. Returns the app info, or null when Steam had none.
 */
export async function storeClaimApp(prisma, claimId, appId) {
  const app = await fetchSteamAppEur(appId);
  if (!app) return null;
  await prisma.campaignClaim.updateMany({
    where: { id: claimId, steam_app_id: appId },
    data: { steam_app_name: app.name, price_cents: app.cents, price_currency: app.currency, price_checked_at: new Date() },
  });
  return app;
}
