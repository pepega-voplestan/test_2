import { execSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = path.resolve(here, "../../api/prisma/schema.prisma");

/** Reset the test database and apply the API's migrations (the worker has none of its own). */
export async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set. Set it to a PostgreSQL test database URL.");
  execSync(`npx prisma migrate reset --force --skip-seed --skip-generate --schema "${schema}"`, {
    cwd: path.resolve(here, ".."),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
}
