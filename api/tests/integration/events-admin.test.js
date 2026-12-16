import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import {
  createUser, createEvent, createParticipant, createAward, nextSteamId, steamProfileUrl, DEFAULT_EVENT_CONFIG, DEFAULT_REWARDS,
} from "../fixtures/index.js";
import { clearEventCache, getEventBySlug } from "../../src/events/event-service.js";
import { configureEvent, prepareEventSave, editorState, eventQueue, AdminFormError, QUEUE_HINT, decorateEvents } from "../../src/admin-event-actions.js";
import { deliver, reject, forfeit, changeSteamProfile, REJECT_CLOSED } from "../../src/events/award-service.js";
import { STOP_NOW_TOLERANCE_MS } from "../../src/events/gate.js";

const HOUR = 3_600_000;
const prisma = () => getTestPrisma();

const GIFTING = { gifting_profile_url: "https://steamcommunity.com/id/vopley" };
const TOP = { top_rank: 1, title: "Победитель", cap_minor: 10000 };
const form = (over = {}) => ({ game_config: DEFAULT_EVENT_CONFIG, eligibility: {}, gifting: GIFTING, ...over });

async function expectFormError(promise, field) {
  const err = await promise.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(AdminFormError);
  if (field) expect(Object.keys(err.fieldErrors)).toContain(field);
  return err;
}

const future = (t = Date.now()) => ({ starts_at: new Date(t + HOUR), ends_at: new Date(t + 2 * HOUR), claim_ends_at: new Date(t + 3 * HOUR) });
const draft = () => ({ starts_at: null, ends_at: null, claim_ends_at: null });
const claiming = (t = Date.now()) => ({ starts_at: new Date(t - 3 * HOUR), ends_at: new Date(t - HOUR), claim_ends_at: new Date(t + HOUR), awards_fixed_at: new Date(t - HOUR) });
const delivering = (t = Date.now()) => ({ starts_at: new Date(t - 5 * HOUR), ends_at: new Date(t - 3 * HOUR), claim_ends_at: new Date(t - HOUR), awards_fixed_at: new Date(t - 3 * HOUR) });

beforeEach(async () => {
  await cleanDb();
  clearEventCache();
});
afterAll(async () => {
  await cleanDb();
  await disconnectDb();
});

describe("«Настроить» before the start", () => {
  it("saves every section, rewards inside the rules, and the editor reads them back", async () => {
    const e = await createEvent({ ...future() });
    const game_config = { ...DEFAULT_EVENT_CONFIG, rewards: [...DEFAULT_REWARDS, TOP], top_list_size: 0 };
    await configureEvent(e.id, form({ game_config, gifting: { gifting_profile_url: "https://steamcommunity.com/id/other" }, eligibility: { min_shouts: 3 } }));
    const state = await editorState(e.id);
    expect(state.started).toBe(false);
    expect(state.values.game_config).toEqual(game_config);
    expect(state.values.gifting).toEqual({ gifting_profile_url: "https://steamcommunity.com/id/other" });
    expect(state.values.eligibility).toEqual({ min_shouts: 3 });
    expect(state.mechanicForm.section).toBe("Правила");
    expect(state.mechanicForm.fields.map((f) => f.key)).toContain("rewards");
    expect(state.editableAfterStart).toEqual(["top_list_size"]);
    expect(state.platformForms.map((f) => f.group)).toEqual(["gifting", "eligibility"]);
  });

  it("a new event's editor starts from the mechanic's empty rules", async () => {
    const e = await createEvent({ ...draft(), game_config: {} });
    await prisma().event.update({ where: { id: e.id }, data: { game_config: {} } });
    expect((await editorState(e.id)).values.game_config).toMatchObject({ rewards: [], top_list_size: 10 });
  });

  it("returns Russian field errors for bad outcomes, rewards, top size and eligibility", async () => {
    const e = await createEvent({ ...draft() });
    const bad = form({
      game_config: {
        ...DEFAULT_EVENT_CONFIG,
        source: { type: "weighted_draw", outcomes: [{ label: "", points: -1, weight: 0, jackpot: false }] },
        rewards: [{ title: "", cap_minor: 500, min_points: 300 }, { title: "x", cap_minor: 500, min_points: 300 }, { title: "y", cap_minor: 0, top_rank: 1, min_points: 5 }],
        top_list_size: 51,
      },
      eligibility: { min_shouts: -5 },
    });
    const err = await expectFormError(configureEvent(e.id, bad));
    const keys = Object.keys(err.fieldErrors);
    expect(keys).toEqual(expect.arrayContaining(["game_config.rewards.0.title", "game_config.rewards.1.min_points", "game_config.rewards.2.cap_minor", "game_config.top_list_size", "eligibility.min_shouts"]));
    expect(keys.some((k) => k.startsWith("game_config.source."))).toBe(true);
    expect(Object.values(err.fieldErrors).every((m) => /[А-Яа-я]/.test(m))).toBe(true);
  });

  it("a draft without a start may be incomplete; with a start it must be ready", async () => {
    const d = await createEvent({ ...draft(), gifting_profile_url: null });
    await configureEvent(d.id, form({ eligibility: { registered_before: null }, gifting: { gifting_profile_url: null } }));

    const e = await createEvent({ ...future() });
    const err = await expectFormError(configureEvent(e.id, form({ eligibility: { registered_before: null }, gifting: { gifting_profile_url: null } })));
    expect(Object.keys(err.fieldErrors)).toEqual(expect.arrayContaining(["eligibility.registered_before", "gifting.gifting_profile_url"]));
  });

  it("needs at least one reward", async () => {
    const e = await createEvent({ ...draft() });
    const err = await expectFormError(configureEvent(e.id, form({ game_config: { ...DEFAULT_EVENT_CONFIG, rewards: [] } })), "game_config.rewards");
    expect(err.fieldErrors["game_config.rewards"]).toBe("Добавьте хотя бы одну награду");
  });

  it("a «Зарегистрирован до» date is stored as the instant sent", async () => {
    const e = await createEvent({ ...future() });
    await configureEvent(e.id, form({ eligibility: { registered_before: "2026-12-19T21:00:00.000Z" } }));
    expect((await prisma().event.findUnique({ where: { id: e.id } })).eligibility).toEqual({ registered_before: "2026-12-19T21:00:00.000Z" });
  });
});

