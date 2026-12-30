import { Router } from "express";
import crypto from "crypto";
import { prisma } from "../db.js";
import { createLogger, startFlow } from "../logger.js";
import { hashPassword, verifyPassword } from "../auth.js";
import { sendVerificationEmail } from "../email.js";
import { asyncHandler, avatarFor } from "../helpers/common.js";
import {
  sendCodeSchema, verifyCodeSchema, loginSchema,
  forgotPasswordSchema, resetPasswordSchema, isAllowedEmailDomain,
  generateCode, CODE_EXPIRY_MINUTES, CODE_MAX_ATTEMPTS,
} from "../helpers/validation.js";

const router = Router();
const log = createLogger("auth");

/* register step 1: send verification code */
router.post("/auth/register/send-code", asyncHandler(async (req, res) => {
  const regSetting = await prisma.setting.findUnique({ where: { key: "registration_open" } });
  if (regSetting?.value === "false") {
    return res.status(403).json({ error: "Регистрация временно закрыта" });
  }

  const parsed = sendCodeSchema.safeParse(req.body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path[0];
    if (field === "email") return res.status(400).json({ error: "Введите корректный email" });
    if (field === "username") return res.status(400).json({ error: firstIssue.message });
    if (field === "password") return res.status(400).json({ error: "Пароль: минимум 6 символов" });
    return res.status(400).json({ error: "Некорректные данные" });
  }

  const { username, password, email } = parsed.data;

  // Feature 007: reject non-whitelisted email domains before any code is sent.
  if (!isAllowedEmailDomain(email)) {
    log.info({ emailDomain: email.split("@")[1] }, "registration refused: email domain not allowed");
    return res.status(400).json({ error: "Регистрация доступна только для адресов популярных почтовых сервисов" });
  }

  const existsUser = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });
  if (existsUser) {
    return res.status(409).json({ error: "Это имя пользователя уже занято" });
  }

  const existsEmail = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existsEmail) {
    return res.status(409).json({ error: "Этот email уже используется" });
  }

  const flow = startFlow(log, "register");

  // Invalidate any existing unused codes for this email + purpose
  await prisma.verificationCode.updateMany({
    where: { email, purpose: "register", used: 0 },
    data: { used: 1 },
  });

  const code = generateCode();
  const id = crypto.randomUUID();
  const password_hash = await hashPassword(password);
  const avatar = avatarFor(username);
  const payload = JSON.stringify({ username, password_hash, avatar });
  const expires_at = new Date(Date.now() + CODE_EXPIRY_MINUTES * 60 * 1000).toISOString();

  await prisma.verificationCode.create({
    data: { id, email, code, purpose: "register", payload, expires_at },
  });
  // The code's id ties this request to the later one that verifies it.
  flow.step("code_created", { codeId: id });

  try {
    await sendVerificationEmail(email, code, "register");
  } catch (err) {
    flow.fail(err);
    return res.status(500).json({ error: err.message });
  }

  flow.step("code_sent");
  res.json({ ok: true });
}));

/* register step 2: verify code and create account */
router.post("/auth/register/verify", asyncHandler(async (req, res) => {
  const regSetting = await prisma.setting.findUnique({ where: { key: "registration_open" } });
  if (regSetting?.value === "false") {
    return res.status(403).json({ error: "Регистрация временно закрыта" });
  }

  const parsed = verifyCodeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Введите 6-значный код из письма" });
  }

  const { email, code } = parsed.data;

  const record = await prisma.verificationCode.findFirst({
    where: { email, purpose: "register", used: 0 },
    orderBy: { created_at: "desc" },
  });

  if (!record) {
    return res.status(400).json({ error: "Код не найден. Запросите новый код" });
  }
  const flow = startFlow(log, "register", { codeId: record.id, attempt: record.attempts + 1 }, { resumed: true });

  // Check expiry
  const now = new Date();
  const expiresAt = new Date(record.expires_at);
  if (now > expiresAt) {
    await prisma.verificationCode.update({
      where: { id: record.id },
      data: { used: 1 },
    });
    return res.status(400).json({ error: "Код истёк. Запросите новый код" });
  }

  // Check attempts
  if (record.attempts >= CODE_MAX_ATTEMPTS) {
    await prisma.verificationCode.update({
      where: { id: record.id },
      data: { used: 1 },
    });
    return res.status(400).json({ error: "Слишком много попыток. Запросите новый код" });
  }

  // Increment attempts
  await prisma.verificationCode.update({
    where: { id: record.id },
    data: { attempts: { increment: 1 } },
  });

  if (record.code !== code) {
    const remaining = CODE_MAX_ATTEMPTS - record.attempts - 1;
    return res.status(400).json({
      error: remaining > 0
        ? `Неверный код. Осталось попыток: ${remaining}`
        : "Неверный код. Запросите новый код"
    });
  }

  // Mark code as used
  await prisma.verificationCode.update({
    where: { id: record.id },
    data: { used: 1 },
  });
  flow.step("code_checked");

  // Create user from stored payload
  const { username, password_hash, avatar } = JSON.parse(record.payload);

  // Re-check uniqueness (race condition guard)
  const existsUser = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });
  if (existsUser) {
    return res.status(409).json({ error: "Это имя пользователя уже занято" });
  }
  const existsEmail = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existsEmail) {
    return res.status(409).json({ error: "Этот email уже используется" });
  }

  const userId = crypto.randomUUID();
  await prisma.user.create({
    data: { id: userId, username, password_hash, avatar, email },
  });

  req.session.user = { id: userId, name: username, avatar, showNsfw: false, showPolitics: false, mediaAllowed: true };
  flow.done({ userId });
  res.json({ ok: true, user: req.session.user });
}));

