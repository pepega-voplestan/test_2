/**
 * Admin operations on events (contracts/admin-and-jobs.md). The exported functions hold
 * the rules and are tested directly; the AdminJS action configs at the bottom only adapt
 * them, and never let an error escape a handler (admin.js exits the process in production).
 */
import { prisma } from "./db.js";
import { getMechanic } from "./events/mechanics/index.js";
import { getPrizeKind, prizeKinds } from "./events/prize-kinds/index.js";
import { getPhase, validateAfterStart, validateEventDates, validateReadiness } from "./events/gate.js";
import { clearEventCache, clearTopCache, getPlace } from "./events/event-service.js";
import { EventError } from "./events/errors.js";
import { dbClock } from "./events/locks.js";
import { deliver, reject, forfeit, changeSteamProfile } from "./events/award-service.js";
import {
  eventSlugSchema, eventFrontendSchema, eventEligibilitySchema, eventParticipationSchema,
  prizeFormSchema, adminReasonSchema, steamProfileBodySchema, ruErrorMap,
} from "./helpers/validation.js";

const RU = { errorMap: ruErrorMap };

// Admins usually name the prize by its cap («… до 5 €»); repeat the cap only when the title does not.
const prizeLabel = (prize, kind) => {
  const cap = kind.formatMoney(prize.price_cap_minor, prize.currency);
  return prize.title.includes(cap) ? prize.title : `${prize.title} (до ${cap})`;
};

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 };

/** Field errors for a form: `{ "prizes.1.title": "…" }`. */
export class AdminFormError extends EventError {
  constructor(fieldErrors) {
    super(400, "Исправьте ошибки в форме", { fieldErrors });
    this.fieldErrors = fieldErrors;
  }
}

export const DATE_FIELDS = ["starts_at", "ends_at", "claim_ends_at"];

const ms = (v) => (v ? new Date(v).getTime() : null);
const hasStarted = (event, now) => event.starts_at != null && now.getTime() >= ms(event.starts_at);

function collect(errors, prefix, result) {
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const key = [prefix, ...issue.path].filter((p) => p !== "" && p != null).join(".");
    errors[key] ??= issue.message;
  }
  return undefined;
}

const addAll = (errors, list) => {
  for (const e of list) errors[e.field] ??= e.message;
};

/* ───────────── «Настроить» ───────────── */

const PLATFORM_FORMS = [
  {
    section: "Участие",
    group: "participation",
    fields: [
      { key: "top_list_size", label: "Размер списка лучших (0 — не показывать)", type: "number", min: 0, max: 50 },
      { key: "gifting_profile_url", label: "Профиль Steam, с которого дарятся игры", type: "text", nullable: true },
    ],
  },
  {
    section: "Условия участия",
    group: "eligibility",
    fields: [
      { key: "registered_before", label: "Зарегистрирован до", type: "datetime", optional: true },
      { key: "min_shouts", label: "Минимум воплей", type: "number", optional: true, min: 0 },
    ],
  },
];

const PRIZE_FORM = {
  section: "Призы",
  kinds: Object.keys(prizeKinds).map((k) => ({ value: k, label: k === "steam_gift" ? "Игра в подарок (Steam)" : k })),
  storeCountries: [
    { value: "nl", label: "Нидерланды (EUR)" },
    { value: "de", label: "Германия (EUR)" },
    { value: "fi", label: "Финляндия (EUR)" },
  ],
};

const EMPTY_GAME_CONFIG = { allowance: { per_period: 1, period: "calendar_day" }, source: { type: "weighted_draw", outcomes: [] } };

const prizeForm = (p) => ({
  id: p.id, kind: p.kind, title: p.title, quantity: p.quantity, price_cap_minor: p.price_cap_minor, currency: p.currency,
  award_rule: p.award_rule, meta: p.meta ?? {},
});

/** Everything the editor needs: the descriptors and the current values (R11). */
export async function editorState(eventId, now = new Date()) {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { prizes: { where: { retired_at: null }, orderBy: { created_at: "asc" } } } });
  if (!event) throw new EventError(404, "Событие не найдено");
  return {
    mechanicForm: getMechanic(event.mechanic).adminForm,
    platformForms: PLATFORM_FORMS,
    prizeForm: PRIZE_FORM,
    started: hasStarted(event, now),
    values: {
      game_config: Object.keys(event.game_config ?? {}).length ? event.game_config : EMPTY_GAME_CONFIG,
      participation: { top_list_size: event.top_list_size, gifting_profile_url: event.gifting_profile_url },
      eligibility: event.eligibility ?? {},
      prizes: event.prizes.map(prizeForm),
    },
  };
}

