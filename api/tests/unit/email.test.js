import { describe, it, expect, vi, beforeAll } from "vitest";
import { captureLogs } from "../log-capture.js";

// vi.hoisted ensures mockEmailsSend is available inside the vi.mock factory,
// which is hoisted above regular variable declarations.
const mockEmailsSend = vi.hoisted(() => vi.fn());

vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    this.emails = { send: mockEmailsSend };
  }),
}));

// ── No-client path (RESEND_API_KEY unset) ─────────────────────────────────────

describe("sendVerificationEmail — no API key configured", () => {
  let sendVerificationEmail;

  beforeAll(async () => {
    delete process.env.RESEND_API_KEY;
    vi.resetModules();
    const mod = await import("../../src/email.js");
    sendVerificationEmail = mod.sendVerificationEmail;
  });

  it("resolves without throwing for purpose='register'", async () => {
    await expect(
      sendVerificationEmail("alice@test.local", "123456", "register")
    ).resolves.toBeUndefined();
  });

  it("resolves without throwing for purpose='reset'", async () => {
    await expect(
      sendVerificationEmail("alice@test.local", "654321", "reset")
    ).resolves.toBeUndefined();
  });

  it("resolves without throwing for purpose='email_change'", async () => {
    await expect(
      sendVerificationEmail("alice@test.local", "111111", "email_change")
    ).resolves.toBeUndefined();
  });

  it.each([
    ["development", true],
    ["production", false],
  ])("with no API key, NODE_ENV=%s: the code is logged: %s, the address never", async (env, logged) => {
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = env;
    vi.resetModules();
    const logs = captureLogs();
    try {
      const mod = await import("../../src/email.js");
      await mod.sendVerificationEmail("bob@test.local", "999999", "register");
      expect(logs.lines()).toHaveLength(1);
      expect(logs.text().includes("999999")).toBe(logged);
      expect(logs.text()).not.toContain("bob");
    } finally {
      logs.restore();
      process.env.NODE_ENV = saved;
    }
  });
});

// ── With-client path (RESEND_API_KEY set) ─────────────────────────────────────

describe("sendVerificationEmail — with API key configured", () => {
  let sendVerificationEmail;

  beforeAll(async () => {
    process.env.RESEND_API_KEY = "test-resend-key";
    process.env.EMAIL_FROM = "noreply@vopley.net";

    vi.resetModules();
    mockEmailsSend.mockResolvedValue({ data: { id: "mock-id" }, error: null });

    const mod = await import("../../src/email.js");
    sendVerificationEmail = mod.sendVerificationEmail;
  });

  it("calls emails.send with correct recipient and subject for register", async () => {
    await sendVerificationEmail("alice@test.local", "123456", "register");
    expect(mockEmailsSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "alice@test.local",
        subject: expect.stringContaining("регистрации"),
      })
    );
  });

  it("calls emails.send with correct subject for reset", async () => {
    await sendVerificationEmail("alice@test.local", "654321", "reset");
    expect(mockEmailsSend).toHaveBeenCalledWith(
      expect.objectContaining({ subject: expect.stringContaining("пароля") })
    );
  });

  it("calls emails.send with correct subject for email_change", async () => {
    await sendVerificationEmail("alice@test.local", "111111", "email_change");
    expect(mockEmailsSend).toHaveBeenCalledWith(
      expect.objectContaining({ subject: expect.stringContaining("email") })
    );
  });

  it("includes the code in both text and html body", async () => {
    await sendVerificationEmail("alice@test.local", "777777", "register");
    const call = mockEmailsSend.mock.calls.at(-1)[0];
    expect(call.text).toContain("777777");
    expect(call.html).toContain("777777");
  });

  it("throws a user-friendly error when send returns an error", async () => {
    mockEmailsSend.mockResolvedValueOnce({ data: null, error: { message: "API error" } });
    await expect(
      sendVerificationEmail("alice@test.local", "000000", "register")
    ).rejects.toThrow("Не удалось отправить письмо");
  });
});
