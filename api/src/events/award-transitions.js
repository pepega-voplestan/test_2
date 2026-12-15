/**
 * The only place award status transitions are listed (data model, "State transitions").
 * The worker mirrors only the claim_expired forfeit.
 */

import { EventError } from "./errors.js";

export const FINAL_STATUSES = ["delivered", "forfeited"];
export const LIVE_STATUSES = ["pending_choice", "chosen", "rejected"];

/** forfeit_reason → who may use it. A rejection is never a forfeit. */
export const FORFEIT_REASONS = {
  claim_expired: "system",
  admin: "admin",
};

const ALLOWED = {
  pending_choice: ["chosen", "forfeited"],
  chosen: ["chosen", "delivered", "rejected", "forfeited"],
  rejected: ["chosen", "forfeited"],
  delivered: [],
  forfeited: [],
};

export class TransitionError extends EventError {
  constructor(message) {
    super(409, message);
  }
}

/** Throws a TransitionError (409, Russian message) for anything not in the map. */
export function assertTransition(from, to, ctx = {}) {
  if (!ALLOWED[from]?.includes(to)) {
    throw new TransitionError(FINAL_STATUSES.includes(from) ? "Статус приза уже окончательный" : "Такое изменение статуса приза недопустимо");
  }
  if (to === "forfeited") {
    if (!ctx.forfeitReason || !(ctx.forfeitReason in FORFEIT_REASONS)) {
      throw new TransitionError("Не указана причина аннулирования приза");
    }
  }
}

/** Every live status takes a game only while the event is claiming (FR-035). */
export const canChoose = (status, phase) => LIVE_STATUSES.includes(status) && phase === "claiming";
