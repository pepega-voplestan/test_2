/** The `steam_gift` prize kind: a Steam game gifted by hand to the recorded profile (FR-028, FR-036). */
import { z } from "zod";
import { parseSteamStoreUrl } from "../../helpers/steam-store-url.js";
import { lookupPrice } from "../../helpers/steam.js";

export const metaSchema = z.object({
  store_country: z.string().regex(/^[a-z]{2}$/, { message: "Страна магазина: две строчные латинские буквы, например nl" }).default("nl"),
}).strict();

export const joinDataSchema = z.object({
  steam: z.object({ url: z.string().url() }).strict(),
}).strict();

export const choiceSchema = z.object({
  app_id: z.number().int().positive(),
  app_url: z.string().url(),
  app_name: z.string().nullable().optional(),
  price_minor: z.number().int().nonnegative().nullable().optional(),
  price_currency: z.string().nullable().optional(),
  price_checked_at: z.string().nullable().optional(),
  price_unchecked: z.boolean().optional(),
}).strict();

export const formatMoney = (minor, currency) =>
  `${(minor / 100).toLocaleString("ru-RU", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })} ${currency === "EUR" ? "€" : currency}`;

/**
 * Validate a store link against one prize's cap. A failed lookup still saves the
 * choice, marked price_unchecked, for the admin to check (spec Q16).
 * @returns {Promise<{ok: true, choice: object} | {ok: false, status: number, error: string}>}
 */
export async function validateChoice({ app_url }, prize, now = new Date()) {
  const parsed = parseSteamStoreUrl(app_url);
  if (!parsed) return { ok: false, status: 400, error: "Нужна ссылка на страницу игры в магазине Steam" };
  const meta = metaSchema.parse(prize.meta ?? {});
  const price = await lookupPrice(parsed.appId, { storeCountry: meta.store_country, currency: prize.currency });
  if (!price.ok) {
    return {
      ok: true,
      choice: { app_id: parsed.appId, app_url: parsed.canonicalUrl, app_name: price.name ?? null, price_minor: null, price_currency: null, price_checked_at: null, price_unchecked: true },
    };
  }
  if (price.priceMinor > prize.price_cap_minor) {
    return { ok: false, status: 422, error: `Игра стоит ${formatMoney(price.priceMinor, price.currency)}, лимит — ${formatMoney(prize.price_cap_minor, prize.currency)}` };
  }
  return {
    ok: true,
    choice: { app_id: parsed.appId, app_url: parsed.canonicalUrl, app_name: price.name, price_minor: price.priceMinor, price_currency: price.currency, price_checked_at: now.toISOString(), price_unchecked: false },
  };
}

export default { metaSchema, joinDataSchema, choiceSchema, validateChoice, formatMoney };
