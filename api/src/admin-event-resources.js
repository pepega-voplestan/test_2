/** AdminJS resources for the events platform (contracts/admin-and-jobs.md, "AdminJS resources"). */
import { ValidationError } from "adminjs";
import { getModelByName } from "@adminjs/prisma";
import { prisma } from "./db.js";
import { clearEventCache } from "./events/event-service.js";
import { dbClock } from "./events/locks.js";
import { mechanicOptions } from "./events/mechanics/index.js";
import { FRONTENDS } from "./events/frontends.js";
import {
  DATE_FIELDS, prepareEventSave, eventActions, awardActions, participantActions,
  decorateEvents, decorateAwards, decorateParticipants,
} from "./admin-event-actions.js";

const NAV = { name: "События", icon: "Gift" };
const READ_ONLY = { new: { isAccessible: false }, edit: { isAccessible: false }, delete: { isAccessible: false }, bulkDelete: { isAccessible: false } };
const HIDDEN = { isVisible: false };
const virtual = (position) => ({ type: "string", isVisible: { list: true, show: true, edit: false, filter: false }, position });

const FRONTEND_LABELS = { "winter-wheel": "Зимнее колесо" };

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
        showProperties: ["title", "description", "slug", "mechanic", "frontend", "phase", ...DATE_FIELDS, "awards_fixed_at", "unclaimed_forfeited_at", "created_at"],
        editProperties: ["title", "description", "mechanic", "slug", "frontend", ...DATE_FIELDS],
        properties: {
          id: { isVisible: false },
          description: { type: "textarea", isRequired: false },
          mechanic: { availableValues: mechanicOptions(), components: { edit: components.EventMechanicField } },
          frontend: {
            isRequired: false,
            availableValues: FRONTENDS.map((value) => ({ value, label: FRONTEND_LABELS[value] ?? value })),
            description: "Пусто — обычная страница события.",
          },
          ends_at: { description: "Чтобы остановить идущее событие, поставьте текущее время." },
          phase: virtual(5),
          game_config: HIDDEN, eligibility: HIDDEN, gifting_profile_url: HIDDEN, top_list_size: HIDDEN,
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
      resource: { model: getModelByName("EventPrize"), client: prisma },
      options: {
        navigation: NAV,
        listProperties: ["event", "kind", "title", "award_rule", "price_cap_minor", "quantity", "remaining", "retired_at"],
        actions: READ_ONLY,
      },
    },
    {
      resource: { model: getModelByName("EventAward"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "created_at", direction: "asc" },
        listProperties: ["user", "prize_label", "game", "price", "target_url", "status_label", "reason", "forfeit_reason"],
        showProperties: ["user", "prize_label", "game", "price", "target_url", "status_label", "reason", "forfeit_reason", "delivered_at", "created_at"],
        // Labels come from EVENT_TRANSLATIONS: AdminJS v7 ignores `label` here.
        properties: {
          prize_label: virtual(1),
          game: virtual(2),
          price: virtual(3),
          target_url: virtual(4),
          status_label: virtual(5),
          forfeit_reason: {
            availableValues: [{ value: "claim_expired", label: "Срок получения истёк" }, { value: "admin", label: "Аннулирован администрацией" }],
          },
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
        sort: { sortBy: "points", direction: "desc" },
        listProperties: ["event", "user", "points", "place", "steam_url", "steam_id", "joined_at"],
        showProperties: ["event", "user", "points", "place", "steam_url", "steam_id", "reached_points_at", "last_action_at", "joined_at"],
        properties: {
          place: virtual(4),
          steam_url: virtual(5),
          kind_data: HIDDEN,
          state: HIDDEN,
        },
        actions: {
          ...READ_ONLY,
          list: { after: decorateParticipants },
          show: { after: decorateParticipants },
          ...participantActions(),
        },
      },
    },
    {
      resource: { model: getModelByName("EventAction"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "created_at", direction: "desc" },
        listProperties: ["event", "user", "period_key", "points_delta", "result", "created_at"],
        actions: READ_ONLY,
      },
    },
  ];
}

/**
 * AdminJS v7 takes button and resource names from the locale, not from `label`.
 * Only the events keys are added, so the rest of the panel keeps its current texts.
 */
export const EVENT_TRANSLATIONS = {
  actions: {
    configure: "Настроить", queue: "Очередь призов",
    deliver: "Подарено", reject: "Отклонить", forfeit: "Аннулировать", changeSteamProfile: "Сменить профиль Steam",
    actions: "Ходы →",
  },
  labels: {
    Event: "События", EventPrize: "Призы", EventAward: "Выданные призы", EventParticipant: "Участники",
    EventAction: "Ходы", "События": "События",
  },
  resources: {
    Event: {
      actions: { new: "Создать событие", edit: "Изменить", show: "Событие", list: "События" },
      properties: {
        title: "Название", description: "Описание", slug: "Адрес (slug)", frontend: "Оформление",
        mechanic: "Механика", phase: "Фаза", starts_at: "Начало", ends_at: "Конец", claim_ends_at: "Получить приз до",
        awards_fixed_at: "Призы зафиксированы", unclaimed_forfeited_at: "Неполученные аннулированы", created_at: "Создано",
      },
    },
    EventAward: {
      actions: { show: "Приз", list: "Выданные призы" },
      properties: {
        user: "Участник", prize_label: "Приз", game: "Игра", price: "Цена", target_url: "Профиль Steam",
        status_label: "Статус", reason: "Причина", forfeit_reason: "Причина аннулирования", delivered_at: "Подарено", created_at: "Создан",
      },
    },
    EventParticipant: {
      actions: { show: "Участник", list: "Участники" },
      properties: {
        event: "Событие", user: "Пользователь", points: "Очки", place: "Место", steam_url: "Профиль Steam", steam_id: "SteamID64",
        reached_points_at: "Очки набраны", last_action_at: "Последний ход", joined_at: "Вступил",
      },
    },
  },
};
