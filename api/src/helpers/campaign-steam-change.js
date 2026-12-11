import { sendCampaignAdminAlert, sendCampaignUserEmail } from "../email.js";

/**
 * A participant's Steam link changed on their profile. The profile keeps the new link, but the
 * gift target stays the snapshot taken at the first spin until the admin approves (FR-026).
 * One pending request per participant: a later edit updates it.
 */
export async function recordSteamChange(prisma, userId, newUrl, now = new Date()) {
  const participant = await prisma.campaignParticipant.findFirst({
    where: { user_id: userId, campaign: { closed_at: null, sale_ends_at: { gt: now } } },
  });
  if (!participant) return null;

  const pending = await prisma.steamLinkChangeRequest.findFirst({
    where: { campaign_id: participant.campaign_id, user_id: userId, status: "pending" },
  });
  // Back to the recorded link: a still-pending request would otherwise let an admin approve a
  // profile the user has abandoned.
  if (participant.steam_url === newUrl) {
    if (pending) {
      await prisma.steamLinkChangeRequest.update({ where: { id: pending.id }, data: { status: "withdrawn", decided_at: now } });
    }
    return null;
  }
  const request = pending
    ? await prisma.steamLinkChangeRequest.update({ where: { id: pending.id }, data: { new_url: newUrl } })
    : await prisma.steamLinkChangeRequest.create({
        data: { campaign_id: participant.campaign_id, user_id: userId, old_url: participant.steam_url, new_url: newUrl },
      });

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true, email: true } });
  sendCampaignAdminAlert(`Запрос смены Steam: ${user.username}`, [
    `Было: ${participant.steam_url}`,
    `Стало: ${newUrl ?? "ссылка удалена"}`,
    "Подарок уйдёт на прежний профиль, пока смена не одобрена.",
  ], `/admin/resources/SteamLinkChangeRequest/records/${request.id}/show`);
  sendCampaignUserEmail(user.email, "steam_changed", [
    "В вашем профиле на Воплях изменилась ссылка на Steam.",
    "Подарок «Зимнего колеса» будет отправлен на прежний профиль, пока администратор не подтвердит смену.",
    "Если это были не вы, смените пароль и напишите администрации.",
  ]);
  return request;
}
