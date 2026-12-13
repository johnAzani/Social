import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { SESSION_COOKIE, hashToken } from "@/lib/auth";

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

/**
 * Final leg of the Android APK Google sign-in: the app opens
 * elsku://auth/complete?code=... which lands here inside the WebView.
 * The single-use code is exchanged for a real session cookie on THIS response,
 * so the WebView becomes signed in without Google ever seeing the WebView UA.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const origin = url.origin;
  const fail = (reason: string) =>
    NextResponse.redirect(`${origin}/?auth_error=${encodeURIComponent(reason)}`);

  const code = url.searchParams.get("code") || "";
  if (!/^[a-f0-9]{64}$/.test(code)) return fail("exchange_invalid");

  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const db = await getDb();
  const row = await db.get<{ user_id: string; expires_at: number }>(
    "SELECT user_id, expires_at FROM auth_exchanges WHERE code_hash = ? AND used = 0",
    codeHash
  );
  if (!row) return fail("exchange_invalid");
  if (Date.now() > Number(row.expires_at)) {
    await db.run("UPDATE auth_exchanges SET used = 1 WHERE code_hash = ?", codeHash);
    return fail("exchange_expired");
  }

  // Consume atomically — the code cannot be replayed
  const consumed = await db.run(
    "UPDATE auth_exchanges SET used = 1 WHERE code_hash = ? AND used = 0",
    codeHash
  );
  if (consumed.changes < 1) return fail("exchange_used");

  const user = await db.get<{ id: string; is_suspended: number }>(
    "SELECT id, is_suspended FROM users WHERE id = ?",
    row.user_id
  );
  if (!user) return fail("exchange_invalid");
  if (user.is_suspended) return fail("suspended");

  const rawToken = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  await db.run(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    newId("ses"),
    user.id,
    hashToken(rawToken),
    (req.headers.get("user-agent") || "").slice(0, 200),
    now + SESSION_TTL_MS,
    now
  );

  const res = NextResponse.redirect(`${origin}/`);
  res.cookies.set(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    secure: origin.startsWith("https://"),
  });
  return res;
}
