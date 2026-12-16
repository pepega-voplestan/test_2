import { getEventBySlug } from "./event-service.js";
import { getMechanic } from "./mechanics/index.js";
import { getPhase, isVisiblePhase, phaseRefusal } from "./phase.js";

export { VISIBLE_PHASES, getPhase, isVisiblePhase, phaseRefusal, requirePhase } from "./phase.js";
import { eventEligibilitySchema } from "../helpers/validation.js";

const ms = (value) => (value ? new Date(value).getTime() : null);

const DATE_ORDER = ["starts_at", "ends_at", "claim_ends_at"];

const DATE_LABELS = {
  starts_at: "«Начало»",
  ends_at: "«Конец»",
  claim_ends_at: "«Выбрать игру до»",
};

/** Date-order errors for every save, through any path (FR-012). `[{ field, message }]`. */
export function validateEventDates(event) {
  const errors = [];
  const present = DATE_ORDER.filter((key) => event[key] != null);
  for (let i = 1; i < present.length; i++) {
    const prev = present[i - 1];
    const key = present[i];
    if (ms(event[key]) <= ms(event[prev])) {
      errors.push({ field: key, message: `Дата ${DATE_LABELS[key]} должна быть позже даты ${DATE_LABELS[prev]}` });
    }
  }
  return errors;
}

const ELIGIBILITY_LABELS = {
  registered_before: "Укажите дату «Зарегистрирован до» для условия участия",
  min_shouts: "Укажите минимальное число воплей для условия участия",
};

/**
 * Everything an event needs once it has a start. There is no publish step: the event goes
 * live by itself at starts_at, so a save that sets or keeps it must leave a complete
 * event (FR-012). A save with starts_at empty may be incomplete. `[{ field, message }]`.
 */
export function validateReadiness(event) {
  const errors = validateEventDates(event);
  if (!event.starts_at) return errors;
  if (!event.ends_at) errors.push({ field: "ends_at", message: "Укажите дату конца" });
  if (!event.claim_ends_at) errors.push({ field: "claim_ends_at", message: "Укажите дату «Выбрать игру до»" });
  if (!event.gifting_profile_url) {
    errors.push({ field: "gifting_profile_url", message: "Укажите официальный профиль Steam, с которого дарятся игры" });
  }
  if (!eventEligibilitySchema.safeParse(event.eligibility ?? {}).success) {
    errors.push({ field: "eligibility", message: "Условия участия заполнены неверно" });
  }
  for (const [key, value] of Object.entries(event.eligibility ?? {})) {
    if (value === null) errors.push({ field: `eligibility.${key}`, message: ELIGIBILITY_LABELS[key] ?? "Заполните условие участия" });
  }

  let mechanic;
  try {
    mechanic = getMechanic(event.mechanic);
  } catch {
    errors.push({ field: "mechanic", message: "Неизвестная механика события" });
  }
  if (mechanic && !mechanic.configSchema.safeParse(event.game_config).success) {
    errors.push({ field: "game_config", message: "Правила события заполнены неверно (нужна хотя бы одна награда)" });
  }
  return errors;
}

/** How far in the past a new `ends_at` may be and still mean "stop now" (FR-004a). */
export const STOP_NOW_TOLERANCE_MS = 5 * 60 * 1000;

const sameTime = (a, b) => ms(a) === ms(b);

/**
 * Limits on a save once the event has started (FR-004a). Returns the errors and the
 * dates to store: an ends_at a few minutes in the past is clamped to `now`.
 * @returns {{ errors: {field: string, message: string}[], dates: object }}
 */
/** Key order differs between a parsed form and a value read back from jsonb. */
const canonical = (v) =>
  Array.isArray(v) ? v.map(canonical)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]))
  : v;
export const sameJson = (a, b) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));

/**
 * After the start the rules freeze except the mechanic's `editableAfterStart` keys
 * (FR-004a). Returns the config to store, or an error when anything else changed.
 */
export function freezeConfig(mechanic, stored, next) {
  const editable = mechanic.editableAfterStart ?? [];
  const strip = (c) => Object.fromEntries(Object.entries(c ?? {}).filter(([k]) => !editable.includes(k)));
  if (!sameJson(strip(stored), strip(next))) return { error: "Событие уже началось — правила менять нельзя, кроме размера списка лучших" };
  const merged = { ...stored };
  for (const key of editable) if (key in (next ?? {})) merged[key] = next[key];
  return { config: merged };
}

export function validateAfterStart(before, after, now) {
  const errors = [];
  const dates = {};
  const started = before.starts_at && ms(before.starts_at) <= now.getTime();
  if (!started) return { errors, dates };

  if (after.slug !== undefined && after.slug !== before.slug) {
    errors.push({ field: "slug", message: "Событие уже началось — адрес менять нельзя" });
  }
  for (const key of DATE_ORDER) {
    if (after[key] === undefined || sameTime(after[key], before[key])) continue;
    if (before[key] && ms(before[key]) <= now.getTime()) {
      errors.push({ field: key, message: `Дата ${DATE_LABELS[key]} уже прошла — её нельзя изменить` });
      continue;
    }
    if (after[key] == null) {
      errors.push({ field: key, message: `Событие уже началось — укажите дату ${DATE_LABELS[key]}` });
      continue;
    }
    const value = ms(after[key]);
    if (value < now.getTime()) {
      if (key === "ends_at" && now.getTime() - value <= STOP_NOW_TOLERANCE_MS) {
        dates.ends_at = now;
      } else {
        errors.push({ field: key, message: `Дату ${DATE_LABELS[key]} нельзя перенести в прошлое` });
      }
    }
  }
  return { errors, dates };
}

/**
 * Route middleware: loads the event by `:slug`, answers 404 for anything a user may not
 * see and 410 for a visible event in the wrong phase. Writes re-check the phase against
 * the database clock inside their transaction; this check is only the fast path.
 */
export function requireEventPhase(...phases) {
  return async (req, res, next) => {
    try {
      const event = await getEventBySlug(req.params.slug);
      if (!event) return res.status(404).json({ error: "Событие не найдено" });
      const phase = getPhase(event, new Date());
      if (!isVisiblePhase(phase)) return res.status(404).json({ error: "Событие не найдено" });
      if (phases.length > 0 && !phases.includes(phase)) {
        return res.status(410).json({ error: phaseRefusal(phase), phase });
      }
      req.event = event;
      req.eventPhase = phase;
      next();
    } catch (err) {
      next(err);
    }
  };
}

