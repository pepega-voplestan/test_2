import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import {
  createUser, createEvent, createPrize, createParticipant, createAward, nextSteamId, steamProfileUrl, DEFAULT_EVENT_CONFIG,
} from "../fixtures/index.js";
import { clearEventCache, getEventBySlug } from "../../src/events/event-service.js";
import { configureEvent, prepareEventSave, editorState, eventQueue, AdminFormError } from "../../src/admin-event-actions.js";
import { deliver, reject, forfeit, changeSteamProfile } from "../../src/events/award-service.js";
import { STOP_NOW_TOLERANCE_MS } from "../../src/events/gate.js";

const HOUR = 3_600_000;
const prisma = () => getTestPrisma();

const PARTICIPATION = { top_list_size: 10, gifting_profile_url: "https://steamcommunity.com/id/vopley" };
const prizeRow = (over = {}) => ({ kind: "steam_gift", title: "Игра до 5 €", quantity: null, price_cap_minor: 500, currency: "EUR", award_rule: { type: "milestone", threshold: 300 }, meta: { store_country: "nl" }, ...over });
const form = (over = {}) => ({ game_config: DEFAULT_EVENT_CONFIG, eligibility: {}, participation: PARTICIPATION, prizes: [prizeRow()], ...over });

async function expectFormError(promise, field) {
  const err = await promise.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(AdminFormError);
  if (field) expect(Object.keys(err.fieldErrors)).toContain(field);
  return err;
}

const future = (t = Date.now()) => ({ starts_at: new Date(t + HOUR), ends_at: new Date(t + 2 * HOUR), claim_ends_at: new Date(t + 3 * HOUR) });
const draft = () => ({ starts_at: null, ends_at: null, claim_ends_at: null });
const claiming = (t = Date.now()) => ({ starts_at: new Date(t - 3 * HOUR), ends_at: new Date(t - HOUR), claim_ends_at: new Date(t + HOUR), awards_fixed_at: new Date(t - HOUR) });
const prizeForms = async (eventId) => (await editorState(eventId)).values.prizes;

beforeEach(async () => {
  await cleanDb();
  clearEventCache();
});
afterAll(async () => {
  await cleanDb();
  await disconnectDb();
});

describe("«Настроить» before the start", () => {
  it("saves every section and the editor reads them back", async () => {
    const e = await createEvent({ ...future() });
    await configureEvent(e.id, form({
      participation: { top_list_size: 0, gifting_profile_url: "https://steamcommunity.com/id/other" },
      eligibility: { min_shouts: 3 },
      prizes: [prizeRow(), prizeRow({ title: "Топ 1", award_rule: { type: "top", rank: 1 }, price_cap_minor: 10000, quantity: 1 })],
    }));
    const state = await editorState(e.id);
    expect(state.started).toBe(false);
    expect(state.values.participation).toEqual({ top_list_size: 0, gifting_profile_url: "https://steamcommunity.com/id/other" });
    expect(state.values.eligibility).toEqual({ min_shouts: 3 });
    expect(state.values.prizes).toHaveLength(2);
    expect((await prisma().eventPrize.findFirst({ where: { event_id: e.id, quantity: 1 } })).remaining).toBe(1);
    expect(state.mechanicForm.section).toBe("Правила");
    expect(state.platformForms.map((f) => f.group)).toEqual(["participation", "eligibility"]);
  });

  it("returns Russian field errors for bad outcomes, eligibility, top size and prizes", async () => {
    const e = await createEvent({ ...draft() });
    const bad = form({
      game_config: { ...DEFAULT_EVENT_CONFIG, source: { type: "weighted_draw", outcomes: [{ label: "", points: -1, weight: 0, jackpot: false }] } },
      eligibility: { min_shouts: -5 },
      participation: { ...PARTICIPATION, top_list_size: 51 },
      prizes: [prizeRow({ title: "" }), prizeRow(), prizeRow({ title: "x" })],
    });
    const err = await expectFormError(configureEvent(e.id, bad));
    const keys = Object.keys(err.fieldErrors);
    expect(keys.some((k) => k.startsWith("game_config."))).toBe(true);
    expect(keys).toEqual(expect.arrayContaining(["eligibility.min_shouts", "participation.top_list_size", "prizes.0.title", "prizes.2.award_rule"]));
    expect(Object.values(err.fieldErrors).every((m) => /[А-Яа-я]/.test(m))).toBe(true);
  });

  it("a draft without a start may be incomplete; with a start it must be ready", async () => {
    const d = await createEvent({ ...draft(), gifting_profile_url: null });
    await configureEvent(d.id, form({ eligibility: { registered_before: null }, participation: { ...PARTICIPATION, gifting_profile_url: null }, prizes: [] }));

    const e = await createEvent({ ...future() });
    const err = await expectFormError(configureEvent(e.id, form({ eligibility: { registered_before: null }, participation: { ...PARTICIPATION, gifting_profile_url: null } })));
    expect(Object.keys(err.fieldErrors)).toEqual(expect.arrayContaining(["eligibility.registered_before", "gifting_profile_url"]));
  });

  it("upserts prizes: an edited prize keeps its id, a removed one is retired, never deleted", async () => {
    const e = await createEvent({ ...future() });
    const keep = await createPrize(e.id, { title: "Старое", quantity: 3 });
    const drop = await createPrize(e.id, { award_rule: { type: "milestone", threshold: 500 } });
    await configureEvent(e.id, form({ prizes: [prizeRow({ id: keep.id, title: "Новое", quantity: 5 }), prizeRow({ award_rule: { type: "milestone", threshold: 900 }, quantity: 2 })] }));
    const rows = await prisma().eventPrize.findMany({ where: { event_id: e.id } });
    expect(rows).toHaveLength(3);
    expect(rows.find((p) => p.id === keep.id)).toMatchObject({ title: "Новое", quantity: 5, remaining: 5, retired_at: null });
    expect(rows.find((p) => p.id === drop.id).retired_at).not.toBeNull();
    expect(rows.find((p) => p.award_rule.threshold === 900).remaining).toBe(2);
    clearEventCache();
    expect((await getEventBySlug(e.slug)).prizes.map((p) => p.id)).not.toContain(drop.id);
  });
});

