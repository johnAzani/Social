import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * Muted accounts — the read path plus an explicit action.
 *
 * `muted_users` has existed in the schema since the beginning and **nothing reads it**:
 * there was no route, no UI, and no writer. A table nothing consults is a promise
 * nobody kept, so this file is deliberately small: list, mute, unmute. The consumers
 * (feed ranking and chat/follower badges) read it in the same PR; without them muting
 * would be a switch that silently does nothing.
 *
 * Blocking stays in `POST /api/users/[username]/block` — mute is the quieter of the two
 * and must never sever a follow or hide a profile.
 */
export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const rows = await db.all<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string;
    is_verified: number;
    created_at: number;
  }>(
    `SELECT u.id, u.username, u.display_name, COALESCE(u.avatar_url, '') as avatar_url,
            COALESCE(u.is_verified, 0) as is_verified, m.created_at
     FROM muted_users m
     JOIN users u ON u.id = m.muted_id
     WHERE m.muter_id = ?
     ORDER BY m.created_at DESC
     LIMIT 200`,
    me.id
  );

  return NextResponse.json({ users: rows });
}

export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { username?: string; muted?: boolean };
  const username = String(body.username || "").trim().replace(/^@/, "").toLowerCase();
  if (!username) return NextResponse.json({ error: "Username required" }, { status: 400 });

  const db = await getDb();
  const target = await db.get<{ id: string }>("SELECT id FROM users WHERE username = ?", username);
  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === me.id) return NextResponse.json({ error: "Cannot mute yourself" }, { status: 400 });

  const shouldMute = body.muted !== false;
  if (shouldMute) {
    // Idempotent: muting twice is the same state, not an error. INSERT OR IGNORE keeps
    // a double tap (or a retried request) from failing.
    await db.run(
      "INSERT OR IGNORE INTO muted_users (muter_id, muted_id, created_at) VALUES (?, ?, ?)",
      me.id,
      target.id,
      Date.now()
    );
  } else {
    await db.run("DELETE FROM muted_users WHERE muter_id = ? AND muted_id = ?", me.id, target.id);
  }

  return NextResponse.json({ muted: shouldMute });
}
