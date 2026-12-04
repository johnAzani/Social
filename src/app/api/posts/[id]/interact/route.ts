import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json();
  const action = String(body.action || "");
  const db = await getDb();

  const post = await db.get<{ id: string; author_id: string }>("SELECT id, author_id FROM posts WHERE id = ?", id);
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });

  if (action === "like") {
    const exists = await db.get("SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?", user.id, id);
    if (exists) {
      await db.run("DELETE FROM likes WHERE user_id = ? AND post_id = ?", user.id, id);
      return NextResponse.json({ active: false });
    }
    await db.run("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)", user.id, id, Date.now());
    const existingNotif = await db.get(
      "SELECT id FROM notifications WHERE user_id = ? AND actor_id = ? AND type = 'like' AND entity_id = ?",
      post.author_id,
      user.id,
      id
    );
    if (!existingNotif) {
      await createNotification({
        userId: post.author_id,
        actorId: user.id,
        type: "like",
        entityId: id,
        message: `${user.display_name} liked your post`,
      });
    }
    return NextResponse.json({ active: true });
  }

  if (action === "repost") {
    const exists = await db.get("SELECT 1 FROM reposts WHERE user_id = ? AND post_id = ?", user.id, id);
    if (exists) {
      await db.run("DELETE FROM reposts WHERE user_id = ? AND post_id = ?", user.id, id);
      return NextResponse.json({ active: false });
    }
    await db.run("INSERT OR IGNORE INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)", user.id, id, Date.now());
    const existingNotif = await db.get(
      "SELECT id FROM notifications WHERE user_id = ? AND actor_id = ? AND type = 'repost' AND entity_id = ?",
      post.author_id,
      user.id,
      id
    );
    if (!existingNotif) {
      await createNotification({
        userId: post.author_id,
        actorId: user.id,
        type: "repost",
        entityId: id,
        message: `${user.display_name} reposted your post`,
      });
    }
    return NextResponse.json({ active: true });
  }

  if (action === "bookmark") {
    const exists = await db.get("SELECT 1 FROM bookmarks WHERE user_id = ? AND post_id = ?", user.id, id);
    if (exists) {
      await db.run("DELETE FROM bookmarks WHERE user_id = ? AND post_id = ?", user.id, id);
      return NextResponse.json({ active: false });
    }
    await db.run("INSERT OR IGNORE INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)", user.id, id, Date.now());
    return NextResponse.json({ active: true });
  }

  if (action === "vote") {
    const optionId = String(body.optionId || "");
    const poll = await db.get<{ id: string }>("SELECT id FROM polls WHERE post_id = ?", id);
    if (!poll) return NextResponse.json({ error: "Poll not found" }, { status: 404 });
    const opt = await db.get("SELECT id FROM poll_options WHERE id = ? AND poll_id = ?", optionId, poll.id);
    if (!opt) return NextResponse.json({ error: "Invalid poll option" }, { status: 400 });

    await db.run(
      `INSERT INTO poll_votes (poll_id, option_id, user_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(poll_id, user_id) DO UPDATE SET option_id = excluded.option_id`,
      poll.id,
      optionId,
      user.id,
      Date.now()
    );
    return NextResponse.json({ voted: optionId });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
