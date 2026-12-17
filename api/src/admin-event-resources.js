/** AdminJS resources for the events platform (contracts/admin-and-jobs.md, "AdminJS resources"). */
import { ValidationError } from "adminjs";
import { getModelByName } from "@adminjs/prisma";
import { prisma } from "./db.js";
import { clearEventCache } from "./events/event-service.js";
import { dbClock } from "./events/locks.js";
import { mechanics } from "./events/mechanics/index.js";
import { FRONTENDS } from "./events/frontends.js";
import {
  DATE_FIELDS, prepareEventSave, eventActions, awardActions, participantActions,
  decorateEvents, decorateAwards, decorateParticipants, awardStatusOptions,
} from "./admin-event-actions.js";

const NAV = { name: "События", icon: "Gift" };
const READ_ONLY = { new: { isAccessible: false }, edit: { isAccessible: false }, delete: { isAccessible: false }, bulkDelete: { isAccessible: false } };
const HIDDEN = { isVisible: false };
const dateMsk = (components) => ({ edit: components.DateMsk, show: components.DateMsk, list: components.DateMsk });
const virtual = (position) => ({ type: "string", isVisible: { list: true, show: true, edit: false, filter: false }, position });
const linkField = (components, position) => ({ ...virtual(position), components: { list: components.ExternalLink, show: components.ExternalLink } });

const FRONTEND_LABELS = { "winter-wheel": "Зимнее колесо" };

// AdminJS options are static, so every front end is listed with its mechanic; the before hook refuses one of another mechanic.
const frontendOptions = () => Object.entries(FRONTENDS).map(([value, mechanic]) => ({
  value, label: `${FRONTEND_LABELS[value] ?? value} (${mechanics[mechanic]?.title ?? mechanic})`,
}));

/** `before` for the default new / edit: whitelist, validate, freeze (contract, "Event before hook"). */
export async function eventBeforeSave(request, context) {
  if (request.method !== "post") return request;
  const id = context.record?.params?.id;
  const existing = id ? await prisma.event.findUnique({ where: { id } }) : null;
  // The database clock, like every other phase decision: «stop now» clamps to it.
  const { dbNow } = await dbClock(prisma);
  const { data, errors } = await prepareEventSave(existing, request.payload ?? {}, dbNow);
  if (Object.keys(errors).length) {
    throw new ValidationError(Object.fromEntries(Object.entries(errors).map(([k, message]) => [k, { message }])), { message: "Исправьте ошибки в форме" });
  }
  return { ...request, payload: data };
}

export async function eventAfterSave(response, request) {
  if (request.method === "post") clearEventCache();
  return response;
}