function validateRules(event, form) {
  const errors = {};
  const mechanic = getMechanic(event.mechanic);
  const gameConfig = collect(errors, "game_config", mechanic.configSchema.safeParse(form.game_config, RU));
  const eligibility = collect(errors, "eligibility", eventEligibilitySchema.safeParse(form.eligibility ?? {}, RU));
  const participation = collect(errors, "participation", eventParticipationSchema.safeParse(form.participation ?? {}, RU));

  const prizes = [];
  const seen = new Set();
  (Array.isArray(form.prizes) ? form.prizes : []).forEach((raw, i) => {
    const prize = collect(errors, `prizes.${i}`, prizeFormSchema.safeParse(raw, RU));
    if (!prize) return;
    let kind;
    try {
      kind = getPrizeKind(prize.kind);
    } catch {
      errors[`prizes.${i}.kind`] = "Неизвестный тип приза";
      return;
    }
    const meta = collect(errors, `prizes.${i}.meta`, kind.metaSchema.safeParse(prize.meta ?? {}, RU));
    const ruleKey = prize.award_rule.type === "top" ? `top:${prize.award_rule.rank}` : `milestone:${prize.award_rule.threshold}`;
    if (seen.has(ruleKey)) {
      errors[`prizes.${i}.award_rule`] = prize.award_rule.type === "top" ? "Приз за это место уже есть" : "Приз за этот порог уже есть";
    }
    seen.add(ruleKey);
    prizes.push({ ...prize, meta: meta ?? prize.meta, _index: i });
  });
  return { errors, gameConfig, eligibility, participation, prizes };
}

const prizeData = (p) => ({
  kind: p.kind, title: p.title, quantity: p.quantity, price_cap_minor: p.price_cap_minor, currency: p.currency,
  award_rule: p.award_rule, meta: p.meta,
});

/** Units in use: every award not forfeited (a forfeit returns its unit). */
const usedUnits = (tx, prizeId) => tx.eventAward.count({ where: { prize_id: prizeId, status: { not: "forfeited" } } });

/** Key order differs between a parsed form and a value read back from jsonb. */
const canonical = (v) =>
  Array.isArray(v) ? v.map(canonical)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]))
  : v;
const sameJson = (a, b) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));

const AFTER_START_PRIZE = "Событие уже началось: у приза можно только поднять лимит, добавить количество или поменять название";

/**
 * Upsert the prizes by id, never deleting one (§III). After the start only a higher cap,
 * more stock and a new title are allowed (FR-004a). Collects errors; writes nothing itself.
 */
async function planPrizeWrites(tx, event, prizes, { started, now, errors }) {
  const existing = new Map(event.prizes.map((p) => [p.id, p]));
  const kept = new Set();
  const writes = [];
  for (const p of prizes) {
    const old = p.id ? existing.get(p.id) : null;
    if (p.id && !old) {
      errors[`prizes.${p._index}.id`] = "Приз не найден в этом событии";
      continue;
    }
    if (!old) {
      if (started) errors[`prizes.${p._index}`] = "Событие уже началось — новый приз добавить нельзя";
      else writes.push(() => tx.eventPrize.create({ data: { event_id: event.id, ...prizeData(p), remaining: p.quantity } }));
      continue;
    }
    kept.add(old.id);
    const used = await usedUnits(tx, old.id);
    if (started) {
      const frozenChanged = p.kind !== old.kind || p.currency !== old.currency || !sameJson(p.award_rule, old.award_rule) || !sameJson(p.meta, old.meta);
      if (frozenChanged) errors[`prizes.${p._index}`] = AFTER_START_PRIZE;
      if (p.price_cap_minor < old.price_cap_minor) errors[`prizes.${p._index}.price_cap_minor`] = "Событие уже началось — лимит можно только поднять";
      if (old.quantity == null ? p.quantity != null : p.quantity == null || p.quantity < old.quantity) {
        errors[`prizes.${p._index}.quantity`] = "Событие уже началось — количество можно только увеличить";
      }
    }
    if (p.quantity != null && p.quantity < used) errors[`prizes.${p._index}.quantity`] = `Уже выдано ${used} — количество не может быть меньше`;
    const remaining = p.quantity == null ? null : p.quantity - used;
    writes.push(() => tx.eventPrize.update({ where: { id: old.id }, data: { ...prizeData(p), remaining, retired_at: null } }));
  }
  for (const old of event.prizes) {
    if (kept.has(old.id) || old.retired_at) continue;
    if (started) errors[`prizes.retire.${old.id}`] = `Событие уже началось — приз «${old.title}» убрать нельзя`;
    else writes.push(() => tx.eventPrize.update({ where: { id: old.id }, data: { retired_at: now } }));
  }
  return writes;
}

