/** What the log says, and what it must never contain. */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import express from "express";
import fs from "fs";
import sharp from "sharp";
import supertest from "supertest";
import { cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createAward, createParticipant } from "../fixtures/index.js";
import { captureLogs } from "../log-capture.js";

const REQ_ID = "req-0123456789";
const EMAIL = "secret.person@gmail.com";

describe("logging", () => {
  let app, logs, sessionUser, logger;
  const savedEnv = process.env.NODE_ENV;

  beforeAll(async () => {
    process.env.NODE_ENV = "production";
    delete process.env.RESEND_API_KEY;
    vi.resetModules();
    vi.doUnmock("../../src/email.js"); // mocked by helpers.js
    logger = await import("../../src/logger.js");
    const { requestLog, errorHandler } = await import("../../src/request-log.js");
    const { mountRoutes } = await import("../../src/routes/index.js");
    const { prisma } = await import("../../src/db.js");

    app = express();
    app.use(requestLog);
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = { user: sessionUser, destroy(cb) { req.session = undefined; cb(); } };
      next();
    });
    app.get("/boom", () => { throw new Error(`no row for ${EMAIL}`); });
    app.get("/prisma", (_req, _res, next) => {
      prisma.user.create({ data: { email: EMAIL, password_hash: "HASH", bogus: 1 } }).catch(next);
    });
    app.get("/slow", (_req, res) => setTimeout(() => res.json({}), 1050));
    mountRoutes(app);
    app.use(errorHandler);
  });

  beforeEach(async () => {
    await cleanDb();
    sessionUser = undefined;
    logs = captureLogs();
  });
  afterEach(() => {
    logs.restore();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    process.env.NODE_ENV = savedEnv;
    await disconnectDb();
  });

  const http = () => supertest(app);
  const signIn = async () => {
    const user = await createUser();
    sessionUser = { id: user.id, name: user.username };
    return user;
  };
  /** The response can arrive a tick before the server's `close` event. */
  const requestLine = () => vi.waitFor(() => {
    const line = logs.lines().find((l) => l.msg === "request");
    expect(line).toBeDefined();
    return line;
  });

  it("explains a refusal, without the query string", async () => {
    await http().get("/api/v1/users/nobody?q=секрет").set("X-Request-Id", REQ_ID).expect(404);
    expect(await requestLine()).toMatchObject({
      level: "info", service: "api", module: "http", reqId: REQ_ID,
      method: "GET", path: "/api/v1/users/nobody", status: 404, reason: "Пользователь не найден",
    });
    expect(logs.text()).not.toMatch(/секрет|%D1/);
  });

  it("logs a slow read but not a fast one, nor the health check", async () => {
    await http().get("/api/v1/me").expect(200);
    await http().get("/api/v1/health").expect(200);
    await http().get("/slow").expect(200);
    await requestLine();
    expect(logs.lines().map((l) => l.path)).toEqual(["/slow"]);
  });

  it("replaces a malformed request id", async () => {
    await http().get("/api/v1/users/nobody").set("X-Request-Id", 'x" bad').expect(404);
    expect((await requestLine()).reqId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps the user on the line of the request that signs them out", async () => {
    const user = await signIn();
    await http().post("/api/v1/auth/logout").expect(200);
    expect((await requestLine()).userId).toBe(user.id);
  });

  it("answers an unhandled error in Russian and logs it once, with its stack", async () => {
    const res = await http().get("/boom").expect(500);
    expect(res.body).toEqual({ error: "Что-то пошло не так" });
    await requestLine();
    const [error, request] = logs.lines();
    expect(error).toMatchObject({ level: "error", msg: "unhandled error", err: { message: "no row for [email]" } });
    expect(error.err.stack).toContain("logging.test.js");
    expect(request).toMatchObject({ level: "error", status: 500, reqId: error.reqId });
    expect(logs.lines()).toHaveLength(2);
  });

  it("keeps a client error's status and never logs the body it could not parse", async () => {
    const res = await http().post("/api/v1/auth/login").set("Content-Type", "application/json").send('{"password":"hunter2').expect(400);
    expect(res.body).toEqual({ error: "Что-то пошло не так" });
    expect(await requestLine()).toMatchObject({ level: "info", status: 400 });
    expect(logs.text()).not.toContain("hunter2");
  });

  it("does not print a failed query's arguments", async () => {
    await http().get("/prisma").expect(500);
    await requestLine();
    expect(logs.lines()[0].err.type).toBe("PrismaClientValidationError");
    expect(logs.text()).not.toMatch(/secret\.person|HASH/);
  });

  it("follows a registration across its two requests without the email or the code", async () => {
    const password = "hunter2hunter2";
    await http().post("/api/v1/auth/register/send-code").send({ username: "newcomer", password, email: EMAIL }).expect(200);
    const record = await getTestPrisma().verificationCode.findFirst({ where: { email: EMAIL } });
    await http().post("/api/v1/auth/register/verify").send({ email: EMAIL, code: record.code }).expect(200);

    const steps = logs.lines().filter((l) => l.flow === "register");
    expect(steps.map((l) => l.step)).toEqual(["started", "code_created", "code_sent", "resumed", "code_checked", "done"]);
    expect(steps.slice(1).every((l) => l.codeId === record.id)).toBe(true);
    // Production without a Resend key: an error, and no code in it.
    expect(logs.lines()).toContainEqual(expect.objectContaining({ level: "error", module: "email", purpose: "register" }));
    for (const secret of [EMAIL, record.code, password]) expect(logs.text()).not.toContain(`${secret}`);
  });

  it("never logs a typed login or email", async () => {
    await http().post("/api/v1/auth/login").send({ login: EMAIL, password: "whatever" }).expect(401);
    await http().post("/api/v1/auth/forgot-password/send-code").send({ email: EMAIL }).expect(200);
    expect(logs.lines().map((l) => l.msg)).toEqual(
      expect.arrayContaining(["login refused: no such user", "password reset requested for an unknown email"])
    );
    expect(logs.text()).not.toContain("secret.person");
  });

  it("shows how far a failed upload got, tied to its request and user", async () => {
    const user = await signIn();
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "red" } }).png().toBuffer();
    vi.spyOn(fs, "renameSync").mockImplementation(() => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); });

    await http().post("/api/v1/upload/media").set("X-Request-Id", REQ_ID)
      .attach("file", png, { filename: "a.png", contentType: "image/png" }).expect(500);
    await requestLine();

    const steps = logs.lines().filter((l) => l.flow === "media_upload");
    expect(steps.map((l) => l.step)).toEqual(["started", "validated", "variants_written", "failed"]);
    expect(steps.at(-1)).toMatchObject({
      level: "error", after: "variants_written", width: 40, height: 30, mediaId: expect.any(String),
      err: { code: "ENOSPC", message: "disk full" },
    });
    // multer resumes the handler from a stream callback; the request context must survive that.
    expect(logs.lines().every((l) => l.reqId === REQ_ID && l.userId === user.id)).toBe(true);
    expect(logs.lines().filter((l) => l.err)).toHaveLength(1);
  });

  it("fails the unfinished flow when a handler throws, once", async () => {
    sessionUser = { id: "deleted-user", name: "ghost" }; // breaks the shout's foreign key
    await http().post("/api/v1/shouts").send({ content: "личный текст" }).expect(500);
    await requestLine();
    expect(logs.lines().filter((l) => l.err)).toEqual([
      expect.objectContaining({ flow: "create_shout", step: "failed", after: "started" }),
    ]);
    expect(logs.text()).not.toContain("личный");
  });

  it("records an award's change of status after the commit", async () => {
    const user = await signIn();
    const event = await createEvent({ awards_fixed_at: new Date() });
    await createParticipant(event.id, user.id, { points: 300 });
    const award = await createAward({ eventId: event.id, userId: user.id, status: "chosen" });
    const { deliver } = await import("../../src/events/award-service.js");
    await deliver(award.id);
    expect(logs.lines()).toEqual([
      expect.objectContaining({ flow: "award_change", awardId: award.id, winnerId: user.id, from: "chosen", to: "delivered" }),
    ]);
  });

  it("outside a request, lines carry no request fields", () => {
    logger.createLogger("x").info("hello");
    expect(logs.lines()[0]).toEqual({ level: "info", time: expect.any(String), service: "api", module: "x", msg: "hello" });
  });
});
