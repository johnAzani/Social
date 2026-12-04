import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const cleanCode = String(code || "").trim();
  if (!cleanCode) return NextResponse.json({ error: "Invalid invite link" }, { status: 400 });

  const db = await getDb();
  const conv = await db.get<{
    id: string;
    title: string;
    description: string;
    member_count: number;
  }>(
    `SELECT c.id, COALESCE(c.title,'') as title, COALESCE(c.description,'') as description,
            (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id = c.id) as member_count
     FROM conversations c
     WHERE c.invite_code = ? AND COALESCE(c.is_group,0) = 1`,
    cleanCode
  );

  if (!conv) {
    return NextResponse.json({ error: "This invite link is invalid or has been reset." }, { status: 404 });
  }

  const me = await getCurrentUser().catch(() => null);
  let isMember = false;
  if (me) {
    const row = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      conv.id,
      me.id
    );
    isMember = Boolean(row);
  }

  return NextResponse.json({
    id: conv.id,
    title: conv.title || "Group Chat",
    description: conv.description || "",
    member_count: Number(conv.member_count || 0),
    is_member: isMember,
    signed_in: Boolean(me),
  });
}
