import { NextResponse } from "next/server";
import { getDb, hashPasswordSync, newId, normalizePhone } from "@/lib/db";
import { checkRateLimit, createSession, logAudit } from "@/lib/auth";
import { verifyAndConsumeOtp } from "@/lib/otp";

export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "local";
    if (!checkRateLimit(`reg:${ip}`, 10, 60_000)) {
      return NextResponse.json({ error: "Too many registration attempts. Try again shortly." }, { status: 429 });
    }

    const body = await req.json();
    const username = String(body.username || "").trim().toLowerCase();
    const rawEmail = String(body.email || "").trim().toLowerCase();
    const rawPhone = String(body.phone || "").trim();
    const phone = rawPhone ? normalizePhone(rawPhone) : "";
    const password = String(body.password || "");
    const displayName = String(body.display_name || username).trim();

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return NextResponse.json({ error: "Username must be 3-24 characters (letters, numbers, underscores)." }, { status: 400 });
    }
    if (!rawEmail && !rawPhone) {
      return NextResponse.json({ error: "Please provide either an email address or a phone number." }, { status: 400 });
    }
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (rawPhone && !phone) {
      return NextResponse.json({ error: "Please enter a valid phone number (e.g. 08012345678 or +2348012345678)." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
    }

    // Verify 6-digit OTP if submitted (required by UI)
    const otpCode = String(body.otp_code || "").trim();
    if (otpCode) {
      const otpTarget = phone || rawEmail;
      const check = await verifyAndConsumeOtp(otpTarget, otpCode);
      if (!check.ok) {
        return NextResponse.json({ error: check.error || "Invalid OTP code." }, { status: 400 });
      }
    }

    // Internal fallback email if registering with phone only (keeps existing NOT NULL UNIQUE schema intact)
    const email = rawEmail || `${phone.replace("+", "")}@phone.kora.local`;

    const db = await getDb();
    const existing = phone
      ? await db.get("SELECT id FROM users WHERE username = ? OR email = ? OR phone = ?", username, email, phone)
      : await db.get("SELECT id FROM users WHERE username = ? OR email = ?", username, email);
    if (existing) {
      return NextResponse.json({ error: "Username, email, or phone number is already registered." }, { status: 409 });
    }

    const id = newId("usr");
    const now = Date.now();
    const passwordHash = hashPasswordSync(password);

    await db.run(
      `INSERT INTO users (id, username, email, phone, password_hash, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      username,
      email,
      phone || null,
      passwordHash,
      displayName.slice(0, 50),
      now,
      now
    );

    await createSession(id, req.headers.get("user-agent") || "");
    await logAudit(id, "user.register", "user", id, username);

    const user = await db.get(
      `SELECT id, username, email, phone, display_name, bio, location, website, avatar_url, cover_url,
              role, is_verified, is_private, data_saver, created_at
       FROM users WHERE id = ?`,
      id
    );

    return NextResponse.json({ user }, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Registration failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