/**
 * «Настроить»: one editor before and after the start (FR-004, FR-004a). The rules freeze
 * at the start whatever the form sends; the readiness check runs whenever a start is set,
 * because the event goes live by itself.
 */
export async function configureEvent(eventId, form, now = new Date()) {
  const result = await prisma.$transaction(async (tx) => {
    const event = await tx.event.findUnique({ where: { id: eventId }, include: { prizes: { orderBy: { created_at: "asc" } } } });
    if (!event) throw new EventError(404, "Событие не найдено");
    const started = hasStarted(event, now);
    const { errors, gameConfig, eligibility, participation, prizes } = validateRules(event, form);
    const stored = getMechanic(event.mechanic).configSchema.safeParse(event.game_config, RU);
    if (started && gameConfig && !sameJson(gameConfig, stored.success ? stored.data : event.game_config)) {
      errors.game_config = "Событие уже началось — правила игры менять нельзя";
    }
    const writes = await planPrizeWrites(tx, event, prizes, { started, now, errors });
    if (Object.keys(errors).length) throw new AdminFormError(errors);

    const values = { eligibility, ...participation, ...(started ? {} : { game_config: gameConfig }) };
    addAll(errors, validateReadiness({ ...event, ...values }, prizes));
    if (Object.keys(errors).length) throw new AdminFormError(errors);

    for (const write of writes) await write();
    return tx.event.update({ where: { id: eventId }, data: values, include: { prizes: true } });
  }, TX_OPTIONS);
  clearEventCache();
  clearTopCache(eventId);
  return result;
}

/* ───────────── The Event before hook (default new / edit) ───────────── */

const EDITABLE = ["title", "description", "slug", "frontend", ...DATE_FIELDS];
const ON_CREATE = ["mechanic"];

/**
 * The default AdminJS form must not be a way around the rules (contract, "Event before
 * hook"). Keeps only the editable fields, so the jsonb fields can never be written here,
 * and runs the date, readiness and after-the-start checks. Returns `{ data, errors }`.
 */
export async function prepareEventSave(existing, payload, now = new Date()) {
  const errors = {};
  const data = {};
  for (const key of [...EDITABLE, ...(existing ? [] : ON_CREATE)]) {
    if (!(key in payload)) continue;
    const v = payload[key];
    data[key] = v === "" || v === undefined ? null : v;
  }
  if (!existing) {
    data.mechanic ??= "points";
    try {
      getMechanic(data.mechanic);
    } catch {
      errors.mechanic = "Неизвестная механика события";
    }
  }
  if (!existing || "slug" in data) {
    const slug = collect(errors, "slug", eventSlugSchema.safeParse(data.slug ?? "", RU));
    if (slug) {
      const clash = await prisma.event.findFirst({ where: { slug, ...(existing ? { id: { not: existing.id } } : {}) }, select: { id: true } });
      if (clash) errors.slug = "Этот адрес уже занят другим событием";
    }
  }
  if ("title" in data && !data.title?.trim()) errors.title = "Укажите название";
  if ("description" in data) data.description = data.description ?? "";
  if ("frontend" in data) collect(errors, "frontend", eventFrontendSchema.safeParse(data.frontend, RU));
  for (const key of DATE_FIELDS) {
    if (data[key] == null) continue;
    const d = new Date(data[key]);
    if (Number.isNaN(d.getTime())) errors[key] = "Неверная дата";
    else data[key] = d;
  }
  if (Object.keys(errors).length) return { data, errors };

  if (existing) {
    const { errors: afterStart, dates } = validateAfterStart(existing, data, now);
    addAll(errors, afterStart);
    Object.assign(data, dates);
  }
  const merged = { ...(existing ?? { eligibility: {}, game_config: {}, top_list_size: 10 }), ...data };
  if (merged.starts_at) {
    const prizes = existing ? await prisma.eventPrize.findMany({ where: { event_id: existing.id, retired_at: null } }) : [];
    addAll(errors, validateReadiness(merged, prizes));
  } else {
    addAll(errors, validateEventDates(merged));
  }
  return { data, errors };
}

/* ───────────── The award queue ───────────── */

