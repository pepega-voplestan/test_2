import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The event jobs (feature 014) are tested against a real PostgreSQL: advisory
    // locks and atomic stock cannot be faked meaningfully. Same DB as the API tests.
    globalSetup: "./tests/setup-db.ts",
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" },
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
