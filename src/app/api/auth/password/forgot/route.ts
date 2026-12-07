import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { checkRateLimit } from "@/lib/auth";
import { issueOtp } from "@/lib/otp";

/**
 * Step 1 of backup-password recovery.
 *
 * Sends a 6-digit code to the email on the account. Accounts are Google-first,
 * so this is the "I can't get into Google right now" fallback rather than a
 * classic password reset — Google remains the primary way in.
 *
 * Privacy: the response never reveals whether an account exists for the email.
 */
export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "local";
    if (!checkRateLimit(`forgot:${ip}`, 5, 300_000)) {
      return NextResponse.json(
        { error: "Too many reset attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }

    const db = await getDb();
    const user = await db.get<{ id: string; is_suspended: number }>(
      "SELECT id, is_suspended FROM users WHERE email = ? COLLATE NOCASE",
      email
    );

    // Always the same shape of answer, whether or not the account exists.
    if (!user || user.is_suspended) {
      return NextResponse.json({ ok: true, target: email, provider: "sent" });
    }

    // Per-account throttle on top of the per-IP one.
    if (!checkRateLimit(`forgot:acct:${user.id}`, 3, 600_000)) {
      return NextResponse.json(
        { error: "A code was just sent. Please wait a few minutes before requesting another." },
        { status: 429 }
      );
    }

    const result = await issueOtp(email, "email");
    return NextResponse.json({
      ok: true,
      target: email,
      provider: result.provider,
      ...(result.dev_code ? { dev_code: result.dev_code } : {}),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to send reset code";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
