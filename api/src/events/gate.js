import { getEventBySlug } from "./event-service.js";
import { getMechanic } from "./mechanics/index.js";
import { EventError } from "./errors.js";
import { eventEligibilitySchema, eventParticipationSchema } from "../helpers/validation.js";

/** Phases a logged-in user can see. `draft` and `hidden` answer 404. */
export const VISIBLE_PHASES = ["active", "claiming"];

const ms = (value) => (value ? new Date(value).getTime() : null);

/**
 * The only place that decides an event's phase (data model, phase table). There is no
 * status: a row whose start is empty or still ahead is a draft, and time does the rest.
 * Ranges are half-open [start, end).
 */
export function getPhase(event, now) {
  const t = now.getTime();
  const startsAt = ms(event.starts_at);
  if (startsAt == null || t < startsAt) return "draft";
  const endsAt = ms(event.ends_at);
  if (endsAt == null || t < endsAt) return "active";
  const claimEndsAt = ms(event.claim_ends_at);
  if (claimEndsAt == null || t < claimEndsAt) return "claiming";
  return "hidden";
}

export const isVisiblePhase = (phase) => VISIBLE_PHASES.includes(phase);

const DATE_ORDER = ["starts_at", "ends_at", "claim_ends_at"];

const DATE_LABELS = {
  starts_at: "«Начало»",
  ends_at: "«Конец»",
  claim_ends_at: "«Получить приз до»",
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
export function validateReadiness(event, prizes) {
  const errors = validateEventDates(event);
  if (!event.starts_at) return errors;
  if (!event.ends_at) errors.push({ field: "ends_at", message: "Укажите дату конца" });
  if (!event.claim_ends_at) errors.push({ field: "claim_ends_at", message: "Укажите дату «Получить приз до»" });

  const livePrizes = prizes.filter((p) => !p.retired_at);
  if (livePrizes.length === 0) errors.push({ field: "prizes", message: "Добавьте хотя бы один приз" });
  if (livePrizes.some((p) => p.kind === "steam_gift") && !event.gifting_profile_url) {
    errors.push({ field: "gifting_profile_url", message: "Укажите официальный профиль Steam, с которого дарятся игры" });
  }
  if (!eventEligibilitySchema.safeParse(event.eligibility ?? {}).success) {
    errors.push({ field: "eligibility", message: "Условия участия заполнены неверно" });
  }
  for (const [key, value] of Object.entries(event.eligibility ?? {})) {
    if (value === null) errors.push({ field: `eligibility.${key}`, message: ELIGIBILITY_LABELS[key] ?? "Заполните условие участия" });
  }
  if (!eventParticipationSchema.safeParse({ top_list_size: event.top_list_size, gifting_profile_url: event.gifting_profile_url ?? null }).success) {
    errors.push({ field: "top_list_size", message: "Заполните раздел «Участие»" });
  }

  let mechanic;
  try {
    mechanic = getMechanic(event.mechanic);
  } catch {
    errors.push({ field: "mechanic", message: "Неизвестная механика события" });
  }
  if (mechanic && !mechanic.configSchema.safeParse(event.game_config).success) {
    errors.push({ field: "game_config", message: "Правила события заполнены неверно" });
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
export function validateAfterStart(before, after, now) {
  const errors = [];
  const dates = {};
  const started = before.starts_at && ms(before.starts_at) <= now.getTime();
  if (!started) return { errors, dates };

  if (after.slug !== undefined && after.slug !== before.slug) {
    errors.push({ field: "slug", message: "Событие уже началось — адрес менять нельзя" });
  }
  if (after.mechanic !== undefined && after.mechanic !== before.mechanic) {
    errors.push({ field: "mechanic", message: "Событие уже началось — механику менять нельзя" });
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

export function phaseRefusal(phase) {
  switch (phase) {
    case "draft":
      return "Событие ещё не началось";
    case "active":
      return "Событие ещё идёт";
    case "claiming":
      return "Событие уже закончилось";
    default:
      return "Событие недоступно";
  }
}

const PHASE_FIELDS = { starts_at: true, ends_at: true, claim_ends_at: true };

/**
 * Phase check inside a write transaction: the dates are re-read from the row, never taken
 * from the 30 s cache, so a date change (e.g. stopping early) applies at once.
 */
export async function requirePhase(tx, event, now, phases) {
  const fresh = await tx.event.findUnique({ where: { id: event.id }, select: PHASE_FIELDS });
  const phase = getPhase(fresh, now);
  if (!phases.includes(phase)) throw new EventError(410, phaseRefusal(phase), { phase });
  return phase;
}
