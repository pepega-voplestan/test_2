/** Read-only admin views over the points tables: «Очки» and «Ходы» (FR-045). */
import { getModelByName } from "@adminjs/prisma";
import { prisma } from "../../../db.js";
import { createLogger } from "../../../logger.js";

const log = createLogger("admin");

const NAV = { name: "События", icon: "Gift" };
const READ_ONLY = { new: { isAccessible: false }, edit: { isAccessible: false }, delete: { isAccessible: false }, bulkDelete: { isAccessible: false } };

/** After hook for «Ходы»: the outcome's label from the event's frozen rules. */
async function decorateSpins(response) {
  const records = response.records ?? (response.record ? [response.record] : []);
  try {
    const events = await prisma.event.findMany({ where: { id: { in: [...new Set(records.map((r) => r.params.event))] } }, select: { id: true, game_config: true } });
    const byId = new Map(events.map((e) => [e.id, e]));
    for (const r of records) {
      r.params.outcome = byId.get(r.params.event)?.game_config?.source?.outcomes?.[r.params.outcome_index]?.label ?? "";
    }
  } catch (err) {
    log.error({ err }, "spin labels failed");
  }
  return response;
}

export function adminResources() {
  return [
    {
      resource: { model: getModelByName("EventPointsScore"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "points", direction: "desc" },
        listProperties: ["event", "user", "points", "reached_points_at"],
        showProperties: ["event", "user", "points", "reached_points_at"],
        properties: { participant: { isVisible: false } },
        actions: READ_ONLY,
      },
    },
    {
      resource: { model: getModelByName("EventPointsSpin"), client: prisma },
      options: {
        navigation: NAV,
        sort: { sortBy: "created_at", direction: "desc" },
        listProperties: ["event", "user", "period_key", "outcome", "points", "created_at"],
        showProperties: ["event", "user", "period_key", "outcome", "outcome_index", "points", "idempotency_key", "created_at"],
        properties: {
          participant: { isVisible: false },
          period_key: { type: "date" },
          outcome: { type: "string", isVisible: { list: true, show: true, edit: false, filter: false } },
        },
        actions: { ...READ_ONLY, list: { after: decorateSpins }, show: { after: decorateSpins } },
      },
    },
  ];
}

export const adminTranslations = {
  labels: { EventPointsScore: "Очки", EventPointsSpin: "Ходы" },
  resources: {
    EventPointsScore: {
      actions: { show: "Очки участника", list: "Очки" },
      properties: { event: "Событие", user: "Участник", points: "Очки", reached_points_at: "Очки набраны" },
    },
    EventPointsSpin: {
      actions: { show: "Ход", list: "Ходы" },
      properties: {
        event: "Событие", user: "Участник", period_key: "День", outcome: "Исход", outcome_index: "Номер исхода",
        points: "Очки", idempotency_key: "Ключ запроса", created_at: "Время",
      },
    },
  },
};
