/**
 * Admin operations on events (contracts/admin-and-jobs.md). The exported functions hold
 * the rules and are tested directly; the AdminJS action configs at the bottom only adapt
 * them, and never let an error escape a handler (admin.js exits the process in production).
 */
import { prisma } from "./db.js";
import { getMechanic } from "./events/mechanics/index.js";
import { freezeConfig, getPhase, validateAfterStart, validateEventDates, validateReadiness } from "./events/gate.js";
import { clearEventCache } from "./events/event-service.js";
import { EventError } from "./events/errors.js";
import { dbClock } from "./events/locks.js";
import { deliver, reject, forfeit, changeSteamProfile } from "./events/award-service.js";
import { rewardLabel } from "./events/rewards.js";
import { steamProfileUrl } from "./events/participation-service.js";
import { frontendMismatch } from "./events/frontends.js";
import {
  eventSlugSchema, eventFrontendSchema, eventEligibilitySchema, eventGiftingSchema,
  adminReasonSchema, steamProfileBodySchema, ruErrorMap,
} from "./helpers/validation.js";

const RU = { errorMap: ruErrorMap };

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 };

/** Field errors for a form: `{ "game_config.rewards.1.title": "…" }`. */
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
    section: "Выдача",
    group: "gifting",
    fields: [{ key: "gifting_profile_url", label: "Профиль Steam, с которого дарятся игры", type: "text", nullable: true }],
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

/** Everything the editor needs: the descriptors and the current values (R11). */
export async function editorState(eventId, now = new Date()) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw new EventError(404, "Событие не найдено");
  const mechanic = getMechanic(event.mechanic);
  return {
    mechanicForm: mechanic.adminForm,
    editableAfterStart: mechanic.editableAfterStart ?? [],
    platformForms: PLATFORM_FORMS,
    started: hasStarted(event, now),
    values: {
      game_config: Object.keys(event.game_config ?? {}).length ? event.game_config : mechanic.emptyConfig,
      gifting: { gifting_profile_url: event.gifting_profile_url },
      eligibility: event.eligibility ?? {},
    },
  };
}

/**
 * «Настроить»: one editor before and after the start (FR-004, FR-004a, FR-044). The rules,
 * rewards included, freeze at the start except the mechanic's `editableAfterStart` keys;
 * the readiness check runs whenever a start is set, because the event goes live by itself.
 */
export async function configureEvent(eventId, form, now = new Date()) {
  const result = await prisma.$transaction(async (tx) => {
    const event = await tx.event.findUnique({ where: { id: eventId } });
    if (!event) throw new EventError(404, "Событие не найдено");
    const mechanic = getMechanic(event.mechanic);
    const errors = {};
    let gameConfig = collect(errors, "game_config", mechanic.configSchema.safeParse(form.game_config, RU));
    const eligibility = collect(errors, "eligibility", eventEligibilitySchema.safeParse(form.eligibility ?? {}, RU));
    const gifting = collect(errors, "gifting", eventGiftingSchema.safeParse(form.gifting ?? {}, RU));
    if (gameConfig && hasStarted(event, now)) {
      const frozen = freezeConfig(mechanic, event.game_config, gameConfig);
      if (frozen.error) errors.game_config = frozen.error;
      gameConfig = frozen.config;
    }
    if (Object.keys(errors).length) throw new AdminFormError(errors);

    const values = { eligibility, gifting_profile_url: gifting.gifting_profile_url, game_config: gameConfig };
    addAll(errors, validateReadiness({ ...event, ...values }).map((e) => (e.field === "gifting_profile_url" ? { ...e, field: "gifting.gifting_profile_url" } : e)));
    if (Object.keys(errors).length) throw new AdminFormError(errors);
    return tx.event.update({ where: { id: eventId }, data: values });
  }, TX_OPTIONS);
  clearEventCache();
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
  if (existing && "mechanic" in payload && payload.mechanic !== existing.mechanic) {
    errors.mechanic = "Механику события нельзя изменить после создания";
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
  if ("frontend" in data && collect(errors, "frontend", eventFrontendSchema.safeParse(data.frontend, RU)) !== undefined) {
    const mismatch = frontendMismatch(data.frontend, data.mechanic ?? existing?.mechanic);
    if (mismatch) errors.frontend = mismatch;
  }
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
  const merged = { ...(existing ?? { eligibility: {}, game_config: {} }), ...data };
  if (merged.starts_at) {
    addAll(errors, validateReadiness(merged));
  } else {
    addAll(errors, validateEventDates(merged));
  }
  return { data, errors };
}

/* ───────────── The award queue ───────────── */

/** Shown above the queue: the system never checks a price (FR-037, FR-046). */
export const QUEUE_HINT = "Проверьте цену в Steam перед «Подарено»; если игра дороже лимита — «Отклонить»";

/** Display fields for the award queue and list (contract, `queue`). */
export async function awardMarkers(awards) {
  if (awards.length === 0) return new Map();
  const participants = await prisma.eventParticipant.findMany({
    where: { OR: awards.map((a) => ({ event_id: a.event_id, user_id: a.user_id })) },
    select: { event_id: true, user_id: true, steam_id: true, user: { select: { username: true } } },
  });
  const byKey = new Map(participants.map((p) => [`${p.event_id}:${p.user_id}`, p]));
  return new Map(awards.map((a) => {
    const p = byKey.get(`${a.event_id}:${a.user_id}`);
    return [a.id, {
      username: p?.user.username ?? "",
      reward_label: rewardLabel(a.reward),
      cap_minor: a.reward.cap_minor,
      game_url: a.choice?.app_url ?? "",
      steam_url: p ? steamProfileUrl(p.steam_id) : "",
    }];
  }));
}

/** The open awards of one event: highest cap first, then oldest. */
export async function eventQueue(eventId) {
  const awards = await prisma.eventAward.findMany({
    where: { event_id: eventId, status: { in: ["chosen", "rejected", "pending_choice"] } },
    orderBy: { created_at: "asc" },
  });
  awards.sort((a, b) => b.reward.cap_minor - a.reward.cap_minor);
  const markers = await awardMarkers(awards);
  return awards.map((a) => ({ id: a.id, status: a.status, reason: a.reason, ...markers.get(a.id) }));
}

/* ───────────── AdminJS adapters ───────────── */

const STATUS_LABEL = { pending_choice: "Ждёт выбора", chosen: "Игра выбрана", rejected: "Отклонён", delivered: "Подарено", forfeited: "Аннулирован" };
export const awardStatusLabel = (s) => STATUS_LABEL[s] ?? s;
export const awardStatusOptions = () => Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }));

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
      handler: guarded(async (request, context) => ({ queue: await eventQueue(context.record.params.id), hint: QUEUE_HINT })),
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
        await changeSteamProfile(awardId(context), parsed.data);
        return { notice: { message: "Профиль Steam участника изменён", type: "success" }, done: true };
      }),
    },
  };
}

