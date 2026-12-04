import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const conv = await db.get<{ id: string; is_group: number; invite_code: string }>(
    "SELECT id, COALESCE(is_group,0) as is_group, COALESCE(invite_code,'') as invite_code FROM conversations WHERE id = ?",
    id
  );
  if (!conv) return NextResponse.json({ error: "Group not found" }, { status: 404 });
  if (!Number(conv.is_group)) return NextResponse.json({ error: "Not a group" }, { status: 400 });

  const myRow = await db.get<{ is_admin?: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!myRow || !Number(myRow.is_admin)) {
    return NextResponse.json({ error: "Only group admins can manage invite links" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const reset = Boolean(body?.reset);

  if (conv.invite_code && !reset) {
    return NextResponse.json({ invite_code: conv.invite_code });
  }

  const code = newId("inv").replace(/[^a-zA-Z0-9]/g, "").slice(0, 16);
  await db.run("UPDATE conversations SET invite_code = ?, updated_at = ? WHERE id = ?", code, Date.now(), id);
  return NextResponse.json({ invite_code: code });
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const myRow = await db.get<{ is_admin?: number }>(
    "SELECT COALESCE(is_admin,0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!myRow || !Number(myRow.is_admin)) {
    return NextResponse.json({ error: "Only group admins can revoke invite links" }, { status: 403 });
  }

  await db.run("UPDATE conversations SET invite_code = '', updated_at = ? WHERE id = ?", Date.now(), id);
  return NextResponse.json({ ok: true });
}