describe("«Настроить» after the start", () => {
  async function started() {
    const e = await createEvent();
    const prize = await createPrize(e.id, { title: "Игра до 5 €", quantity: 3 });
    return { e, prize };
  }

  it("freezes the game rules", async () => {
    const { e } = await started();
    const forms = await prizeForms(e.id);
    expect((await editorState(e.id)).started).toBe(true);
    const changed = { ...DEFAULT_EVENT_CONFIG, allowance: { per_period: 5, period: "calendar_day" } };
    await expectFormError(configureEvent(e.id, form({ game_config: changed, prizes: forms })), "game_config");
    await configureEvent(e.id, form({ prizes: forms }));
  });

  it("lets eligibility, top size and the gifting profile change", async () => {
    const { e } = await started();
    await configureEvent(e.id, form({ eligibility: { min_shouts: 2 }, participation: { top_list_size: 25, gifting_profile_url: "https://steamcommunity.com/id/new" }, prizes: await prizeForms(e.id) }));
    const row = await prisma().event.findUnique({ where: { id: e.id } });
    expect(row).toMatchObject({ top_list_size: 25, gifting_profile_url: "https://steamcommunity.com/id/new", eligibility: { min_shouts: 2 } });
  });

  it("prizes: allows a higher cap, more stock and a new title", async () => {
    const { e, prize } = await started();
    await configureEvent(e.id, form({ prizes: [{ ...(await prizeForms(e.id))[0], title: "Игра до 7 €", price_cap_minor: 700, quantity: 5 }] }));
    expect(await prisma().eventPrize.findUnique({ where: { id: prize.id } })).toMatchObject({ title: "Игра до 7 €", price_cap_minor: 700, quantity: 5, remaining: 5 });
  });

  it("prizes: refuses a lower cap, less stock, a new rule, a new prize and retiring one", async () => {
    const { e } = await started();
    const [p] = await prizeForms(e.id);
    await expectFormError(configureEvent(e.id, form({ prizes: [{ ...p, price_cap_minor: 400 }] })), "prizes.0.price_cap_minor");
    await expectFormError(configureEvent(e.id, form({ prizes: [{ ...p, quantity: 2 }] })), "prizes.0.quantity");
    await expectFormError(configureEvent(e.id, form({ prizes: [{ ...p, award_rule: { type: "milestone", threshold: 400 } }] })), "prizes.0");
    await expectFormError(configureEvent(e.id, form({ prizes: [p, prizeRow({ award_rule: { type: "milestone", threshold: 900 } })] })), "prizes.1");
    const err = await expectFormError(configureEvent(e.id, form({ prizes: [] })));
    expect(Object.keys(err.fieldErrors).some((k) => k.startsWith("prizes.retire."))).toBe(true);
  });
});

