import { describe, it, expect } from "vitest";
import { assertTransition, canChoose, TransitionError } from "../../src/events/award-transitions.js";

const STATUSES = ["pending_choice", "chosen", "rejected", "delivered", "forfeited"];
const ALLOWED = new Set([
  "pending_choice>chosen", "pending_choice>forfeited",
  "chosen>chosen", "chosen>delivered", "chosen>rejected", "chosen>forfeited",
  "rejected>chosen", "rejected>forfeited",
]);

describe("assertTransition", () => {
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      const key = `${from}>${to}`;
      it(`${key} ${ALLOWED.has(key) ? "passes" : "is refused"}`, () => {
        const run = () => assertTransition(from, to, { forfeitReason: "claim_expired" });
        if (ALLOWED.has(key)) expect(run).not.toThrow();
        else expect(run).toThrow(TransitionError);
      });
    }
  }
  it("a forfeit needs a known reason", () => {
    expect(() => assertTransition("chosen", "forfeited")).toThrow(TransitionError);
    for (const r of ["nope", "fulfilment_ended", "withdrew", "check_failed", "moved", "cancelled"]) {
      expect(() => assertTransition("chosen", "forfeited", { forfeitReason: r })).toThrow(TransitionError);
    }
    for (const r of ["claim_expired", "admin"]) {
      expect(() => assertTransition("chosen", "forfeited", { forfeitReason: r })).not.toThrow();
    }
  });
  it("final statuses say so in Russian", () => {
    expect(() => assertTransition("delivered", "chosen")).toThrow(/окончательный/);
  });
});

describe("canChoose", () => {
  it("every live status takes a game only while claiming", () => {
    for (const status of ["pending_choice", "chosen", "rejected"]) {
      expect(canChoose(status, "claiming")).toBe(true);
      expect(canChoose(status, "active")).toBe(false);
      expect(canChoose(status, "hidden")).toBe(false);
    }
    expect(canChoose("delivered", "claiming")).toBe(false);
    expect(canChoose("forfeited", "claiming")).toBe(false);
  });
});