/** Display fields for the award queue and list (contract, `queue`). */
export async function awardMarkers(awards) {
  if (awards.length === 0) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(awards.map((a) => a.user_id))] } }, select: { id: true, username: true } });
  const userById = new Map(users.map((u) => [u.id, u]));
  return new Map(awards.map((a) => {
    const prize = a.prize;
    const kind = getPrizeKind(prize.kind);
    const choice = a.choice;
    let price = "";
    if (choice) {
      if (choice.price_unchecked || choice.price_minor == null) price = "Цена не проверена";
      else price = `${kind.formatMoney(choice.price_minor, choice.price_currency ?? prize.currency)}${choice.price_minor > prize.price_cap_minor ? " — выше лимита" : ""}`;
    }
    return [a.id, {
      username: userById.get(a.user_id)?.username ?? "",
      prize_label: prizeLabel(prize, kind),
      cap_minor: prize.price_cap_minor,
      game: choice?.app_name ?? choice?.app_url ?? "",
      game_url: choice?.app_url ?? "",
      price,
      target_url: a.target?.steam?.url ?? "",
    }];
  }));
}

/** The queue for one event, sorted by cap, highest first, then by age. */
export async function eventQueue(eventId) {
  const awards = await prisma.eventAward.findMany({
    where: { event_id: eventId, status: { in: ["chosen", "rejected", "pending_choice"] } },
    include: { prize: true },
    orderBy: { created_at: "asc" },
  });
  awards.sort((a, b) => b.prize.price_cap_minor - a.prize.price_cap_minor);
  const markers = await awardMarkers(awards);
  return awards.map((a) => ({ id: a.id, status: a.status, reason: a.reason, ...markers.get(a.id) }));
}

/* ───────────── AdminJS adapters ───────────── */

const STATUS_LABEL = { pending_choice: "Ждёт выбора", chosen: "Игра выбрана", rejected: "Отклонён", delivered: "Подарено", forfeited: "Аннулирован" };
export const awardStatusLabel = (s) => STATUS_LABEL[s] ?? s;

const recordJson = (context) => context.record?.toJSON(context.currentAdmin);

function errorNotice(err) {
  if (err instanceof AdminFormError) return { message: Object.values(err.fieldErrors).join("; "), type: "error" };
  if (err instanceof EventError) return { message: err.message, type: "error" };
  console.error("[Admin] Event action failed:", err);
  return { message: "Не удалось выполнить действие", type: "error" };
}

/**
 * Wrap a handler so that nothing it throws escapes (admin.js crash caveat). `run` returns
 * a success message, or an object merged into the response.
 */
export function guarded(run) {
  return async (request, response, context) => {
    try {
      const out = await run(request, context);
      const extra = typeof out === "string" ? { notice: { message: out, type: "success" } } : out;
      // The action changed the row: show the new state, not the one loaded before it.
      const fresh = context.record && context.resource ? await context.resource.findOne(context.record.id()) : null;
      return { record: fresh ? fresh.toJSON(context.currentAdmin) : recordJson(context), ...extra };
    } catch (err) {
      const base = { record: recordJson(context), notice: errorNotice(err) };
      if (err instanceof AdminFormError) base.fieldErrors = err.fieldErrors;
      return base;
    }
  };
}

const parseForm = (payload) => {
  const raw = payload?.form;
  if (typeof raw !== "string") throw new EventError(400, "Пустая форма");
  try {
    return JSON.parse(raw);
  } catch {
    throw new EventError(400, "Неверный формат формы");
  }
};

const awardsFixed = (record) => Boolean(record?.params?.awards_fixed_at);

/** Custom Event actions. `components` are the ComponentLoader ids. */
export function eventActions(components) {
  return {
    configure: {
      actionType: "record",
      label: "Настроить",
      icon: "Settings",
      component: components.EventEditor,
      handler: guarded(async (request, context) => {
        const id = context.record.params.id;
        if (request.method === "post") {
          const { dbNow } = await dbClock(prisma);
          await configureEvent(id, parseForm(request.payload), dbNow);
          return { notice: { message: "Настройки события сохранены", type: "success" }, editor: await editorState(id) };
        }
        return { editor: await editorState(id) };
      }),
    },
    queue: {
      actionType: "record",
      label: "Очередь призов",
      icon: "List",
      component: components.EventQueue,
      isVisible: ({ record }) => awardsFixed(record),
      handler: guarded(async (request, context) => ({ queue: await eventQueue(context.record.params.id) })),
    },
  };
}

const awardId = (context) => context.record.params.id;
const isLive = (record) => ["pending_choice", "chosen", "rejected"].includes(record?.params?.status);

