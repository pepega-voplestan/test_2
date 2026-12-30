import "dotenv/config";
import app from "./app.js";
import { prisma } from "./db.js";
import { createLogger } from "./logger.js";

const log = createLogger("server");

for (const event of ["uncaughtException", "unhandledRejection"]) {
  process.on(event, (err) => {
    log.error({ err }, event);
    process.exit(1);
  });
}

app.listen(3000, () => log.info({ port: 3000, env: process.env.NODE_ENV }, "listening"));

// ── Seed default settings ──
async function seedSettings() {
  await prisma.setting.upsert({
    where: { key: "registration_open" },
    update: {},
    create: { key: "registration_open", value: "true" },
  });
}
seedSettings().catch((err) => log.error({ err }, "seeding settings failed"));

// Graceful shutdown — close Prisma connection
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    log.info({ signal }, "shutting down");
    await prisma.$disconnect();
    process.exit(0);
  });
}
