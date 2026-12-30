import { PrismaClient } from "@prisma/client";
import { createLogger } from "./logger.js";

const log = createLogger("db");

export const prisma = new PrismaClient({
  // No colour codes or source excerpts in the log.
  errorFormat: "minimal",
  // Errors are not logged here: they are thrown, and logged where they are handled.
  log: [
    ...(process.env.NODE_ENV === "development" ? ["query"] : []),
    { emit: "event", level: "warn" },
  ],
});

prisma.$on("warn", (e) => log.info({ detail: e.message }, "prisma warning"));
