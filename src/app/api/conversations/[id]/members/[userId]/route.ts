import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { insertSystemMessage, actorName } from "@/lib/system-messages";

// DELETE /api/conversations/[id]/members/[userId]
// - userId === me  → leave the group (WhatsApp "Exit group")
// - otherwise      → admin removes a participant
export async function DELETE(_req: Request, context: { params: Promise<{ id: string; userId: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, userId } = await context.params;
  const db = await getDb();

  const conv = await db.get<{ id: string; is_group: number; title: string }>(
    "SELECT id, COALESCE(is_group,0) as is_group, COALESCE(title,'') as title FROM conversations WHERE id = ?",
    id
  );
  if (!conv) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

  const myRow = await db.get<{ is_admin?: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!myRow) return NextResponse.json({ error: "You are not in this chat" }, { status: 403 });

  const leaving = userId === me.id;
  if (!leaving && !Number(myRow.is_admin)) {
    return NextResponse.json({ error: "Only a group admin can remove participants" }, { status: 403 });
  }

  const targetRow = await db.get<{ user_id: string }>(
    "SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    userId
  );
  if (!targetRow) return NextResponse.json({ error: "That person is not in this group" }, { status: 404 });

  await db.run("DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, userId);

  // Leaving a 1-on-1 chat simply closes it for the person who left
  if (!Number(conv.is_group)) {
    return NextResponse.json({ ok: true, left: leaving, deleted: false });
  }

  const remaining = await db.all<{ user_id: string; is_admin: number }>(
    "SELECT user_id, COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ?",
    id
  );

  if (remaining.length === 0) {
    await db.run("DELETE FROM messages WHERE conversation_id = ?", id);
    await db.run("DELETE FROM conversations WHERE id = ?", id);
    return NextResponse.json({ ok: true, left: leaving, deleted: true });
  }

  // If an admin left and nobody is left in charge, promote the next member
  if (!remaining.some((r) => Number(r.is_admin))) {
    await db.run(
      "UPDATE conversation_members SET is_admin = 1 WHERE conversation_id = ? AND user_id = ?",
      id,
      remaining[0].user_id
    );
  }

  if (leaving) {
    await insertSystemMessage(db, id, me.id, "left", `${actorName(me)} left the group.`);
  } else {
    const removed = await db.get<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", userId);
    await insertSystemMessage(
      db,
      id,
      userId,
      "removed",
      `${actorName(removed)} was removed by ${actorName(me)}.`
    );
  }

  return NextResponse.json({ ok: true, left: leaving, deleted: false, member_count: remaining.length });
}

// PATCH /api/conversations/[id]/members/[userId] — make or dismiss admin (admins only)
export async function PATCH(req: Request, context: { params: Promise<{ id: string; userId: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, userId } = await context.params;
  const db = await getDb();

  const conv = await db.get<{ id: string; is_group: number; created_by: string }>(
    "SELECT id, COALESCE(is_group,0) as is_group, COALESCE(created_by,'') as created_by FROM conversations WHERE id = ?",
    id
  );
  if (!conv || !Number(conv.is_group)) return NextResponse.json({ error: "Group not found" }, { status: 404 });

  const myRow = await db.get<{ is_admin?: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!myRow || !Number(myRow.is_admin)) {
    return NextResponse.json({ error: "Only group admins can change admin roles" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const makeAdmin = Boolean(body?.is_admin);

  if (!makeAdmin && conv.created_by === userId) {
    return NextResponse.json({ error: "Cannot remove admin from the group creator" }, { status: 400 });
  }

  await db.run(
    "UPDATE conversation_members SET is_admin = ? WHERE conversation_id = ? AND user_id = ?",
    makeAdmin ? 1 : 0,
    id,
    userId
  );

  const target = await db.get<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", userId);
  await insertSystemMessage(
    db,
    id,
    userId,
    makeAdmin ? "made_admin" : "removed_admin",
    makeAdmin
      ? `${actorName(target)} was made an admin by ${actorName(me)}.`
      : `${actorName(target)} was dismissed as an admin by ${actorName(me)}.`
  );

  return NextResponse.json({ ok: true, is_admin: makeAdmin ? 1 : 0 });
}
