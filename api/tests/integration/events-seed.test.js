import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { validateReadiness } from "../../src/events/gate.js";
import { getMechanic } from "../../src/events/mechanics/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = fs.readFileSync(path.resolve(here, "../../prisma/migrations/20261213163236_add_events_platform/migration.sql"), "utf-8");
const SEED_ID = "00000000-0000-4000-8000-0000000e0001";

/** Re-run the migration's starting data: cleanDb has removed it. The system user survives cleanDb. */
async function reseed(prisma) {
  const data = migration.slice(migration.indexOf("-- ───────────── Starting data"));
  const statements = data.split(/;\s*\n/).map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);
  for (const sql of statements) {
    if (sql.startsWith('INSERT INTO "users"')) continue;
    await prisma.$executeRawUnsafe(sql);
  }
}

describe("Events: the seeded first event (T058)", () => {
  const prisma = getTestPrisma();
  beforeAll(async () => {
    await cleanDb();
    await reseed(prisma);
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  it("is a draft with no dates, on the winter wheel, with three spins a day over nine outcomes", async () => {
    const e = await prisma.event.findUnique({ where: { id: SEED_ID } });
    expect(e).toMatchObject({ slug: "winter-sale-2026", mechanic: "points", frontend: "winter-wheel", starts_at: null, ends_at: null, claim_ends_at: null });
    expect(e.game_config.allowance).toEqual({ per_period: 3, period: "calendar_day" });
    expect(e.game_config.source.outcomes.map((o) => o.points)).toEqual([3, 5, 10, 15, 20, 30, 60, 300, 600]);
    expect(e.game_config.top_list_size).toBe(10);
    expect(e.eligibility).toEqual({ registered_before: null, min_shouts: 1 });
    expect(e.gifting_profile_url).toBeNull();
  });

  it("has three milestone rewards and one top place, inside its rules, which the mechanic accepts", async () => {
    const e = await prisma.event.findUnique({ where: { id: SEED_ID } });
    expect(e.game_config.rewards).toEqual([
      { min_points: 300, title: "Игра из списка желаемого до 5 €", cap_minor: 500 },
      { min_points: 500, title: "Игра из списка желаемого до 15 €", cap_minor: 1500 },
      { min_points: 1100, title: "Игра из списка желаемого до 30 €", cap_minor: 3000 },
      { top_rank: 1, title: "Абсолютный победитель: игра до 100 €", cap_minor: 10000 },
    ]);
    expect(getMechanic("points").configSchema.safeParse(e.game_config).success).toBe(true);
  });

  it("cannot be given a start as seeded", async () => {
    const e = await prisma.event.findUnique({ where: { id: SEED_ID } });
    expect(validateReadiness(e)).toEqual([]);
    const fields = validateReadiness({ ...e, starts_at: new Date(Date.now() + 3_600_000) }).map((x) => x.field);
    expect(fields).toEqual(expect.arrayContaining(["ends_at", "claim_ends_at", "gifting_profile_url", "eligibility.registered_before"]));
  });
});
