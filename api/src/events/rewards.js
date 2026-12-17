/**
 * Rewards and awards, shell side. Every reward is a Steam game the admin gifts by hand,
 * capped in EUR; the system never checks a price (FR-037). A mechanic's reward entries
 * extend `rewardBaseSchema` with their own criterion.
 */
import { z } from "zod";
import { parseSteamStoreUrl } from "../helpers/steam-store-url.js";
import { canChoose } from "./award-transitions.js";

export const EVENT_CURRENCY = "EUR";

export const rewardBaseSchema = z.object({
  title: z.string().trim().min(1, { message: "Укажите название награды" }).max(120, { message: "Название награды: до 120 символов" }),
  cap_minor: z.number({ invalid_type_error: "Лимит цены — число" }).int({ message: "Лимит цены — в центах, целое число" })
    .min(1, { message: "Лимит цены — больше нуля" }).max(10_000_000, { message: "Слишком большой лимит цены" }),
});

/** A Steam store link → the award's choice. Nothing is fetched (FR-036); null when it is not a store game page. */
export function choiceFromStoreLink(link) {
  const parsed = parseSteamStoreUrl(link);
  return parsed ? { app_id: parsed.appId, app_url: parsed.canonicalUrl } : null;
}

export const formatMoney = (minor) =>
  `${(minor / 100).toLocaleString("ru-RU", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })} €`;

/** Admins usually name a reward by its cap («… до 5 €»); repeat the cap only when the title does not. */
export function rewardLabel(reward) {
  const cap = formatMoney(reward.cap_minor);
  return reward.title.includes(cap) ? reward.title : `${reward.title} (до ${cap})`;
}

export function awardDto(award, phase) {
  return {
    id: award.id,
    status: award.status,
    reward: award.reward,
    currency: EVENT_CURRENCY,
    choice: award.choice ?? null,
    reason: award.reason ?? null,
    delivered_at: award.delivered_at ? award.delivered_at.toISOString() : null,
    can_choose: canChoose(award.status, phase),
  };
}
