import { NextResponse } from "next/server";
import { getDb, hashPasswordSync, newId } from "@/lib/db";
import { checkRateLimit, createSession, logAudit } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "local";
    if (!checkRateLimit(`reg:${ip}`, 10, 60_000)) {
      return NextResponse.json({ error: "Too many registration attempts. Try again shortly." }, { status: 429 });
    }

    const body = await req.json();
    const username = String(body.username || "").trim().toLowerCase();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const displayName = String(body.display_name || username).trim();

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return NextResponse.json({ error: "Username must be 3-24 characters (letters, numbers, underscores)." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
    }

    const db = await getDb();
    const existing = await db.get("SELECT id FROM users WHERE username = ? OR email = ?", username, email);
    if (existing) {
      return NextResponse.json({ error: "Username or email is already taken." }, { status: 409 });
    }

    const id = newId("usr");
    const now = Date.now();
    const passwordHash = hashPasswordSync(password);

    await db.run(
      `INSERT INTO users (id, username, email, password_hash, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      username,
      email,
      passwordHash,
      displayName.slice(0, 50),
      now,
      now
    );

    await createSession(id, req.headers.get("user-agent") || "");
    await logAudit(id, "user.register", "user", id, username);

    const user = await db.get(
      `SELECT id, username, email, display_name, bio, location, website, avatar_url, cover_url,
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
