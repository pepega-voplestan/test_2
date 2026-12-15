/**
 * The points mechanic (FR-021 to FR-027). A front end (the wheel, later
 * scratch cards or dice) only draws what `publicView` returns; the server alone picks
 * the result. No transactions, SSE or HTTP here: the participation service owns those.
 */
import crypto from "crypto";
import { z } from "zod";

const outcomeSchema = z.object({
  label: z.string().trim().min(1, { message: "Подпись исхода: от 1 до 32 символов" }).max(32, { message: "Подпись исхода: от 1 до 32 символов" }),
  points: z.number({ invalid_type_error: "Очки — целое число" }).int({ message: "Очки — целое число" }).min(0, { message: "Очки не могут быть отрицательными" }).max(100000),
  weight: z.number({ invalid_type_error: "Вес — целое число" }).int({ message: "Вес — целое число" }).min(1, { message: "Вес — целое число больше нуля" }).max(1_000_000),
  jackpot: z.boolean().default(false),
}).strict();

export const configSchema = z.object({
  allowance: z.object({
    per_period: z.number().int().min(1, { message: "Попыток в день: от 1 до 100" }).max(100, { message: "Попыток в день: от 1 до 100" }),
    period: z.literal("calendar_day"),
  }).strict(),
  source: z.object({
    type: z.literal("weighted_draw"),
    outcomes: z.array(outcomeSchema).min(2, { message: "Нужно от 2 до 24 исходов" }).max(24, { message: "Нужно от 2 до 24 исходов" }),
  }).strict(),
}).strict();

export const stateSchema = z.object({}).strict();

/** Descriptor rendered by admin-event-editor.jsx (R11). */
export const adminForm = {
  section: "Правила",
  fields: [
    { key: "allowance.per_period", label: "Попыток в день", type: "number", min: 1, max: 100 },
    {
      key: "source.outcomes",
      label: "Исходы",
      type: "rows",
      showChance: "weight",
      columns: [
        { key: "label", label: "Подпись", type: "text" },
        { key: "points", label: "Очки", type: "number", min: 0 },
        { key: "weight", label: "Вес", type: "number", min: 1 },
        { key: "jackpot", label: "Джекпот", type: "checkbox" },
      ],
      newRow: { label: "", points: 0, weight: 1, jackpot: false },
    },
  ],
};

const livePrizes = (prizes) => prizes.filter((p) => !p.retired_at);
const milestonePrizes = (prizes) =>
  livePrizes(prizes)
    .filter((p) => p.award_rule?.type === "milestone")
    .sort((a, b) => a.award_rule.threshold - b.award_rule.threshold);

/** The highest milestone prize reached by `points`, or null. */
export function milestoneFor(points, prizes) {
  let reached = null;
  for (const prize of milestonePrizes(prizes)) {
    if (prize.award_rule.threshold <= points) reached = prize;
  }
  return reached;
}

/** The lowest milestone above `points`: `{ threshold, remaining, prize }`, or null. */
export function nextMilestone(points, prizes) {
  const next = milestonePrizes(prizes).find((p) => p.award_rule.threshold > points);
  return next ? { threshold: next.award_rule.threshold, remaining: next.award_rule.threshold - points, prize: next } : null;
}

export function publicView(event, prizes) {
  const prizeView = (p) => ({ prize_title: p.title, cap_minor: p.price_cap_minor, currency: p.currency });
  return {
    outcomes: event.game_config.source.outcomes.map(({ label, points, weight, jackpot }) => ({ label, points, weight, jackpot })),
    allowance: event.game_config.allowance,
    milestones: milestonePrizes(prizes).map((p) => ({ threshold: p.award_rule.threshold, ...prizeView(p) })),
    top_prizes: livePrizes(prizes)
      .filter((p) => p.award_rule?.type === "top")
      .sort((a, b) => a.award_rule.rank - b.award_rule.rank)
      .map((p) => ({ rank: p.award_rule.rank, ...prizeView(p) })),
  };
}

/** Weighted draw with a secure random source (FR-023). `randomInt` is injectable for tests only. */
export function act(_ctx, event, _participant, _input, randomInt = crypto.randomInt) {
  const outcomes = event.game_config.source.outcomes;
  const total = outcomes.reduce((sum, o) => sum + o.weight, 0);
  let roll = randomInt(0, total);
  let index = 0;
  while (roll >= outcomes[index].weight) {
    roll -= outcomes[index].weight;
    index++;
  }
  const outcome = outcomes[index];
  return {
    kind: "play",
    pointsDelta: outcome.points,
    result: { outcome_index: index, label: outcome.label, points: outcome.points, jackpot: Boolean(outcome.jackpot) },
  };
}

/** Shown in the admin's «Механика» field. */
export const title = "Очки";

export default { title, configSchema, stateSchema, adminForm, publicView, act, milestoneFor, nextMilestone };
