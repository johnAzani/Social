import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, newId } from "@/lib/db";

// "See less like this." One tap writes a single row; the For You score
// generalises it into an author-level and a hashtag-level penalty, and the
// post itself is filtered out of this reader's feed entirely. Negative
// signal is the half of personalisation that keeps it honest: without an
// explicit "less of this", a ranking engine can only guess at dislike.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { post_id?: string };
  const postId = String(body.post_id || "").trim();
  if (!postId) return NextResponse.json({ error: "post_id required" }, { status: 400 });

  const db = await getDb();
  const post = await db.get<{ id: string }>("SELECT id FROM posts WHERE id = ?", postId);
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });

  await db.run(
    "INSERT OR IGNORE INTO feed_feedback (id, user_id, post_id, created_at) VALUES (?, ?, ?, ?)",
    newId("fbk"),
    user.id,
    postId,
    Date.now()
  );
  return NextResponse.json({ ok: true }, { status: 201 });
}

/**
 * Undo it.
 *
 * The POST above used to be permanent: one mistap quietly re-ranked this
 * reader's whole feed, because the score generalises a single row into an
 * author-level penalty (-5.0) and a hashtag-level one (-2.0), and there was no
 * way to take it back short of a database edit. A signal that is cheap to give
 * must be cheap to retract — otherwise "see less like this" is a trap door.
 *
 * Idempotent on purpose: undoing an undo, or undoing after the row was already
 * cleared elsewhere, is a success (removed: 0) rather than a 404. The member
 * tapped Undo and the ledger now says what they want; nothing is gained by
 * reporting an error for already being in the desired state.
 *
 * Scoped to the caller's own row by `user_id`, so this can never retract
 * somebody else's feedback — and the post itself is not touched.
 */
export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Body first (what the client sends), query string as a fallback for any
  // HTTP layer that refuses a body on DELETE.
  const body = (await req.json().catch(() => ({}))) as { post_id?: string };
  const fromQuery = new URL(req.url).searchParams.get("post_id");
  const postId = String(body.post_id || fromQuery || "").trim();
  if (!postId) return NextResponse.json({ error: "post_id required" }, { status: 400 });

  const db = await getDb();
  const result = await db.run(
    "DELETE FROM feed_feedback WHERE user_id = ? AND post_id = ?",
    user.id,
    postId
  );
  return NextResponse.json({ ok: true, removed: Number(result?.changes ?? 0) });
}
