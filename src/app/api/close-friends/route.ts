import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// WhatsApp Close-Friends, per owner: GET reads my list, PUT replaces it.
// Members must be accounts I follow — the list narrows who sees a 'close'
// status, it never becomes a way to reach people who have not chosen me.
const MAX_CLOSE_FRIENDS = 50;

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const friends = await db.all(
    `SELECT u.id, u.username, u.display_name, u.avatar_url
     FROM close_friends cf
     JOIN users u ON u.id = cf.friend_id
     WHERE cf.user_id = ? AND u.is_suspended = 0
     ORDER BY u.display_name ASC`,
    me.id
  );
  return NextResponse.json({ friends });
}

export async function PUT(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { friend_ids?: unknown };
  if (!Array.isArray(body.friend_ids)) {
    return NextResponse.json({ error: "friend_ids must be an array" }, { status: 400 });
  }
  const raw: unknown[] = body.friend_ids;
  const ids = [...new Set(raw.map((v) => String(v)))].slice(0, MAX_CLOSE_FRIENDS);
  if (raw.length > MAX_CLOSE_FRIENDS) {
    return NextResponse.json({ error: `Close friends is capped at ${MAX_CLOSE_FRIENDS}` }, { status: 400 });
  }

  const db = await getDb();
  // Every id must be an account I follow: same source as the picker, so a
  // hand-crafted request cannot add strangers to the list.
  const following = await db.all<{ id: string }>(
    "SELECT following_id as id FROM follows WHERE follower_id = ?",
    me.id
  );
  const followed = new Set(following.map((f) => f.id));
  const rejected = ids.filter((id) => !followed.has(id));
  if (rejected.length > 0) {
    return NextResponse.json(
      { error: "Close friends can only include accounts you follow" },
      { status: 400 }
    );
  }

  const now = Date.now();
  await db.run("DELETE FROM close_friends WHERE user_id = ?", me.id);
  for (const id of ids) {
    await db.run(
      "INSERT OR IGNORE INTO close_friends (user_id, friend_id, created_at) VALUES (?, ?, ?)",
      me.id,
      id,
      now
    );
  }

  const friends = await db.all(
    `SELECT u.id, u.username, u.display_name, u.avatar_url
     FROM close_friends cf
     JOIN users u ON u.id = cf.friend_id
     WHERE cf.user_id = ? AND u.is_suspended = 0
     ORDER BY u.display_name ASC`,
    me.id
  );
  return NextResponse.json({ friends });
}