describe("«Настроить» after the start", () => {
  it("freezes the rules and rewards", async () => {
    const e = await createEvent();
    expect((await editorState(e.id)).started).toBe(true);
    const changes = [
      { ...DEFAULT_EVENT_CONFIG, allowance: { per_period: 5, period: "calendar_day" } },
      { ...DEFAULT_EVENT_CONFIG, rewards: [{ ...DEFAULT_REWARDS[0], cap_minor: 700 }] },
      { ...DEFAULT_EVENT_CONFIG, rewards: [...DEFAULT_REWARDS, TOP] },
    ];
    for (const game_config of changes) await expectFormError(configureEvent(e.id, form({ game_config })), "game_config");
    await configureEvent(e.id, form());
  });

  it("lets the top list size, eligibility and the gifting profile change", async () => {
    const e = await createEvent();
    await configureEvent(e.id, form({ game_config: { ...DEFAULT_EVENT_CONFIG, top_list_size: 25 }, eligibility: { min_shouts: 2 }, gifting: { gifting_profile_url: "https://steamcommunity.com/id/new" } }));
    const row = await prisma().event.findUnique({ where: { id: e.id } });
    expect(row).toMatchObject({ gifting_profile_url: "https://steamcommunity.com/id/new", eligibility: { min_shouts: 2 } });
    expect(row.game_config).toEqual({ ...DEFAULT_EVENT_CONFIG, top_list_size: 25 });
  });
});