function parseReason(request) {
  const parsed = adminReasonSchema.safeParse(request.payload?.reason ?? "", RU);
  if (!parsed.success) throw new AdminFormError({ reason: parsed.error.issues[0].message });
  return parsed.data;
}

/** Award actions: «Подарено», «Отклонить», «Аннулировать», «Сменить профиль Steam». */
export function awardActions(components) {
  return {
    deliver: {
      actionType: "record",
      label: "Подарено",
      icon: "Gift",
      component: false,
      guard: "Отметить подарок как отправленный?",
      isVisible: ({ record }) => record?.params?.status === "chosen",
      handler: guarded(async (request, context) => {
        await deliver(awardId(context));
        return "Приз отмечен как подаренный";
      }),
    },
    reject: {
      actionType: "record",
      label: "Отклонить",
      icon: "XCircle",
      component: components.EventReasonForm,
      isVisible: ({ record }) => record?.params?.status === "chosen",
      handler: guarded(async (request, context) => {
        if (request.method !== "post") return { form: "reject" };
        await reject(awardId(context), parseReason(request));
        return { notice: { message: "Выбор отклонён", type: "success" }, done: true };
      }),
    },
    forfeit: {
      actionType: "record",
      label: "Аннулировать",
      icon: "Slash",
      variant: "danger",
      component: components.EventReasonForm,
      isVisible: ({ record }) => isLive(record),
      handler: guarded(async (request, context) => {
        if (request.method !== "post") return { form: "forfeit" };
        await forfeit(awardId(context), parseReason(request));
        return { notice: { message: "Приз аннулирован", type: "success" }, done: true };
      }),
    },
    changeSteamProfile: {
      actionType: "record",
      label: "Сменить профиль Steam",
      icon: "Link",
      component: components.EventReasonForm,
      isVisible: ({ record }) => isLive(record),
      handler: guarded(async (request, context) => {
        if (request.method !== "post") return { form: "changeSteamProfile" };
        const parsed = steamProfileBodySchema.safeParse({ steam_url: request.payload?.steam_url ?? "" }, RU);
        if (!parsed.success) throw new AdminFormError({ steam_url: parsed.error.issues[0].message });
        const { awards_updated } = await changeSteamProfile(awardId(context), parsed.data);
        return { notice: { message: `Профиль изменён, обновлено призов: ${awards_updated}`, type: "success" }, done: true };
      }),
    },
  };
}

/** Participant actions: the actions list. */
export function participantActions() {
  return {
    actions: {
      actionType: "record",
      label: "Ходы →",
      icon: "Activity",
      component: false,
      handler: async (request, response, context) => ({
        record: recordJson(context),
        redirectUrl: `/admin/resources/EventAction?filters.event=${context.record.params.event_id}&filters.user=${context.record.params.user_id}`,
      }),
    },
  };
}

/* ───────────── List / show decorations ───────────── */

const PHASE_LABEL = { draft: "Черновик", active: "Идёт", claiming: "Выбор призов", hidden: "Скрыто" };

/** After hook for Event list/show: adds the computed phase. */
export function decorateEvents(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  for (const r of records) {
    const event = Object.fromEntries(DATE_FIELDS.map((k) => [k, r.params[k] || null]));
    r.params.phase = PHASE_LABEL[getPhase(event, new Date())] ?? "";
  }
  return response;
}

/** After hook for Award list/show: markers and labels. */
export async function decorateAwards(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  try {
    const awards = await prisma.eventAward.findMany({ where: { id: { in: records.map((r) => r.params.id) } }, include: { prize: true } });
    const markers = await awardMarkers(awards);
    for (const r of records) {
      const m = markers.get(r.params.id);
      if (m) Object.assign(r.params, { prize_label: m.prize_label, game: m.game, price: m.price, target_url: m.target_url });
      r.params.status_label = awardStatusLabel(r.params.status);
    }
  } catch (err) {
    console.error("[Admin] Award markers failed:", err);
  }
  return response;
}

/** After hook for Participant list/show: computed place and the Steam link. */
export async function decorateParticipants(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  try {
    const rows = await prisma.eventParticipant.findMany({ where: { id: { in: records.map((r) => r.params.id) } }, include: { user: true } });
    for (const r of records) {
      const row = rows.find((x) => x.id === r.params.id);
      if (!row) continue;
      r.params.place = (await getPlace(row.event_id, row, row.user)) ?? "—";
      r.params.steam_url = row.kind_data?.steam?.url ?? "";
    }
  } catch (err) {
    console.error("[Admin] Participant place failed:", err);
  }
  return response;
}
