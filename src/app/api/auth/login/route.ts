import { NextResponse } from "next/server";
import { getDb, verifyPasswordSync } from "@/lib/db";
import { checkRateLimit, createSession, logAudit } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "local";
    if (!checkRateLimit(`login:${ip}`, 15, 60_000)) {
      return NextResponse.json({ error: "Too many login attempts. Please wait a minute." }, { status: 429 });
    }

    const body = await req.json();
    const identifier = String(body.identifier || body.email || body.username || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (!identifier || !password) {
      return NextResponse.json({ error: "Username/email and password are required." }, { status: 400 });
    }

    const db = getDb();
    const row = db
      .prepare("SELECT * FROM users WHERE username = ? OR email = ?")
      .get(identifier, identifier) as
      | {
          id: string;
          username: string;
          email: string;
          password_hash: string;
          display_name: string;
          bio: string;
          location: string;
          website: string;
          avatar_url: string;
          cover_url: string;
          role: string;
          is_verified: number;
          is_private: number;
          is_suspended: number;
          data_saver: number;
          created_at: number;
        }
      | undefined;

    if (!row || !verifyPasswordSync(password, row.password_hash)) {
      return NextResponse.json({ error: "Invalid credentials." }, { status: 401 });
    }
    if (row.is_suspended) {
      return NextResponse.json({ error: "This account has been suspended." }, { status: 403 });
    }

    await createSession(row.id, req.headers.get("user-agent") || "");
    logAudit(row.id, "user.login", "user", row.id);

    const { password_hash: _, ...safeUser } = row;
    return NextResponse.json({ user: safeUser });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Login failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
