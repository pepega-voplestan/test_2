/**
 * Every rule is checked on every spin, claim action and page load (FR-006), so a user who
 * loses eligibility sees why immediately instead of silently losing the prize at lock.
 * Returns { eligible, reason?, participant, steamUrl }.
 */
export async function checkEligibility(prisma, userId, campaign) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { is_banned: true, created_at: true },
  });
  if (!user || user.is_banned) return { eligible: false, reason: "banned" };
  if (user.created_at >= campaign.account_cutoff_at) {
    return { eligible: false, reason: "registered_after_cutoff" };
  }

  const qualifyingShout = await prisma.shout.findFirst({
    where: { user_id: userId, is_deleted: 0, created_at: { lt: campaign.account_cutoff_at } },
    select: { id: true },
  });
  if (!qualifyingShout) return { eligible: false, reason: "no_shout_before_cutoff" };

  const participant = await prisma.campaignParticipant.findUnique({
    where: { campaign_id_user_id: { campaign_id: campaign.id, user_id: userId } },
  });
  if (participant) return { eligible: true, participant, steamUrl: participant.steam_url };

  const steam = await prisma.social.findUnique({
    where: { user_id_type: { user_id: userId, type: "steam" } },
    select: { url: true },
  });
  if (!steam) return { eligible: false, reason: "no_steam_link" };
  return { eligible: true, participant: null, steamUrl: steam.url };
}
