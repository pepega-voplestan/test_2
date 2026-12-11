/**
 * The single authority for claim status changes (FR-022). Workers mirror these rules.
 * Stored statuses only: "game chosen" is a locked claim with a game, and "void" is derived
 * from the owner's ban so an unban restores the claim without rewriting rows.
 */
export const TRANSITIONS = {
  lock: { from: ["open"], to: "locked" },
  deliver: { from: ["locked"], to: "delivered" },
  // The admin may send a claim back at any point before it is final, also before the lock.
  sendBack: { from: ["open", "locked"], to: "sent_back" },
  // Back to where it was: the lock gives every claim it reaches a tier, so a tier means "locked".
  repick: { from: ["sent_back"], to: (claim) => (claim.tier_id ? "locked" : "open") },
  forfeit: { from: ["open", "locked", "sent_back"], to: "forfeited" },
};

export const FINAL_STATUSES = ["delivered", "forfeited"];
const PROFILE_CHECK_CAP_CENTS = 3000;

export class IllegalClaimTransition extends Error {
  constructor(action, status) {
    super(`Нельзя выполнить «${action}» для заявки в статусе «${status}»`);
    this.name = "IllegalClaimTransition";
  }
}

function targetStatus(claim, action) {
  const { to } = TRANSITIONS[action];
  return typeof to === "function" ? to(claim) : to;
}

export function canTransition(status, action) {
  return TRANSITIONS[action]?.from.includes(status) ?? false;
}

/**
 * Applies a transition atomically: the WHERE includes the current status, so a concurrent
 * change makes this fail instead of overwriting it.
 */
export async function transition(tx, claim, action, data = {}) {
  if (!canTransition(claim.status, action)) throw new IllegalClaimTransition(action, claim.status);
  const { count } = await tx.campaignClaim.updateMany({
    where: { id: claim.id, status: claim.status },
    data: { ...data, status: targetStatus(claim, action) },
  });
  if (count !== 1) throw new IllegalClaimTransition(action, "изменён параллельно");
  return tx.campaignClaim.findUnique({ where: { id: claim.id } });
}

export function needsProfileCheck(claim, tier) {
  return claim.is_grand_prize || (tier?.cap_cents ?? 0) >= PROFILE_CHECK_CAP_CENTS;
}

/** Why a claim cannot be delivered yet, or null. */
export function deliveryBlocker(claim, { tier, ownerBanned }) {
  if (ownerBanned) return "Пользователь заблокирован — заявка недействительна";
  if (!claim.steam_app_id) return "Игра не выбрана";
  if (needsProfileCheck(claim, tier) && !claim.profile_checked_at) {
    return "Сначала отметьте проверку профиля Steam";
  }
  return null;
}

/**
 * No claim creation and no edits of an open claim after the lock; a locked claim until the
 * choice deadline; a sent-back claim until the re-pick deadline.
 */
export function canEditGame(claim, campaign, now = new Date()) {
  if (!claim) return !campaign.locked_at && now < campaign.lock_at;
  switch (claim.status) {
    case "open":
      return !campaign.locked_at && now < campaign.lock_at;
    case "locked":
      return now < campaign.choice_deadline_at;
    case "sent_back":
      return now < campaign.repick_deadline_at;
    default:
      return false;
  }
}

export function capCentsFor(claim, tier, campaign) {
  return claim?.is_grand_prize ? campaign.grand_prize_cap_cents : tier?.cap_cents ?? null;
}
