import { describe, it, expect } from "vitest";
import { FRONTENDS, frontendMismatch } from "../../src/events/frontends.js";

describe("frontendMismatch", () => {
  it("no front end is always fine", () => expect(frontendMismatch(null, "points")).toBeNull());
  it("a front end of the event's mechanic is fine", () => expect(frontendMismatch("winter-wheel", "points")).toBeNull());
  it("refuses an unknown front end", () => expect(frontendMismatch("summer-slots", "points")).toBe("Неизвестное оформление события"));
  it("refuses a front end of another mechanic", () =>
    expect(frontendMismatch("winter-wheel", "quiz")).toBe("Это оформление относится к другой механике"));
  it("every front end names a mechanic", () => {
    for (const mechanic of Object.values(FRONTENDS)) expect(typeof mechanic).toBe("string");
  });
});
