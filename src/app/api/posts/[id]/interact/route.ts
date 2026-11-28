import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json();
  const action = String(body.action || "");
  const db = getDb();

  const post = db.prepare("SELECT id, author_id FROM posts WHERE id = ?").get(id) as
    | { id: string; author_id: string }
    | undefined;
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });

  if (action === "like") {
    const exists = db.prepare("SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?").get(user.id, id);
    if (exists) {
      db.prepare("DELETE FROM likes WHERE user_id = ? AND post_id = ?").run(user.id, id);
      return NextResponse.json({ active: false });
    }
    db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run(user.id, id, Date.now());
    createNotification({
      userId: post.author_id,
      actorId: user.id,
      type: "like",
      entityId: id,
      message: `${user.display_name} liked your post`,
    });
    return NextResponse.json({ active: true });
  }

  if (action === "repost") {
    const exists = db.prepare("SELECT 1 FROM reposts WHERE user_id = ? AND post_id = ?").get(user.id, id);
    if (exists) {
      db.prepare("DELETE FROM reposts WHERE user_id = ? AND post_id = ?").run(user.id, id);
      return NextResponse.json({ active: false });
    }
    db.prepare("INSERT INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)").run(user.id, id, Date.now());
    createNotification({
      userId: post.author_id,
      actorId: user.id,
      type: "repost",
      entityId: id,
      message: `${user.display_name} reposted your post`,
    });
    return NextResponse.json({ active: true });
  }

  if (action === "bookmark") {
    const exists = db.prepare("SELECT 1 FROM bookmarks WHERE user_id = ? AND post_id = ?").get(user.id, id);
    if (exists) {
      db.prepare("DELETE FROM bookmarks WHERE user_id = ? AND post_id = ?").run(user.id, id);
      return NextResponse.json({ active: false });
    }
    db.prepare("INSERT INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)").run(user.id, id, Date.now());
    return NextResponse.json({ active: true });
  }

  if (action === "vote") {
    const optionId = String(body.optionId || "");
    const poll = db.prepare("SELECT id FROM polls WHERE post_id = ?").get(id) as { id: string } | undefined;
    if (!poll) return NextResponse.json({ error: "Poll not found" }, { status: 404 });
    const opt = db.prepare("SELECT id FROM poll_options WHERE id = ? AND poll_id = ?").get(optionId, poll.id);
    if (!opt) return NextResponse.json({ error: "Invalid poll option" }, { status: 400 });

    db.prepare(
      `INSERT INTO poll_votes (poll_id, option_id, user_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(poll_id, user_id) DO UPDATE SET option_id = excluded.option_id`
    ).run(poll.id, optionId, user.id, Date.now());
    return NextResponse.json({ voted: optionId });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