export function eventResources(components) {
  return [
    {
      resource: { model: getModelByName("Event"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "created_at", direction: "desc" },
        listProperties: ["title", "slug", "frontend", "phase", ...DATE_FIELDS],
        showProperties: ["title", "description", "slug", "mechanic", "frontend", "phase", ...DATE_FIELDS, "awards_fixed_at", "created_at"],
        editProperties: ["title", "description", "mechanic", "slug", "frontend", ...DATE_FIELDS],
        properties: {
          id: { isVisible: false },
          description: { type: "textarea", isRequired: false },
          mechanic: { description: "Выбирается при создании, потом не меняется." },
          frontend: {
            isRequired: false,
            availableValues: frontendOptions(),
            description: "Пусто — обычная страница события. Оформление должно быть для механики события.",
          },
          ...Object.fromEntries([...DATE_FIELDS, "awards_fixed_at", "created_at"].map((k) => [k, { components: dateMsk(components) }])),
          ends_at: { components: dateMsk(components), description: "Чтобы остановить идущее событие, поставьте текущее время." },
          phase: virtual(5),
          game_config: HIDDEN, eligibility: HIDDEN,
        },
        actions: {
          new: { before: eventBeforeSave, after: eventAfterSave },
          edit: { before: eventBeforeSave, after: eventAfterSave },
          list: { after: decorateEvents },
          show: { after: decorateEvents },
          delete: { isAccessible: false },
          bulkDelete: { isAccessible: false },
          ...eventActions(components),
        },
      },
    },
    {
      resource: { model: getModelByName("EventAward"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "created_at", direction: "asc" },
        listProperties: ["event", "user", "reward_label", "game_url", "steam_url", "status_label", "reason"],
        showProperties: ["event", "user", "reward_label", "game_url", "steam_url", "status_label", "reason", "delivered_at", "created_at"],
        filterProperties: ["event", "user", "status", "created_at"],
        // Labels come from EVENT_TRANSLATIONS: AdminJS v7 ignores `label` here.
        properties: {
          reward_label: virtual(1),
          game_url: linkField(components, 2),
          steam_url: linkField(components, 3),
          status_label: virtual(4),
          status: { availableValues: awardStatusOptions() },
          reward: HIDDEN,
          choice: HIDDEN,
          participant: HIDDEN,
          delivered_at: { components: dateMsk(components) },
          created_at: { components: dateMsk(components) },
        },
        actions: {
          ...READ_ONLY,
          list: { after: decorateAwards },
          show: { after: decorateAwards },
          ...awardActions(components),
        },
      },
    },
    {
      resource: { model: getModelByName("EventParticipant"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "joined_at", direction: "asc" },
        listProperties: ["event", "user", "steam_url", "steam_id", "joined_at"],
        showProperties: ["event", "user", "steam_url", "steam_id", "joined_at"],
        properties: {
          steam_url: linkField(components, 3),
          joined_at: { components: dateMsk(components) },
        },
        actions: {
          ...READ_ONLY,
          list: { after: decorateParticipants },
          show: { after: decorateParticipants },
          ...participantActions(),
        },
      },
    },
    ...Object.values(mechanics).flatMap((m) => m.adminResources()),
  ];
}

/**
 * AdminJS v7 takes button and resource names from the locale, not from `label`.
 * Only the events keys are added, so the rest of the panel keeps its current texts.
 */
export const EVENT_TRANSLATIONS = mergeTranslations({
  actions: {
    configure: "Настроить", queue: "Очередь призов",
    deliver: "Подарено", reject: "Отклонить", forfeit: "Аннулировать", changeSteamProfile: "Сменить профиль Steam",
    awards: "Призы →", plays: "Ходы →",
  },
  labels: {
    Event: "События", EventAward: "Выданные призы", EventParticipant: "Участники", "События": "События",
  },
  resources: {
    Event: {
      actions: { new: "Создать событие", edit: "Изменить", show: "Событие", list: "События" },
      properties: {
        title: "Название", description: "Описание", slug: "Адрес (slug)", frontend: "Оформление",
        mechanic: "Механика", phase: "Фаза", starts_at: "Начало", ends_at: "Конец", claim_ends_at: "Выбрать игру до",
        awards_fixed_at: "Призы зафиксированы", created_at: "Создано",
      },
    },
    EventAward: {
      actions: { show: "Приз", list: "Выданные призы" },
      properties: {
        event: "Событие", user: "Участник", reward_label: "Награда", game_url: "Игра", steam_url: "Профиль Steam",
        status: "Статус", status_label: "Статус", reason: "Причина", delivered_at: "Подарено", created_at: "Создан",
      },
    },
    EventParticipant: {
      actions: { show: "Участник", list: "Участники" },
      properties: { event: "Событие", user: "Пользователь", steam_url: "Профиль Steam", steam_id: "SteamID64", joined_at: "Вступил" },
    },
  },
}, Object.values(mechanics).map((m) => m.adminTranslations ?? {}));

function mergeTranslations(base, extras) {
  for (const extra of extras) {
    Object.assign(base.labels, extra.labels);
    Object.assign(base.resources, extra.resources);
  }
  return base;
}
