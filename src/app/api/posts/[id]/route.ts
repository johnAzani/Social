import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { can, effectivePermissions } from "@/lib/staff";

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const post = await db.get<{ id: string; author_id: string }>("SELECT id, author_id FROM posts WHERE id = ?", id);

  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  // Moderators hold reports.act; the old role check gave it to them implicitly.
  if (post.author_id !== user.id && !can(await effectivePermissions(user), "reports.act")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await db.run("DELETE FROM posts WHERE id = ?", id);
  await logAudit(user.id, "post.delete", "post", id);
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const content = String(body.content || "").trim().slice(0, 2000);
  if (!content) return NextResponse.json({ error: "Post content cannot be empty." }, { status: 400 });

  const db = await getDb();
  const post = await db.get<{ id: string; author_id: string }>("SELECT id, author_id FROM posts WHERE id = ?", id);
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  if (post.author_id !== user.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  await db.run("UPDATE posts SET content = ? WHERE id = ?", content, id);
  await logAudit(user.id, "post.edit", "post", id);
  return NextResponse.json({ ok: true, content });
}
