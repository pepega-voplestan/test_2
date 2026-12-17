/**
 * The only place award status transitions are listed (data model, "Transitions").
 * Only the admin forfeits («Аннулировать»); no job changes an award after creating it.
 */

import { EventError } from "./errors.js";

export const FINAL_STATUSES = ["delivered", "forfeited"];
export const OPEN_STATUSES = ["pending_choice", "chosen", "rejected"];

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
export function assertTransition(from, to) {
  if (!ALLOWED[from]?.includes(to)) {
    throw new TransitionError(FINAL_STATUSES.includes(from) ? "Статус приза уже окончательный" : "Такое изменение статуса приза недопустимо");
  }
}

/** Choose, change or re-pick only while the event is claiming (FR-035). */
export const canChoose = (status, phase) => OPEN_STATUSES.includes(status) && phase === "claiming";
