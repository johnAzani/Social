import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = getDb();
  const post = db.prepare("SELECT id, author_id FROM posts WHERE id = ?").get(id) as
    | { id: string; author_id: string }
    | undefined;

  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  if (post.author_id !== user.id && user.role !== "admin" && user.role !== "moderator") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  db.prepare("DELETE FROM posts WHERE id = ?").run(id);
  logAudit(user.id, "post.delete", "post", id);
  return NextResponse.json({ ok: true });
}
