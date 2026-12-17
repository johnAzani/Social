import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, newId } from "@/lib/db";

/**
 * What this member has told the feed to hide, newest first.
 *
 * Undo existed from the moment the mark was made — but only for six seconds, in
 * the toast. Miss it and the row was permanent *and invisible*: there was no
 * read path at all, so nobody could answer "what have I asked the feed to
 * hide?", which is the first question anyone asks when their feed feels
 * strangely thin. A surface that can mark must be able to show its marks, or the
 * marking is not honest. `blocked_users` had exactly this gap and exactly this
 * fix (see /api/users/me/blocked/route.ts).
 *
 * LEFT JOIN, deliberately. `feed_feedback` has no foreign key, so a mark
 * OUTLIVES the post it was made on — and both ranking penalties JOIN posts, so
 * an orphan row silently stops shaping the feed while lingering in the table
 * forever. An INNER JOIN would hide those rows and make them impossible to
 * clear; instead they are returned flagged `post_gone`, so the ledger says the
 * truth about which marks are still doing something.
 *
 * Content is truncated server-side: this is a recognition list, not a reader,
 * and 200 full posts would be a lot of bytes to scroll past to find one button.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const marks = await db.all<{
    post_id: string;
    created_at: number;
    content: string;
    author_username: string;
    author_name: string;
    author_avatar: string;
    author_verified: number;
    post_gone: number;
  }>(
    `SELECT ff.post_id, ff.created_at,
            SUBSTR(COALESCE(p.content, ''), 1, 140) AS content,
            COALESCE(u.username, '') AS author_username,
            COALESCE(u.display_name, '') AS author_name,
            COALESCE(u.avatar_url, '') AS author_avatar,
            COALESCE(u.is_verified, 0) AS author_verified,
            CASE WHEN p.id IS NULL THEN 1 ELSE 0 END AS post_gone
     FROM feed_feedback ff
     -- A post under a moderator's flag reads as gone here, through the same
     -- LEFT JOIN that already handles a deleted one: this ledger quotes 140
     -- characters of the post back to the person who marked it, and that person
     -- is an audience. The mark survives (it is theirs, and it still shapes
     -- their ranking); the content does not.
     LEFT JOIN posts p ON p.id = ff.post_id AND COALESCE(p.flagged_at, 0) = 0
     LEFT JOIN users u ON u.id = p.author_id
     WHERE ff.user_id = ?
     ORDER BY ff.created_at DESC
     LIMIT 200`,
    user.id
  );

  return NextResponse.json({ marks });
}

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