describe("the Event before hook", () => {
  it("keeps only the editable fields and fills a new event's mechanic", async () => {
    const { data, errors } = await prepareEventSave(null, { title: "Новое", slug: "new-event", game_config: "{}", eligibility: "{}", awards_fixed_at: "2027-01-01" });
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

  it("the mechanic is set at creation and refused on any later edit, started or not", async () => {
    expect((await prepareEventSave(null, { title: "x", slug: "x-ev", mechanic: "quiz" })).errors).toHaveProperty("mechanic");
    const e = await createEvent({ ...draft() });
    expect((await prepareEventSave(e, { mechanic: "points" })).errors).toEqual({});
    const { errors } = await prepareEventSave(e, { mechanic: "quiz" });
    expect(errors.mechanic).toBe("Механику события нельзя изменить после создания");
  });

  it("refuses out-of-order dates", async () => {
    const t = Date.now();
    const { errors } = await prepareEventSave(null, { title: "x", slug: "x-ev", starts_at: new Date(t + 2 * HOUR).toISOString(), ends_at: new Date(t + HOUR).toISOString() });
    expect(errors).toHaveProperty("ends_at");
  });

  it("keeps a submitted instant as is (the МСК field sends UTC)", async () => {
    const { data } = await prepareEventSave(null, { title: "x", slug: "x-ev", starts_at: "2027-01-03T09:00:00.000Z" });
    expect(data.starts_at.toISOString()).toBe("2027-01-03T09:00:00.000Z");
  });

  it("setting a start runs the readiness check, because the event goes live by itself", async () => {
    const e = await createEvent({ ...draft(), gifting_profile_url: null });
    const t = Date.now();
    const { errors } = await prepareEventSave(e, { starts_at: new Date(t + HOUR).toISOString() });
    expect(Object.keys(errors)).toEqual(expect.arrayContaining(["ends_at", "claim_ends_at", "gifting_profile_url"]));
    const ok = await prepareEventSave({ ...e, gifting_profile_url: "https://steamcommunity.com/id/vopley" }, {
      starts_at: new Date(t + HOUR).toISOString(), ends_at: new Date(t + 2 * HOUR).toISOString(), claim_ends_at: new Date(t + 3 * HOUR).toISOString(),
    });
    expect(ok.errors).toEqual({});
  });

  it("after the start: freezes the slug and passed dates, refuses a date moved into the past, allows a future date", async () => {
    const e = await createEvent();
    const now = new Date();
    expect((await prepareEventSave(e, { slug: "renamed" }, now)).errors).toHaveProperty("slug");
    expect((await prepareEventSave(e, { starts_at: new Date(now.getTime() + HOUR).toISOString() }, now)).errors).toHaveProperty("starts_at");
    expect((await prepareEventSave(e, { claim_ends_at: new Date(now.getTime() - HOUR).toISOString() }, now)).errors).toHaveProperty("claim_ends_at");
    expect((await prepareEventSave(e, { claim_ends_at: new Date(now.getTime() + 5 * HOUR).toISOString() }, now)).errors).toEqual({});
  });

  it("stop now: an ends_at within the tolerance in the past is clamped to now", async () => {
    const e = await createEvent();
    const now = new Date();
    const { data, errors } = await prepareEventSave(e, { ends_at: new Date(now.getTime() - 60_000).toISOString() }, now);
    expect(errors).toEqual({});
    expect(data.ends_at).toEqual(now);
    const tooOld = await prepareEventSave(e, { ends_at: new Date(now.getTime() - STOP_NOW_TOLERANCE_MS - 60_000).toISOString() }, now);
    expect(tooOld.errors).toHaveProperty("ends_at");
  });
});

describe("award actions", () => {
  const CHOICE = { app_id: 10, app_url: "https://store.steampowered.com/app/10/" };
  async function setup(status = "chosen", { dates = claiming(), reward } = {}) {
    const event = await createEvent(dates);
    const user = await createUser();
    const participant = await createParticipant(event.id, user.id, { points: 300 });
    const award = await createAward({ eventId: event.id, userId: user.id, status, reward, choice: status === "pending_choice" ? undefined : CHOICE });
    return { event, user, participant, award };
  }
  const notes = (userId, type) => prisma().notification.findMany({ where: { user_id: userId, type } });

  it("«Подарено» needs a chosen game and notifies with a payload", async () => {
    const pending = await setup("pending_choice");
    await expect(deliver(pending.award.id)).rejects.toMatchObject({ status: 409 });
    const { award, user } = await setup("chosen");
    await deliver(award.id);
    const row = await prisma().eventAward.findUnique({ where: { id: award.id } });
    expect(row.status).toBe("delivered");
    expect(row.delivered_at).not.toBeNull();
    const [n] = await notes(user.id, "event_award_delivered");
    expect(n.payload).toEqual({ event_award_id: award.id });
  });

  it("«Отклонить» leaves the award rejected with the reason and notifies", async () => {
    const { award, user } = await setup("chosen");
    await reject(award.id, "Игра дороже лимита");
    expect(await prisma().eventAward.findUnique({ where: { id: award.id } })).toMatchObject({ status: "rejected", reason: "Игра дороже лимита" });
    const [n] = await notes(user.id, "event_award_rejected");
    expect(n.payload).toEqual({ event_award_id: award.id, reason: "Игра дороже лимита" });
  });

  it("«Аннулировать» forfeits any open award with the reason and notifies", async () => {
    for (const status of ["pending_choice", "chosen", "rejected"]) {
      const { award, user } = await setup(status);
      await forfeit(award.id, "Нарушение правил");
      expect(await prisma().eventAward.findUnique({ where: { id: award.id } })).toMatchObject({ status: "forfeited", reason: "Нарушение правил" });
      const [n] = await notes(user.id, "event_award_forfeited");
      expect(n.payload).toEqual({ event_award_id: award.id, reason: "Нарушение правил" });
    }
  });

  it("«Аннулировать» refuses a delivered or already forfeited award", async () => {
    const delivered = await setup("delivered");
    await expect(forfeit(delivered.award.id, "Причина")).rejects.toMatchObject({ status: 409 });
    const { award } = await setup("chosen");
    await forfeit(award.id, "Причина");
    await expect(forfeit(award.id, "Причина")).rejects.toMatchObject({ status: 409 });
  });

  it("after «Выбрать игру до»: «Подарено» and «Аннулировать» still work, «Отклонить» is refused with the reason", async () => {
    const a = await setup("chosen", { dates: delivering() });
    await expect(reject(a.award.id, "Дороже лимита")).rejects.toMatchObject({ status: 409, message: REJECT_CLOSED });
    await deliver(a.award.id);
    const b = await setup("pending_choice", { dates: delivering() });
    await forfeit(b.award.id, "Не выбрал игру");
    expect((await prisma().eventAward.findUnique({ where: { id: b.award.id } })).status).toBe("forfeited");
  });

  it("award actions need the awards to be fixed", async () => {
    const t = Date.now();
    const { award } = await setup("chosen", { dates: { ...claiming(t), awards_fixed_at: null } });
    await expect(deliver(award.id)).rejects.toMatchObject({ status: 409 });
  });

  it("a status change shows at once: the event hides after its last open award is final", async () => {
    const { event, award } = await setup("chosen", { dates: delivering() });
    expect(await getEventBySlug(event.slug)).toMatchObject({ open_awards: 1 });
    await deliver(award.id);
    expect(await getEventBySlug(event.slug)).toMatchObject({ open_awards: 0 });
  });

  it("«Сменить профиль Steam» updates the participant in any phase after fixing; a taken profile is 409", async () => {
    const { event, participant, award } = await setup("chosen", { dates: delivering() });
    const next = nextSteamId();
    const me = await changeSteamProfile(award.id, { url: steamProfileUrl(next), steam_id: next });
    expect(me).toEqual({ steam_url: steamProfileUrl(next) });
    expect((await prisma().eventParticipant.findUnique({ where: { id: participant.id } })).steam_id).toBe(next);

    const other = await createUser();
    const taken = await createParticipant(event.id, other.id);
    await expect(changeSteamProfile(award.id, { url: steamProfileUrl(taken.steam_id), steam_id: taken.steam_id })).rejects.toMatchObject({ status: 409, message: "Этот профиль Steam уже участвует" });
  });

  it("the queue lists open awards by cap, highest first, then oldest, with the reward, game and Steam links", async () => {
    const event = await createEvent(claiming());
    const [a, b, c] = [await createUser(), await createUser(), await createUser()];
    const pa = await createParticipant(event.id, a.id);
    const pb = await createParticipant(event.id, b.id);
    await createParticipant(event.id, c.id);
    await createAward({ eventId: event.id, userId: a.id });
    await createAward({ eventId: event.id, userId: b.id, reward: TOP, status: "chosen", choice: CHOICE });
    await createAward({ eventId: event.id, userId: c.id, status: "delivered", choice: CHOICE });
    const queue = await eventQueue(event.id);
    expect(queue.map((r) => r.username)).toEqual([b.username, a.username]);
    expect(queue[0]).toEqual({
      id: expect.any(String), status: "chosen", reason: null, username: b.username,
      reward_label: "Победитель (до 100 €)", cap_minor: 10000, game_url: CHOICE.app_url, steam_url: steamProfileUrl(pb.steam_id),
    });
    expect(queue[1]).toMatchObject({ reward_label: "Игра до 5 €", game_url: "", steam_url: steamProfileUrl(pa.steam_id) });
    expect(QUEUE_HINT).toBe("Проверьте цену в Steam перед «Подарено»; если игра дороже лимита — «Отклонить»");
  });

  it("the admin phase label shows «Выдача призов» while awards are open after «Выбрать игру до»", async () => {
    const { event } = await setup("chosen", { dates: delivering() });
    const row = await prisma().event.findUnique({ where: { id: event.id } });
    const params = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
    const res = await decorateEvents({ records: [{ params }] });
    expect(res.records[0].params.phase).toBe("Выдача призов");
  });
});
