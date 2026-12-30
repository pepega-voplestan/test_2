import type { Worker } from "bullmq";
import { execFile } from "child_process";
import { mkdir, readdir, rename, rm, stat } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { createJobWorker } from "../helpers/job-worker.js";
import { createLogger, startFlow } from "../logger.js";

const log = createLogger("backup");

const run = promisify(execFile);

const BACKUP_DIR = process.env.BACKUP_DIR ?? "/data/backups";
const KEEP_BACKUPS = Number(process.env.KEEP_BACKUPS ?? 7);
const PREFIX = "vopley-";
const SUFFIX = ".dump";

/**
 * libpq settings for a DATABASE_URL, passed as PG* env vars rather than as the URL itself:
 * that keeps the password out of the process list, and drops Prisma-only query params
 * (`schema`, `connection_limit`, …) that pg_dump rejects as an invalid URI.
 */
export function pgEnv(databaseUrl: string): Record<string, string> {
  const url = new URL(databaseUrl);
  const env: Record<string, string> = {
    PGHOST: decodeURIComponent(url.hostname),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, "")),
  };
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}

/** The backups to delete so that the `keep` newest remain (never fewer than one); names sort by time. */
export function backupsToPrune(files: string[], keep: number): string[] {
  const backups = files.filter((f) => f.startsWith(PREFIX) && f.endsWith(SUFFIX)).sort();
  return backups.slice(0, Math.max(0, backups.length - Math.max(1, keep)));
}

export async function backupDatabase(databaseUrl: string, dir = BACKUP_DIR, keep = KEEP_BACKUPS): Promise<string> {
  const flow = startFlow(log, "db_backup");
  await mkdir(dir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const finalPath = path.join(dir, `${PREFIX}${timestamp}${SUFFIX}`);
  // Written under another name and renamed once complete, so a failed or interrupted dump
  // is never mistaken for a backup, nor counted when pruning.
  const partialPath = `${finalPath}.partial`;

  try {
    await run("pg_dump", ["--format=custom", "--file", partialPath], {
      env: { ...process.env, ...pgEnv(databaseUrl) },
    });
    await rename(partialPath, finalPath);
  } catch (err) {
    await rm(partialPath, { force: true });
    throw err;
  }

  const { size } = await stat(finalPath);
  flow.step("dump_written", { file: finalPath, bytes: size });

  const pruned = backupsToPrune(await readdir(dir), keep);
  for (const file of pruned) await rm(path.join(dir, file));
  flow.done({ pruned });
  return finalPath;
}

export function createDbBackupWorker(): Worker {
  return createJobWorker(
    "db-backup",
    async () => {
      const url = process.env.DATABASE_URL;
      if (!url) throw new Error("[db-backup] DATABASE_URL is not set");
      await backupDatabase(url);
    }
  );
}
