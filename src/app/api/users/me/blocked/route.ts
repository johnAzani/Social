import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * Who this account has blocked, newest first.
 *
 * There was no read path for `blocked_users` at all: the app could block someone and
 * then had no way to ever show — let alone undo — it. Blocking is now reversible from
 * Settings, which is the only place it can be undone, so this route is what makes the
 * feature honest.
 *
 * Unblocking goes through the existing `POST /api/users/[username]/block` toggle so
 * there is exactly one writer of the table, and the follow-sever on block stays in one
 * place.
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
            COALESCE(u.is_verified, 0) as is_verified, b.created_at
     FROM blocked_users b
     JOIN users u ON u.id = b.blocked_id
     WHERE b.blocker_id = ?
     ORDER BY b.created_at DESC
     LIMIT 200`,
    me.id
  );

  return NextResponse.json({ users: rows });
}