describe("the Event before hook", () => {
  it("keeps only the editable fields and fills a new event's mechanic", async () => {
    const { data, errors } = await prepareEventSave(null, { title: "Новое", slug: "new-event", game_config: "{}", eligibility: "{}", top_list_size: 3, awards_fixed_at: "2027-01-01" });
    expect(errors).toEqual({});
    expect(data).toEqual({ title: "Новое", slug: "new-event", mechanic: "points" });
  });

  it("refuses a reserved, prefixed or duplicate slug, and an unknown frontend", async () => {
    await createEvent({ slug: "taken" });
    for (const slug of ["settings", "admin-panel", "workers-x", "taken", "Bad Slug"]) {
      expect((await prepareEventSave(null, { title: "x", slug })).errors).toHaveProperty("slug");
    }
    expect((await prepareEventSave(null, { title: "x", slug: "ok-slug", frontend: "no-such" })).errors).toHaveProperty("frontend");
    expect((await prepareEventSave(null, { title: "x", slug: "ok-slug", frontend: "winter-wheel" })).errors).toEqual({});
  });

  it("refuses out-of-order dates", async () => {
    const t = Date.now();
    const { errors } = await prepareEventSave(null, { title: "x", slug: "x-ev", starts_at: new Date(t + 2 * HOUR).toISOString(), ends_at: new Date(t + HOUR).toISOString() });
    expect(errors).toHaveProperty("ends_at");
  });

  it("setting a start runs the readiness check, because the event goes live by itself", async () => {
    const e = await createEvent({ ...draft(), gifting_profile_url: null });
    await createPrize(e.id);
    const t = Date.now();
    const { errors } = await prepareEventSave(e, { starts_at: new Date(t + HOUR).toISOString() });
    expect(Object.keys(errors)).toEqual(expect.arrayContaining(["ends_at", "claim_ends_at", "gifting_profile_url"]));
    const ok = await prepareEventSave({ ...e, gifting_profile_url: "https://steamcommunity.com/id/vopley" }, {
      starts_at: new Date(t + HOUR).toISOString(), ends_at: new Date(t + 2 * HOUR).toISOString(), claim_ends_at: new Date(t + 3 * HOUR).toISOString(),
    });
    expect(ok.errors).toEqual({});
  });

  it("after the start: freezes the slug and passed dates, refuses a date moved into the past, allows a future date", async () => {
    const e = await createEvent({ prizes: [{}] });
    const now = new Date();
    expect((await prepareEventSave(e, { slug: "renamed" }, now)).errors).toHaveProperty("slug");
    expect((await prepareEventSave(e, { starts_at: new Date(now.getTime() + HOUR).toISOString() }, now)).errors).toHaveProperty("starts_at");
    expect((await prepareEventSave(e, { claim_ends_at: new Date(now.getTime() - HOUR).toISOString() }, now)).errors).toHaveProperty("claim_ends_at");
    expect((await prepareEventSave(e, { claim_ends_at: new Date(now.getTime() + 5 * HOUR).toISOString() }, now)).errors).toEqual({});
  });

  it("stop now: an ends_at within the tolerance in the past is clamped to now", async () => {
    const e = await createEvent({ prizes: [{}] });
    const now = new Date();
    const { data, errors } = await prepareEventSave(e, { ends_at: new Date(now.getTime() - 60_000).toISOString() }, now);
    expect(errors).toEqual({});
    expect(data.ends_at).toEqual(now);
    const tooOld = await prepareEventSave(e, { ends_at: new Date(now.getTime() - STOP_NOW_TOLERANCE_MS - 60_000).toISOString() }, now);
    expect(tooOld.errors).toHaveProperty("ends_at");
  });
});

