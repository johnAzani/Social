import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { insertSystemMessage, actorName } from "@/lib/system-messages";

// PATCH /api/conversations/[id] — rename a group / update its description (admins only)
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const conv = await db.get<{ id: string; is_group: number }>(
    "SELECT id, COALESCE(is_group,0) as is_group FROM conversations WHERE id = ?",
    id
  );
  if (!conv) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  if (!Number(conv.is_group)) return NextResponse.json({ error: "This is not a group" }, { status: 400 });

  const myRow = await db.get<{ is_admin?: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!myRow) return NextResponse.json({ error: "You are not in this group" }, { status: 403 });
  if (!Number(myRow.is_admin)) {
    return NextResponse.json({ error: "Only a group admin can edit the group" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const updates: string[] = [];
  const params: Array<string | number> = [];
  const systemEvents: Array<{ type: "renamed" | "description_changed" | "only_admins_on" | "only_admins_off"; content: string }> = [];

  if (Object.prototype.hasOwnProperty.call(body, "title")) {
    const title = String(body.title || "").trim().slice(0, 60);
    if (title.length < 2) return NextResponse.json({ error: "Group name must be at least 2 characters" }, { status: 400 });
    updates.push("title = ?");
    params.push(title);
    // WhatsApp-style: "~ Name changed the group name to “New name”."
    systemEvents.push({
      type: "renamed",
      content: `${actorName(me)} changed the group name to “${title}”.`,
    });
  }
  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    updates.push("description = ?");
    params.push(String(body.description || "").trim().slice(0, 300));
    systemEvents.push({
      type: "description_changed",
      content: `${actorName(me)} changed the group description.`,
    });
  }
  if (Object.prototype.hasOwnProperty.call(body, "only_admins_send")) {
    const on = body.only_admins_send ? 1 : 0;
    updates.push("only_admins_send = ?");
    params.push(on);
    systemEvents.push({
      type: on ? "only_admins_on" : "only_admins_off",
      content: on
        ? `${actorName(me)} turned on “Only admins can send messages”.`
        : `${actorName(me)} turned off “Only admins can send messages”.`,
    });
  }
  if (updates.length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });

  updates.push("updated_at = ?");
  params.push(Date.now());
  params.push(id);
  await db.run(`UPDATE conversations SET ${updates.join(", ")} WHERE id = ?`, ...params);

  for (const ev of systemEvents) {
    await insertSystemMessage(db, id, me.id, ev.type, ev.content);
  }

  const updated = await db.get(
    "SELECT id, COALESCE(title,'') as title, COALESCE(description,'') as description, COALESCE(only_admins_send,0) as only_admins_send FROM conversations WHERE id = ?",
    id
  );
  return NextResponse.json({ conversation: updated });
}

// DELETE /api/conversations/[id] — permanently delete a group (admins only)
export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const conv = await db.get<{ id: string; is_group: number }>(
    "SELECT id, COALESCE(is_group,0) as is_group FROM conversations WHERE id = ?",
    id
  );
  if (!conv) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  if (!Number(conv.is_group)) return NextResponse.json({ error: "This is not a group" }, { status: 400 });

  const myRow = await db.get<{ is_admin?: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!myRow || !Number(myRow.is_admin)) {
    return NextResponse.json({ error: "Only group admins can delete the group" }, { status: 403 });
  }

  await db.run("DELETE FROM messages WHERE conversation_id = ?", id);
  await db.run("DELETE FROM conversation_members WHERE conversation_id = ?", id);
  await db.run("DELETE FROM conversations WHERE id = ?", id);
  return NextResponse.json({ ok: true });
}
