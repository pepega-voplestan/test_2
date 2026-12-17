import { describe, it, expect, beforeEach, afterAll } from "vitest";
import express from "express";
import session from "express-session";
import supertest from "supertest";
import crypto from "crypto";
import { cleanDb, disconnectDb, request } from "../helpers.js";
import { createEvent } from "../fixtures/index.js";
import { clearEventCache } from "../../src/events/event-service.js";
import { createEventLimiter, EVENT_WRITE_PATH } from "../../src/events/rate-limit.js";

/** The app disables limiters under NODE_ENV=test, so the limiter runs on a small app of its own. */
function limitedApp({ loggedIn }) {
  const app = express();
  app.set("trust proxy", true);
  app.use(session({ secret: "x".repeat(32), resave: false, saveUninitialized: false }));
  app.use((req, _res, next) => {
    if (loggedIn) req.session.user = { id: "u1" };
    next();
  });
  app.use(EVENT_WRITE_PATH, createEventLimiter({ max: 3, windowMs: 60_000 }));
  app.use((req, res) => res.status(req.session.user ? 200 : 401).json({}));
  return app;
}

describe("Events: rate limit (FR-054)", () => {
  beforeEach(async () => {
    await cleanDb();
    clearEventCache();
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  it("a guest act gets 401 from the real app", async () => {
    const event = await createEvent();
    const res = await (await request()).post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: crypto.randomUUID() });
    expect(res.status).toBe(401);
  });

  it("a guest is never limited: always 401, never 429", async () => {
    const app = limitedApp({ loggedIn: false });
    for (let i = 0; i < 6; i++) expect((await supertest(app).post("/api/v1/events/x/act")).status).toBe(401);
  });

  it("a logged-in user gets 429 after the limit, on writes only", async () => {
    const app = limitedApp({ loggedIn: true });
    for (let i = 0; i < 3; i++) expect((await supertest(app).post("/api/v1/events/x/act")).status).toBe(200);
    const limited = await supertest(app).put("/api/v1/events/x/steam-profile");
    expect(limited.status).toBe(429);
    expect(limited.body.error).toBe("Слишком много запросов. Подождите немного");
    expect((await supertest(app).get("/api/v1/events/x/act")).status).toBe(200);
  });

  it("does not match the bare event path", () => {
    expect(EVENT_WRITE_PATH.test("/api/v1/events/x")).toBe(false);
    expect(EVENT_WRITE_PATH.test("/api/v1/events/x/act")).toBe(true);
  });
});
