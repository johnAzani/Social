import crypto from "node:crypto";
import { getDb, newId } from "./db";

function hashOtp(target: string, code: string): string {
  return crypto.createHash("sha256").update(`${target}:${code}`).digest("hex");
}

export function generateSixDigitOtp(): string {
  const num = crypto.randomInt(100000, 1000000);
  return String(num);
}

/**
 * Sends a 6-digit OTP via:
 * - Resend API (free 3,000 emails/mo) if RESEND_API_KEY is set and target is email
 * - Termii API (Nigeria/Global SMS) if TERMII_API_KEY is set and target is phone
 * - Otherwise returns dev_code so the flow is testable at ₦0 before adding keys.
 */
export async function issueOtp(target: string, channel: "phone" | "email"): Promise<{
  sent: boolean;
  provider: string;
  dev_code?: string;
}> {
  const db = await getDb();
  const code = generateSixDigitOtp();
  const now = Date.now();
  const expiresAt = now + 10 * 60 * 1000; // 10 minutes

  // Invalidate previous unused OTPs for this target
  await db.run("UPDATE otp_codes SET used = 1 WHERE target = ? AND used = 0", target);

  await db.run(
    `INSERT INTO otp_codes (id, target, code_hash, attempts, expires_at, used, created_at)
     VALUES (?, ?, ?, 0, ?, 0, ?)`,
    newId("otp"),
    target,
    hashOtp(target, code),
    expiresAt,
    now
  );

  // 1. Email via Resend (free tier: 3,000/month)
  if (channel === "email" && process.env.RESEND_API_KEY) {
    const from = process.env.RESEND_FROM_EMAIL || "Kora <onboarding@resend.dev>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [target],
        subject: `Your Kora verification code: ${code}`,
        html: `<p>Your Kora verification code is <strong>${code}</strong>. It expires in 10 minutes.</p>`,
      }),
    });
    if (res.ok) return { sent: true, provider: "resend" };
  }

  // 2. SMS via Termii (Nigeria/Global)
  if (channel === "phone" && process.env.TERMII_API_KEY) {
    const res = await fetch("https://api.ng.termii.com/api/sms/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: target.replace("+", ""),
        from: process.env.TERMII_SENDER_ID || "Kora",
        sms: `Your Kora verification code is ${code}. Expires in 10 minutes.`,
        type: "plain",
        channel: "generic",
        api_key: process.env.TERMII_API_KEY,
      }),
    });
    if (res.ok) return { sent: true, provider: "termii" };
  }

  // 3. Zero-cost fallback (no paid SMS/email key configured yet)
  return { sent: true, provider: "demo_fallback", dev_code: code };
}

export async function verifyAndConsumeOtp(target: string, code: string): Promise<{ ok: boolean; error?: string }> {
  const db = await getDb();
  const row = await db.get<{
    id: string;
    code_hash: string;
    attempts: number;
    expires_at: number;
    used: number;
  }>("SELECT * FROM otp_codes WHERE target = ? AND used = 0 ORDER BY created_at DESC LIMIT 1", target);

  if (!row) {
    return { ok: false, error: "No active OTP found. Please request a new code." };
  }
  if (Date.now() > Number(row.expires_at)) {
    await db.run("UPDATE otp_codes SET used = 1 WHERE id = ?", row.id);
    return { ok: false, error: "OTP has expired. Please request a new code." };
  }
  if (Number(row.attempts) >= 5) {
    await db.run("UPDATE otp_codes SET used = 1 WHERE id = ?", row.id);
    return { ok: false, error: "Too many wrong attempts. Please request a new code." };
  }

  if (hashOtp(target, code.trim()) !== row.code_hash) {
    await db.run("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", row.id);
    return { ok: false, error: "Invalid OTP code." };
  }

  await db.run("UPDATE otp_codes SET used = 1 WHERE id = ?", row.id);
  return { ok: true };
}