describe("award actions", () => {
  async function setup(status = "chosen", { quantity = 2, dates = claiming() } = {}) {
    const event = await createEvent(dates);
    const prize = await createPrize(event.id, { quantity, remaining: quantity == null ? null : quantity - 1, price_cap_minor: 500 });
    const user = await createUser();
    const participant = await createParticipant(event.id, user.id, { points: 300 });
    const choice = status === "pending_choice" ? undefined : { app_id: 10, app_url: "https://store.steampowered.com/app/10/", app_name: "Игра", price_minor: 400, price_currency: "EUR", price_unchecked: false };
    const award = await createAward({ eventId: event.id, userId: user.id, prizeId: prize.id, status, choice, target: participant.kind_data });
    return { event, prize, user, participant, award };
  }
  const notes = (userId, type) => prisma().notification.findMany({ where: { user_id: userId, type } });

  it("«Подарено» needs a chosen game and notifies with a payload", async () => {
    const pending = await setup("pending_choice");
    await expect(deliver(pending.award.id)).rejects.toMatchObject({ status: 409 });
    const { award, user } = await setup("chosen");
    await deliver(award.id);
    expect((await prisma().eventAward.findUnique({ where: { id: award.id } })).status).toBe("delivered");
    const [n] = await notes(user.id, "event_award_delivered");
    expect(n.payload).toEqual({ event_award_id: award.id });
  });

  it("«Отклонить» leaves the award rejected with the reason and notifies", async () => {
    const { award, user } = await setup("chosen");
    await reject(award.id, "Игра недоступна в регионе");
    expect(await prisma().eventAward.findUnique({ where: { id: award.id } })).toMatchObject({ status: "rejected", reason: "Игра недоступна в регионе" });
    const [n] = await notes(user.id, "event_award_rejected");
    expect(n.payload).toEqual({ event_award_id: award.id, reason: "Игра недоступна в регионе" });
  });

  it("«Аннулировать» forfeits any live award with reason admin, returns the stock and notifies", async () => {
    for (const status of ["pending_choice", "chosen", "rejected"]) {
      const { award, prize, user } = await setup(status);
      await forfeit(award.id, "Нарушение правил");
      expect(await prisma().eventAward.findUnique({ where: { id: award.id } })).toMatchObject({ status: "forfeited", forfeit_reason: "admin", reason: "Нарушение правил" });
      expect((await prisma().eventPrize.findUnique({ where: { id: prize.id } })).remaining).toBe(2);
      const [n] = await notes(user.id, "event_award_forfeited");
      expect(n.payload).toEqual({ event_award_id: award.id, reason: "Нарушение правил" });
    }
  });

  it("«Аннулировать» refuses a delivered or already forfeited award; an unlimited prize stays unlimited", async () => {
    const delivered = await setup("delivered");
    await expect(forfeit(delivered.award.id, "Причина")).rejects.toThrow();
    const unlimited = await setup("chosen", { quantity: null });
    await forfeit(unlimited.award.id, "Причина");
    expect((await prisma().eventPrize.findUnique({ where: { id: unlimited.prize.id } })).remaining).toBeNull();
    await expect(forfeit(unlimited.award.id, "Причина")).rejects.toThrow();
  });

  it("award actions are refused outside claiming", async () => {
    const { award } = await setup("chosen", { dates: {} });
    await expect(deliver(award.id)).rejects.toMatchObject({ status: 410 });
    await expect(forfeit(award.id, "Причина")).rejects.toMatchObject({ status: 410 });
  });

  it("«Сменить профиль Steam» updates the participant and every live award, not delivered ones; a taken profile is 409", async () => {
    const { event, prize, user, participant, award } = await setup("chosen");
    const done = await createAward({ eventId: event.id, userId: user.id, prizeId: prize.id, status: "delivered", target: participant.kind_data });
    const next = nextSteamId();
    const res = await changeSteamProfile(award.id, { url: steamProfileUrl(next), steam_id: next });
    expect(res.awards_updated).toBe(1);
    expect(await prisma().eventParticipant.findUnique({ where: { id: participant.id } })).toMatchObject({ steam_id: next, kind_data: { steam: { url: steamProfileUrl(next) } } });
    expect((await prisma().eventAward.findUnique({ where: { id: award.id } })).target.steam.url).toBe(steamProfileUrl(next));
    expect((await prisma().eventAward.findUnique({ where: { id: done.id } })).target).toEqual(participant.kind_data);

    const other = await createUser();
    const taken = await createParticipant(event.id, other.id);
    await expect(changeSteamProfile(award.id, { url: steamProfileUrl(taken.steam_id), steam_id: taken.steam_id })).rejects.toMatchObject({ status: 409, message: "Этот профиль Steam уже участвует" });
  });

  it("the queue lists live awards by cap, highest first, with display fields", async () => {
    const event = await createEvent(claiming());
    const low = await createPrize(event.id, { price_cap_minor: 500 });
    const high = await createPrize(event.id, { title: "Топ", price_cap_minor: 10000, award_rule: { type: "top", rank: 1 } });
    const a = await createUser();
    const b = await createUser();
    const pa = await createParticipant(event.id, a.id);
    await createAward({ eventId: event.id, userId: a.id, prizeId: low.id, target: pa.kind_data });
    await createAward({ eventId: event.id, userId: b.id, prizeId: high.id, status: "chosen", choice: { app_id: 1, app_url: "https://store.steampowered.com/app/1/", app_name: "X", price_minor: 12000, price_currency: "EUR" } });
    await createAward({ eventId: event.id, userId: b.id, prizeId: low.id, status: "delivered" });
    const queue = await eventQueue(event.id);
    expect(queue.map((r) => r.username)).toEqual([b.username, a.username]);
    expect(queue[0]).toMatchObject({ status: "chosen", game: "X", price: "120 € — выше лимита" });
    expect(queue[1].target_url).toBe(pa.kind_data.steam.url);
    expect(queue[0]).not.toHaveProperty("void");
  });
});
