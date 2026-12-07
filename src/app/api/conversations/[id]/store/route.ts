import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// POST /api/conversations/[id]/store — connect/disconnect the group to the caller's store.
// ONLY the group creator (created_by) may manage the link, and only their own store
// can be attached — group admins and platform admins cannot bolt a store onto a group
// they did not create.
// { connect: true }  → link caller's own store (must have created one)
// { connect: false } → unlink the currently connected store
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const connect = Boolean(body.connect);

  const db = await getDb();
  const group = await db.get<{ id: string; is_group: number; created_by: string }>(
    "SELECT id, COALESCE(is_group,0) as is_group, COALESCE(created_by,'') as created_by FROM conversations WHERE id = ?",
    id
  );
  if (!group) return NextResponse.json({ error: "Group not found" }, { status: 404 });
  if (!Number(group.is_group)) return NextResponse.json({ error: "Not a group chat" }, { status: 400 });

  const roleRow = await db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  const isMember = Boolean(roleRow);
  if (!isMember) return NextResponse.json({ error: "You are not in this chat" }, { status: 403 });
  if (group.created_by !== me.id) {
    return NextResponse.json({ error: "Only the group creator can connect or disconnect a store" }, { status: 403 });
  }

  if (!connect) {
    await db.run("UPDATE conversations SET store_id = '', updated_at = ? WHERE id = ?", Date.now(), id);
    return NextResponse.json({ ok: true, store_id: "", store_handle: "", store_name: "" });
  }

  const store = await db.get<{ id: string; handle: string; name: string }>(
    "SELECT id, handle, name FROM stores WHERE owner_id = ?",
    me.id
  );
  if (!store) {
    return NextResponse.json({ error: "Create your store first", needsStore: true }, { status: 409 });
  }

  await db.run("UPDATE conversations SET store_id = ?, updated_at = ? WHERE id = ?", store.id, Date.now(), id);
  return NextResponse.json({ ok: true, store_id: store.id, store_handle: store.handle, store_name: store.name });
}