const goTo = (url) => async (request, response, context) => ({ record: recordJson(context), redirectUrl: url(context.record.params) });

/** Participant actions: links to the participant's awards and to their plays in the mechanic's view. */
export function participantActions() {
  return {
    awards: {
      actionType: "record",
      label: "Призы →",
      icon: "Gift",
      component: false,
      handler: goTo((p) => `/admin/resources/EventAward?filters.event=${p.event}&filters.user=${p.user}`),
    },
    plays: {
      actionType: "record",
      label: "Ходы →",
      icon: "Activity",
      component: false,
      handler: goTo((p) => `/admin/resources/EventPointsSpin?filters.event=${p.event}&filters.user=${p.user}`),
    },
  };
}

/* ───────────── List / show decorations ───────────── */

const PHASE_LABEL = { draft: "Черновик", active: "Идёт", claiming: "Выбор игр", delivering: "Выдача призов", hidden: "Скрыто" };

/** After hook for Event list/show: adds the computed phase. */
export async function decorateEvents(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  try {
    const open = await prisma.eventAward.groupBy({
      by: ["event_id"], where: { event_id: { in: records.map((r) => r.params.id) }, status: { in: ["pending_choice", "chosen", "rejected"] } }, _count: { _all: true },
    });
    const openBy = new Map(open.map((o) => [o.event_id, o._count._all]));
    for (const r of records) {
      const event = Object.fromEntries([...DATE_FIELDS, "awards_fixed_at"].map((k) => [k, r.params[k] || null]));
      r.params.phase = PHASE_LABEL[getPhase({ ...event, open_awards: openBy.get(r.params.id) ?? 0 }, new Date())] ?? "";
    }
  } catch (err) {
    console.error("[Admin] Event phases failed:", err);
  }
  return response;
}

/** After hook for Award list/show: markers and labels. */
export async function decorateAwards(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  try {
    const awards = await prisma.eventAward.findMany({ where: { id: { in: records.map((r) => r.params.id) } } });
    const markers = await awardMarkers(awards);
    for (const r of records) {
      const m = markers.get(r.params.id);
      if (m) Object.assign(r.params, { reward_label: m.reward_label, game_url: m.game_url, steam_url: m.steam_url });
      r.params.status_label = awardStatusLabel(r.params.status);
    }
  } catch (err) {
    console.error("[Admin] Award markers failed:", err);
  }
  return response;
}

/** After hook for Participant list/show: the Steam link. */
export function decorateParticipants(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  for (const r of records) r.params.steam_url = r.params.steam_id ? steamProfileUrl(r.params.steam_id) : "";
  return response;
}
