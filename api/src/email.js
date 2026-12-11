import { Resend } from "resend";

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM;

let resend = null;

if (RESEND_API_KEY) {
  resend = new Resend(RESEND_API_KEY);
  console.log("[Email] Resend client configured");
} else {
  console.warn("[Email] RESEND_API_KEY not set — emails will be logged to console only");
}

/**
 * Send a 6-digit verification code to the given email address.
 * @param {string} to - recipient email
 * @param {string} code - 6-digit code
 * @param {"register"|"reset"|"email_change"} purpose
 */
export async function sendVerificationEmail(to, code, purpose) {
  const subjects = {
    register: "Код подтверждения регистрации — Вопли",
    reset: "Код для сброса пароля — Вопли",
    email_change: "Код подтверждения нового email — Вопли",
  };
  const headings = {
    register: "Подтверждение регистрации",
    reset: "Сброс пароля",
    email_change: "Смена email",
  };
  const texts = {
    register: `Ваш код подтверждения: ${code}\n\nВведите этот код в форме регистрации. Код действителен 10 минут.\n\nЕсли вы не регистрировались на Вопли, просто проигнорируйте это письмо.`,
    reset: `Ваш код для сброса пароля: ${code}\n\nВведите этот код в форме восстановления пароля. Код действителен 10 минут.\n\nЕсли вы не запрашивали сброс пароля, просто проигнорируйте это письмо.`,
    email_change: `Ваш код подтверждения: ${code}\n\nВведите этот код для подтверждения нового email. Код действителен 10 минут.\n\nЕсли вы не меняли email на Вопли, просто проигнорируйте это письмо.`,
  };
  const prompts = {
    register: "Введите этот код в форме регистрации:",
    reset: "Введите этот код в форме восстановления пароля:",
    email_change: "Введите этот код для подтверждения нового email:",
  };

  const subject = subjects[purpose];
  const heading = headings[purpose];
  const text = texts[purpose];

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; background: #18181b; color: #e4e4e7; border-radius: 16px;">
      <h2 style="margin: 0 0 16px; font-size: 20px; color: #fff;">${heading}</h2>
      <p style="margin: 0 0 24px; font-size: 14px; line-height: 1.6; color: #a1a1aa;">
        ${prompts[purpose]}
      </p>
      <div style="background: #27272a; border-radius: 12px; padding: 20px; text-align: center; margin-bottom: 24px;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #fff;">${code}</span>
      </div>
      <p style="margin: 0; font-size: 12px; color: #71717a;">
        Код действителен 10 минут. Если вы не запрашивали этот код, просто проигнорируйте это письмо.
      </p>
    </div>
  `;

  if (!resend) {
    console.log(`[Email] (no API key) Would send to ${to}: [${purpose}] code=${code}`);
    return;
  }

  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to,
    subject,
    text,
    html,
  });

  if (error) {
    console.error(`[Email] Failed to send to ${to}:`, error.message);
    throw new Error("Не удалось отправить письмо. Попробуйте позже.", { cause: error });
  }

  console.log(`[Email] Sent ${purpose} code to ${to}`);
}

/* ───────────────────────── Winter Sale Wheel ───────────────────────── */

const CAMPAIGN_ALERT_EMAIL = process.env.CAMPAIGN_ALERT_EMAIL;
const SITE_URL = (process.env.SITE_URL || "").replace(/\/+$/, "");

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function campaignMailBody(heading, lines, link) {
  const text = [...lines, ...(link ? ["", link] : [])].join("\n");
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #18181b; color: #e4e4e7; border-radius: 16px;">
      <h2 style="margin: 0 0 16px; font-size: 18px; color: #fff;">${escapeHtml(heading)}</h2>
      ${lines.map((l) => `<p style="margin: 0 0 8px; font-size: 14px; line-height: 1.5;">${escapeHtml(l)}</p>`).join("")}
      ${link ? `<p style="margin: 16px 0 0;"><a href="${escapeHtml(link)}" style="color: #a5b4fc;">Открыть</a></p>` : ""}
    </div>`;
  return { text, html };
}

async function sendWheelMail(to, subject, heading, lines, link) {
  try {
    if (!resend || !to) {
      console.log(`[Email] (not configured) Would send "${subject}" to ${to || "<no recipient>"}`);
      return false;
    }
    const { text, html } = campaignMailBody(heading, lines, link);
    const { error } = await resend.emails.send({ from: EMAIL_FROM, to, subject, text, html });
    if (error) throw error;
    return true;
  } catch (err) {
    // An email outage must never block a spin, a claim or an admin action (FR-041).
    console.error(`[Email] Wheel mail "${subject}" failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Admin alert to CAMPAIGN_ALERT_EMAIL. Never throws.
 * @param {string} title - subject text after the «[Колесо]» prefix
 * @param {string[]} lines - body lines (Russian)
 * @param {string} [adminPath] - path under the site origin, e.g. /admin/resources/CampaignClaim/records/<id>/show
 */
export function sendCampaignAdminAlert(title, lines = [], adminPath) {
  const link = adminPath ? `${SITE_URL}${adminPath}` : null;
  return sendWheelMail(CAMPAIGN_ALERT_EMAIL, `[Колесо] ${title}`, title, lines, link);
}

const USER_SUBJECTS = {
  claim_saved: "Вопли: подарок в «Зимнем колесе» сохранён",
  steam_changed: "Вопли: изменена ссылка на Steam",
};

/** Email to a participant (only when they have an address). Never throws. */
export function sendCampaignUserEmail(to, kind, lines = []) {
  if (!to) return Promise.resolve(false);
  const subject = USER_SUBJECTS[kind];
  return sendWheelMail(to, subject, subject.replace(/^Вопли: /, ""), lines, SITE_URL ? `${SITE_URL}/wheel` : null);
}
