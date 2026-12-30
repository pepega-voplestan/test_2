import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "child_process";
import { mkdtemp, readdir, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import { pgEnv, backupsToPrune, backupDatabase } from "../src/jobs/db-backup.js";

describe("pgEnv", () => {
  it("splits a DATABASE_URL into libpq variables", () => {
    expect(pgEnv("postgresql://vopley:secret@postgres:5432/vopley")).toEqual({
      PGHOST: "postgres",
      PGPORT: "5432",
      PGUSER: "vopley",
      PGPASSWORD: "secret",
      PGDATABASE: "vopley",
    });
  });

  it("decodes a percent-encoded password and defaults the port", () => {
    const env = pgEnv("postgresql://u:p%40ss%2Bw%3Drd@db/app");
    expect(env.PGPASSWORD).toBe("p@ss+w=rd");
    expect(env.PGPORT).toBe("5432");
  });

  it("drops Prisma-only params but keeps sslmode", () => {
    const env = pgEnv("postgresql://u:p@db:5432/app?schema=public&connection_limit=5&sslmode=require");
    expect(env.PGSSLMODE).toBe("require");
    expect(Object.values(env).join(" ")).not.toContain("schema");
  });
});

describe("backupsToPrune", () => {
  const dumps = ["vopley-2026-12-01.dump", "vopley-2026-12-03.dump", "vopley-2026-12-02.dump"];

  it("deletes the oldest beyond the keep count", () => {
    expect(backupsToPrune(dumps, 2)).toEqual(["vopley-2026-12-01.dump"]);
  });

  it("ignores partial dumps and unrelated files", () => {
    const files = [...dumps, "vopley-2026-11-30.dump.partial", "app-2026-11-01.db", "notes.txt"];
    expect(backupsToPrune(files, 1)).toEqual(["vopley-2026-12-01.dump", "vopley-2026-12-02.dump"]);
  });

  it("never deletes the newest backup, even with keep 0", () => {
    expect(backupsToPrune(dumps, 0)).toEqual(["vopley-2026-12-01.dump", "vopley-2026-12-02.dump"]);
  });
});

const hasPgDump = (() => {
  try {
    execFileSync("pg_dump", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasPgDump)("backupDatabase (needs pg_dump on PATH)", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("writes a custom-format dump and prunes to the keep count", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "db-backup-"));
    await writeFile(path.join(dir, "vopley-0000-old.dump"), "old");

    const file = await backupDatabase(process.env.DATABASE_URL!, dir, 1);

    expect(await readdir(dir)).toEqual([path.basename(file)]);
    const toc = execFileSync("pg_restore", ["--list", file], { encoding: "utf8" });
    expect(toc).toContain("Format: CUSTOM");
    expect(toc).toContain("TABLE public events");
  });

  it("leaves no file behind when pg_dump fails", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "db-backup-"));
    const bad = new URL(process.env.DATABASE_URL!);
    bad.pathname = "/no_such_database";

    await expect(backupDatabase(bad.toString(), dir, 7)).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});
