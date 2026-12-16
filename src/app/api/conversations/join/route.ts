import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { insertSystemMessage, actorName } from "@/lib/system-messages";

export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const code = String(body?.invite_code || "").trim();
  if (!code) return NextResponse.json({ error: "Invalid invite link" }, { status: 400 });

  const db = await getDb();
  const conv = await db.get<{ id: string; title: string; is_group: number }>(
    "SELECT id, COALESCE(title,'') as title, COALESCE(is_group,0) as is_group FROM conversations WHERE invite_code = ? AND COALESCE(is_group,0) = 1",
    code
  );
  if (!conv) return NextResponse.json({ error: "Invite link is invalid or expired" }, { status: 404 });

  const existing = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    conv.id,
    me.id
  );
  if (!existing) {
    const now = Date.now();
    await db.run(
      "INSERT INTO conversation_members (conversation_id, user_id, last_read_at, is_admin, joined_at) VALUES (?, ?, ?, 0, ?)",
      conv.id,
      me.id,
      now,
      now
    );
    await db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", now, conv.id);
    // WhatsApp-style centred pill: "~ Name joined using a group link."
    await insertSystemMessage(db, conv.id, me.id, "joined_link", `${actorName(me)} joined using a group link.`);
  }

  return NextResponse.json({ conversation_id: conv.id, title: conv.title || "Group Chat", joined: !existing });
}