/* login — accepts username or email in the "login" field */
router.post("/auth/login", asyncHandler(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Некорректные данные" });

  const { login, password } = parsed.data;

  const user = await prisma.user.findFirst({
    where: { OR: [{ username: login }, { email: login }] },
    select: { id: true, username: true, password_hash: true, avatar: true, is_banned: true, show_nsfw: true, show_politics: true, is_media_allowed: true },
  });

  if (!user) {
    log.info("login refused: no such user");
    return res.status(401).json({ error: "Неверное имя пользователя или пароль" });
  }
  if (user.is_banned) {
    log.info({ userId: user.id }, "login refused: banned");
    return res.status(403).json({ error: "Аккаунт заблокирован" });
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    log.info({ userId: user.id }, "login refused: wrong password");
    return res.status(401).json({ error: "Неверное имя пользователя или пароль" });
  }

  req.session.user = {
    id: user.id,
    name: user.username,
    avatar: user.avatar,
    showNsfw: !!user.show_nsfw,
    showPolitics: !!user.show_politics,
    mediaAllowed: !!user.is_media_allowed,
  };

  res.json({ ok: true, user: req.session.user });
}));

/* logout */
router.post("/auth/logout", (req, res) => {
  // Before the session goes, or the request line would not know who it was.
  log.info("logout");
  req.session.destroy(() => res.json({ ok: true }));
});

/* forgot password step 1: send reset code */
router.post("/auth/forgot-password/send-code", asyncHandler(async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Введите корректный email" });
  }

  const { email } = parsed.data;

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, username: true },
  });
  if (!user) {
    // Don't reveal whether email exists — still return ok
    log.info("password reset requested for an unknown email");
    return res.json({ ok: true });
  }

  const flow = startFlow(log, "password_reset", { userId: user.id });

  // Invalidate any existing unused codes for this email + purpose
  await prisma.verificationCode.updateMany({
    where: { email, purpose: "reset", used: 0 },
    data: { used: 1 },
  });

  const code = generateCode();
  const id = crypto.randomUUID();
  const expires_at = new Date(Date.now() + CODE_EXPIRY_MINUTES * 60 * 1000).toISOString();

  await prisma.verificationCode.create({
    data: {
      id, email, code, purpose: "reset",
      payload: JSON.stringify({ userId: user.id, username: user.username }),
      expires_at,
    },
  });
  flow.step("code_created", { codeId: id });

  try {
    await sendVerificationEmail(email, code, "reset");
  } catch (err) {
    flow.fail(err);
    return res.status(500).json({ error: err.message });
  }

  flow.step("code_sent");
  res.json({ ok: true });
}));

/* forgot password step 2: verify code and set new password */
router.post("/auth/forgot-password/reset", asyncHandler(async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === "newPassword") return res.status(400).json({ error: "Пароль: минимум 6 символов" });
    if (field === "code") return res.status(400).json({ error: "Введите 6-значный код из письма" });
    return res.status(400).json({ error: "Некорректные данные" });
  }

  const { email, code, newPassword } = parsed.data;

  const record = await prisma.verificationCode.findFirst({
    where: { email, purpose: "reset", used: 0 },
    orderBy: { created_at: "desc" },
  });

  if (!record) {
    return res.status(400).json({ error: "Код не найден. Запросите новый код" });
  }
  const flow = startFlow(log, "password_reset", { codeId: record.id, attempt: record.attempts + 1 }, { resumed: true });

  // Check expiry
  const now = new Date();
  const expiresAt = new Date(record.expires_at);
  if (now > expiresAt) {
    await prisma.verificationCode.update({
      where: { id: record.id },
      data: { used: 1 },
    });
    return res.status(400).json({ error: "Код истёк. Запросите новый код" });
  }

  // Check attempts
  if (record.attempts >= CODE_MAX_ATTEMPTS) {
    await prisma.verificationCode.update({
      where: { id: record.id },
      data: { used: 1 },
    });
    return res.status(400).json({ error: "Слишком много попыток. Запросите новый код" });
  }

  // Increment attempts
  await prisma.verificationCode.update({
    where: { id: record.id },
    data: { attempts: { increment: 1 } },
  });

  if (record.code !== code) {
    const remaining = CODE_MAX_ATTEMPTS - record.attempts - 1;
    return res.status(400).json({
      error: remaining > 0
        ? `Неверный код. Осталось попыток: ${remaining}`
        : "Неверный код. Запросите новый код"
    });
  }

  // Mark code as used
  await prisma.verificationCode.update({
    where: { id: record.id },
    data: { used: 1 },
  });

  // Get user and update password
  const { userId } = JSON.parse(record.payload);
  flow.step("code_checked", { userId });
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, avatar: true, is_banned: true, show_nsfw: true, show_politics: true, is_media_allowed: true },
  });
  if (!user) {
    return res.status(400).json({ error: "Пользователь не найден" });
  }
  if (user.is_banned) {
    return res.status(403).json({ error: "Аккаунт заблокирован" });
  }

  const newHash = await hashPassword(newPassword);
  await prisma.user.update({
    where: { id: userId },
    data: { password_hash: newHash },
  });

  // Auto-login
  req.session.user = { id: user.id, name: user.username, avatar: user.avatar, showNsfw: !!user.show_nsfw, showPolitics: !!user.show_politics, mediaAllowed: !!user.is_media_allowed };
  flow.done();
  res.json({ ok: true, user: req.session.user });
}));

export default router;
