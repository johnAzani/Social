import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = getDb();
  const exists = db
    .prepare("SELECT 1 FROM community_members WHERE community_id = ? AND user_id = ?")
    .get(id, user.id);

  if (exists) {
    db.prepare("DELETE FROM community_members WHERE community_id = ? AND user_id = ?").run(id, user.id);
    return NextResponse.json({ joined: false });
  } else {
    db.prepare("INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(
      id,
      user.id,
      Date.now()
    );
    return NextResponse.json({ joined: true });
  }
}
