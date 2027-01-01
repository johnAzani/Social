import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";
import { canViewCirclePost, getCircleSnapshot } from "@/lib/circles";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json();
  const action = String(body.action || "");
  const db = await getDb();

  const post = await db.get<{
    id: string;
    author_id: string;
    flagged_at: number;
    community_id: string | null;
    community_visibility: string;
  }>(
    "SELECT id, author_id, community_id, COALESCE(community_visibility, 'public') as community_visibility, COALESCE(flagged_at, 0) as flagged_at FROM posts WHERE id = ?",
    id
  );
  if (!post || !(await canViewCirclePost(db, post.community_id, post.community_visibility, user.id, id))) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  // A flagged post cannot be liked, reposted, bookmarked or voted on by anyone
  // who can no longer see it. Amplifying it would defeat the quarantine, and a
  // repost would put it back in front of an audience by a route the flag does
  // not cover.
  if (Number(post.flagged_at) > 0 && post.author_id !== user.id) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  // Circle posts are readable beyond the membership but engaged with only
  // inside it (2027-01-01): like, bookmark and vote all need a seat in the
  // Circle. The owner counts as a member (snapshot role). Repost is covered
  // separately below — it does not exist on Circle posts at all.
  if (post.community_id) {
    const snapshot = await getCircleSnapshot(db, post.community_id, user.id);
    if (!snapshot?.is_member) {
      return NextResponse.json(
        { error: "Only Circle members can engage with its posts. Join the Circle to like, bookmark and vote." },
        { status: 403 }
      );
    }
  }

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
    // Circle posts carry no repost at all (2027-01-01): a Circle is a room,
    // not a broadcast. The undo above has already run, so a repost made
    // before the removal can still be taken down; a new one is refused for
    // member and outsider alike.
    if (post.community_id) {
      return NextResponse.json({ error: "Reposting is not available for Circle posts." }, { status: 403 });
    }
    if (post.author_id === user.id) {
      return NextResponse.json({ error: "You can't repost your own post." }, { status: 409 });
    }
    // Reposting a private account's post would dangle it in front of followers
    // who never asked to see that account — and while the feed's privacy clause
    // would still hide the post itself, the counter and the notification would
    // leak that it exists. So: a private post can only be reposted by its
    // author or an accepted follower.
    const author = await db.get<{ is_private: number | null }>(
      "SELECT COALESCE(is_private, 0) as is_private FROM users WHERE id = ?",
      post.author_id
    );
    if (Number(author?.is_private || 0) === 1 && post.author_id !== user.id) {
      const following = await db.get(
        "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
        user.id,
        post.author_id
      );
      if (!following) {
        return NextResponse.json({ error: "This post is from a private account" }, { status: 403 });
      }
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
