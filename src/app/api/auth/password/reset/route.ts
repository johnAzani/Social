import { NextResponse } from "next/server";
import { getDb, hashPasswordSync } from "@/lib/db";
import { checkRateLimit, createSession, logAudit } from "@/lib/auth";
import { verifyAndConsumeOtp } from "@/lib/otp";

/**
 * Step 2 of backup-password recovery.
 *
 * Proves control of the account's email with the OTP, then sets a NEW backup
 * password (this also replaces the unusable random hash created at Google
 * signup). Every other session for that account is revoked: if someone was
 * already inside, resetting must lock them out. The caller is signed in after.
 */
export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "local";
    if (!checkRateLimit(`forgot:verify:${ip}`, 10, 300_000)) {
      return NextResponse.json(
        { error: "Too many attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const code = String(body.code || "").trim();
    const newPassword = String(body.new_password || "");

    if (!email) {
      return NextResponse.json({ error: "Email is required." }, { status: 400 });
    }
    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json({ error: "Enter the 6-digit code from your email." }, { status: 400 });
    }
    if (newPassword.length < 8) {
      return NextResponse.json({ error: "New password must be at least 8 characters." }, { status: 400 });
    }

    const db = await getDb();
    const user = await db.get<{ id: string; is_suspended: number }>(
      "SELECT id, is_suspended FROM users WHERE email = ? COLLATE NOCASE",
      email
    );
    // Same generic message as a bad code, so this endpoint can't be used to
    // discover which emails have accounts.
    if (!user || user.is_suspended) {
      return NextResponse.json({ error: "Invalid or expired code." }, { status: 400 });
    }

    const check = await verifyAndConsumeOtp(email, code);
    if (!check.ok) {
      return NextResponse.json({ error: check.error || "Invalid or expired code." }, { status: 400 });
    }

    const now = Date.now();
    await db.run(
      "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
      hashPasswordSync(newPassword),
      now,
      user.id
    );

    // Lock out anyone already holding a session for this account.
    await db.run("DELETE FROM sessions WHERE user_id = ?", user.id);
    await logAudit(user.id, "user.password_reset", "user", user.id);

    await createSession(user.id, req.headers.get("user-agent") || "");

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to reset password";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
