export const SYSTEM_ACTOR = "system:campaign-tick";

export function audit(tx, { campaignId, actor, action, targetType, targetId, details = {} }) {
  return tx.campaignAuditLog.create({
    data: {
      campaign_id: campaignId,
      actor,
      action,
      target_type: targetType,
      target_id: String(targetId),
      details,
    },
  });
}
