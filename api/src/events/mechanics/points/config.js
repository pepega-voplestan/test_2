/** The points mechanic's rules (`game_config`) and the form the admin edits them with. */
import { z } from "zod";
import { rewardBaseSchema } from "../../rewards.js";

const outcomeSchema = z.object({
  label: z.string().trim().min(1, { message: "Подпись исхода: от 1 до 32 символов" }).max(32, { message: "Подпись исхода: от 1 до 32 символов" }),
  points: z.number({ invalid_type_error: "Очки — целое число" }).int({ message: "Очки — целое число" }).min(0, { message: "Очки не могут быть отрицательными" }).max(100000),
  weight: z.number({ invalid_type_error: "Вес — целое число" }).int({ message: "Вес — целое число" }).min(1, { message: "Вес — целое число больше нуля" }).max(1_000_000),
  jackpot: z.boolean().default(false),
}).strict();

/** A reward is won either by reaching a points threshold or by a final place, never both (FR-028). */
const rewardSchema = rewardBaseSchema.extend({
  min_points: z.number({ invalid_type_error: "Порог — целое число" }).int({ message: "Порог — целое число" }).min(1, { message: "Порог — не меньше 1 очка" }).max(10_000_000).optional(),
  top_rank: z.number({ invalid_type_error: "Место — целое число" }).int({ message: "Место — целое число" }).min(1, { message: "Место — не меньше 1" }).max(100, { message: "Место — не больше 100" }).optional(),
}).strict().superRefine((reward, ctx) => {
  if ((reward.min_points == null) === (reward.top_rank == null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Укажите либо порог очков, либо место — ровно одно" });
  }
});

const rewardsSchema = z.array(rewardSchema).min(1, { message: "Добавьте хотя бы одну награду" }).superRefine((rewards, ctx) => {
  const thresholds = new Set();
  rewards.forEach((r, i) => {
    if (r.min_points == null) return;
    if (thresholds.has(r.min_points)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Награда за этот порог уже есть", path: [i, "min_points"] });
    thresholds.add(r.min_points);
  });
  const ranks = rewards.map((r) => r.top_rank).filter((r) => r != null).sort((a, b) => a - b);
  if (ranks.some((rank, i) => rank !== i + 1)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Места должны идти подряд с первого, без повторов" });
  }
});

export const configSchema = z.object({
  allowance: z.object({
    per_period: z.number().int().min(1, { message: "Попыток в день: от 1 до 100" }).max(100, { message: "Попыток в день: от 1 до 100" }),
    period: z.literal("calendar_day"),
  }).strict(),
  source: z.object({
    type: z.literal("weighted_draw"),
    outcomes: z.array(outcomeSchema).min(2, { message: "Нужно от 2 до 24 исходов" }).max(24, { message: "Нужно от 2 до 24 исходов" }),
  }).strict(),
  rewards: rewardsSchema,
  top_list_size: z.number().int().min(0, { message: "Размер списка лучших: от 0 до 50" }).max(50, { message: "Размер списка лучших: от 0 до 50" }).default(10),
}).strict();

/** The only `game_config` key that stays editable once the event has started (FR-004a). */
export const editableAfterStart = ["top_list_size"];

/** What a new event's editor starts from. */
export const emptyConfig = {
  allowance: { per_period: 1, period: "calendar_day" },
  source: { type: "weighted_draw", outcomes: [] },
  rewards: [],
  top_list_size: 10,
};

/** Descriptor drawn by admin-event-editor.jsx; no raw JSON (R11). */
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
    {
      key: "rewards",
      label: "Награды",
      type: "rows",
      columns: [
        { key: "title", label: "Название", type: "text" },
        { key: "cap_minor", label: "Лимит цены, €", type: "money" },
        { label: "Условие", type: "oneOf", options: [{ key: "min_points", label: "За очки" }, { key: "top_rank", label: "За место" }] },
      ],
      newRow: { title: "", cap_minor: 500, min_points: 300 },
    },
    { key: "top_list_size", label: "Размер списка лучших (0 — не показывать)", type: "number", min: 0, max: 50 },
  ],
};

export const milestones = (config) =>
  config.rewards.filter((r) => r.min_points != null).sort((a, b) => a.min_points - b.min_points);

export const topRewards = (config) =>
  config.rewards.filter((r) => r.top_rank != null).sort((a, b) => a.top_rank - b.top_rank);
