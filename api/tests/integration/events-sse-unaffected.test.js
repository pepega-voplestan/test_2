import { describe, it, expect, afterAll } from "vitest";
import { request, disconnectDb } from "../helpers.js";

afterAll(disconnectDb);

describe("events router next to the SSE stream (R1)", () => {
  it("GET /api/v1/events is still the SSE route and answers a guest 401", async () => {
    const res = await (await request()).get("/api/v1/events");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });
  it("GET /api/v1/events/:slug answers a guest 401 before any lookup", async () => {
    const res = await (await request()).get("/api/v1/events/no-such-event");
    expect(res.status).toBe(401);
  });
});
