import { Resend } from "resend";

const EMAIL_FROM = process.env.EMAIL_FROM;
const CAMPAIGN_ALERT_EMAIL = process.env.CAMPAIGN_ALERT_EMAIL;
const SITE_URL = (process.env.SITE_URL || "").replace(/\/+$/, "");

let resend: Resend | null = null;
function client(): Resend | null {
  if (!resend && process.env.RESEND_API_KEY) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
}

/**
 * Admin alert to CAMPAIGN_ALERT_EMAIL with the «[Колесо]» subject prefix shared with the API.
 * Returns whether it was sent; never throws, so a mail outage cannot fail a job step.
 */
export async function sendCampaignAdminAlert(title: string, lines: string[] = [], adminPath?: string): Promise<boolean> {
  const subject = `[Колесо] ${title}`;
  const link = adminPath ? `${SITE_URL}${adminPath}` : null;
  const text = [...lines, ...(link ? ["", link] : [])].join("\n");
  try {
    const mailer = client();
    if (!mailer || !CAMPAIGN_ALERT_EMAIL || !EMAIL_FROM) {
      console.log(`[wheel-mail] (not configured) Would send "${subject}"`);
      return false;
    }
    const { error } = await mailer.emails.send({ from: EMAIL_FROM, to: CAMPAIGN_ALERT_EMAIL, subject, text });
    if (error) throw error;
    return true;
  } catch (err) {
    console.error(`[wheel-mail] "${subject}" failed:`, (err as Error)?.message ?? err);
    return false;
  }
}
