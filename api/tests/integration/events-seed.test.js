import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { validateReadiness } from "../../src/events/gate.js";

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

  it("is a draft with no dates, on the winter wheel, with nine outcomes", async () => {
    const e = await prisma.event.findUnique({ where: { id: SEED_ID } });
    expect(e).toMatchObject({ slug: "winter-sale-2026", frontend: "winter-wheel", starts_at: null, ends_at: null, claim_ends_at: null, top_list_size: 10 });
    expect(e.game_config.source.outcomes).toHaveLength(9);
    expect(e.eligibility).toEqual({ registered_before: null, min_shouts: 1 });
    expect(e.gifting_profile_url).toBeNull();
  });

  it("has four prizes with store country NL", async () => {
    const prizes = await prisma.eventPrize.findMany({ where: { event_id: SEED_ID } });
    expect(prizes).toHaveLength(4);
    expect(prizes.every((p) => p.meta.store_country === "nl")).toBe(true);
  });

  it("cannot be given a start as seeded", async () => {
    const e = await prisma.event.findUnique({ where: { id: SEED_ID }, include: { prizes: true } });
    expect(validateReadiness(e, e.prizes)).toEqual([]);
    const fields = validateReadiness({ ...e, starts_at: new Date(Date.now() + 3_600_000) }, e.prizes).map((x) => x.field);
    expect(fields).toEqual(expect.arrayContaining(["ends_at", "claim_ends_at", "gifting_profile_url", "eligibility.registered_before"]));
  });
});
