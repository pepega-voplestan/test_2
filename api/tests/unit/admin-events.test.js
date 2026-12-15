import { describe, it, expect, vi, beforeAll } from "vitest";

// AdminJS wiring of the events resources (contract, "General rules"). The rules
// themselves are tested against the database in tests/integration/events-admin.test.js.
const { capturedConfig } = vi.hoisted(() => ({ capturedConfig: { value: null } }));

vi.mock("adminjs", () => {
  function AdminJS(config) {
    capturedConfig.value = config;
  }
  AdminJS.registerAdapter = vi.fn();
  class ComponentLoader {
    add(name) { return name; }
  }
  class ValidationError extends Error {
    constructor(propertyErrors) { super("ValidationError"); this.propertyErrors = propertyErrors; }
  }
  return { default: AdminJS, ComponentLoader, ValidationError };
});
vi.mock("@adminjs/express", () => ({ default: { buildAuthenticatedRouter: vi.fn(() => "router") } }));
vi.mock("@adminjs/prisma", () => ({ Database: {}, Resource: {}, getModelByName: vi.fn((name) => ({ __modelName: name })) }));

const actions = vi.hoisted(() => ({
  deliver: vi.fn(),
  forfeit: vi.fn(),
}));
vi.mock("../../src/events/award-service.js", async (orig) => ({ ...(await orig()), ...actions }));

import { setupAdmin } from "../../src/admin.js";
import { guarded } from "../../src/admin-event-actions.js";
import { EventError } from "../../src/events/errors.js";

const resource = (name) => capturedConfig.value.resources.find((r) => r.resource.model.__modelName === name);
const context = (params = {}) => ({ currentAdmin: { email: "admin@test.local" }, record: { params, toJSON: () => ({ params }) } });

describe("events admin resources", () => {
  beforeAll(async () => {
    Object.assign(process.env, {
      ADMIN_EMAIL: "admin@test.local",
      ADMIN_PASSWORD_HASH: "$2b$10$aaaaaaaaaaaaaaaaaaaaaaXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      ADMIN_COOKIE_SECRET: "a-secret-that-is-at-least-32-chars!",
    });
    await setupAdmin();
  });

  it("registers every event resource", () => {
    for (const name of ["Event", "EventPrize", "EventAward", "EventParticipant", "EventAction"]) {
      expect(resource(name)).toBeTruthy();
    }
    expect(resource("EventAuditLog")).toBeUndefined();
    expect(resource("EventEmailOutbox")).toBeUndefined();
  });

  it("never deletes: delete and bulkDelete are off everywhere, new only on Event", () => {
    for (const name of ["Event", "EventPrize", "EventAward", "EventParticipant", "EventAction"]) {
      const a = resource(name).options.actions;
      expect(a.delete.isAccessible).toBe(false);
      expect(a.bulkDelete.isAccessible).toBe(false);
      if (name !== "Event") expect(a.new.isAccessible).toBe(false);
    }
  });

  it("Event offers one «Настроить», the queue, and hides the jsonb fields", () => {
    const { actions: a, properties } = resource("Event").options;
    for (const name of ["configure", "queue"]) expect(a[name]).toBeTruthy();
    for (const name of ["override", "publish", "cancel", "recalculateWinners"]) expect(a[name]).toBeUndefined();
    for (const f of ["game_config", "eligibility", "gifting_profile_url", "top_list_size"]) expect(properties[f].isVisible).toBe(false);
    expect(a.new.before).toBeTypeOf("function");
    expect(a.edit.before).toBeTypeOf("function");
  });

  it("configure is always offered; the queue only once awards are fixed", () => {
    const a = resource("Event").options.actions;
    expect(a.configure.isVisible).toBeUndefined();
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(a.queue.isVisible({ record: { params: { awards_fixed_at: null } } })).toBe(false);
    expect(a.queue.isVisible({ record: { params: { awards_fixed_at: past } } })).toBe(true);
  });

  it("the frontend is picked from the known list", () => {
    const { editProperties, properties } = resource("Event").options;
    expect(editProperties).toContain("frontend");
    expect(properties.frontend.availableValues.map((v) => v.value)).toEqual(["winter-wheel"]);
  });

  it("the create form offers the mechanic, listing every registered mechanic by its Russian name", () => {
    const { editProperties, properties } = resource("Event").options;
    expect(editProperties).toContain("mechanic");
    expect(properties.mechanic.availableValues).toEqual([{ value: "points", label: "Очки" }]);
    expect(properties.mechanic.components.edit).toBe("EventMechanicField");
  });

  it("Award and Participant actions are registered", () => {
    const award = resource("EventAward").options.actions;
    for (const name of ["deliver", "reject", "forfeit", "changeSteamProfile"]) expect(award[name]).toBeTruthy();
    for (const name of ["manualCheck", "checkPrices"]) expect(award[name]).toBeUndefined();
    const participant = resource("EventParticipant").options.actions;
    expect(participant.actions).toBeTruthy();
    for (const name of ["disqualify", "reinstate", "changeTarget"]) expect(participant[name]).toBeUndefined();
  });

  it("«Подарено», «Отклонить» are offered only for a chosen award; «Аннулировать» for any live one", () => {
    const a = resource("EventAward").options.actions;
    const rec = (status) => ({ record: { params: { status } } });
    expect(a.deliver.isVisible(rec("chosen"))).toBe(true);
    expect(a.deliver.isVisible(rec("pending_choice"))).toBe(false);
    for (const s of ["pending_choice", "chosen", "rejected"]) expect(a.forfeit.isVisible(rec(s))).toBe(true);
    for (const s of ["delivered", "forfeited"]) expect(a.forfeit.isVisible(rec(s))).toBe(false);
  });

  it("a service error becomes a notice, never an exception", async () => {
    actions.forfeit.mockRejectedValueOnce(new EventError(409, "Приз уже аннулирован"));
    const res = await resource("EventAward").options.actions.forfeit.handler({ method: "post", payload: { reason: "Нарушение правил" } }, {}, context({ id: "a1" }));
    expect(res.notice).toEqual({ message: "Приз уже аннулирован", type: "error" });
  });

  it("an unexpected error also becomes a notice", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    actions.deliver.mockRejectedValueOnce(new Error("db down"));
    const res = await resource("EventAward").options.actions.deliver.handler({ method: "post" }, {}, context({ id: "a1" }));
    expect(res.notice).toEqual({ message: "Не удалось выполнить действие", type: "error" });
    spy.mockRestore();
  });

  it("reject requires a reason of 3 to 300 characters", async () => {
    const res = await resource("EventAward").options.actions.reject.handler({ method: "post", payload: { reason: "a" } }, {}, context({ id: "a1" }));
    expect(res.fieldErrors.reason).toBe("От 3 до 300 символов");
  });

  it("guarded passes a success message through as a notice", async () => {
    const res = await guarded(async () => "Готово")({}, {}, context());
    expect(res.notice).toEqual({ message: "Готово", type: "success" });
  });
});
