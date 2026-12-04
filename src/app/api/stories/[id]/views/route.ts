import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// GET /api/stories/[id]/views — who viewed my status (author only)
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const story = await db.get<{ author_id: string }>("SELECT author_id FROM stories WHERE id = ?", id);
  if (!story) return NextResponse.json({ error: "Story not found" }, { status: 404 });
  if (story.author_id !== me.id) {
    return NextResponse.json({ error: "Only the author can see who viewed a status" }, { status: 403 });
  }

  const viewers = await db.all(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, sv.viewed_at
     FROM story_views sv
     JOIN users u ON u.id = sv.viewer_id
     WHERE sv.story_id = ?
     ORDER BY sv.viewed_at DESC`,
    id
  );

  return NextResponse.json({ viewers, count: viewers.length });
}
