import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { checkRateLimit, getCurrentUser } from "@/lib/auth";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!checkRateLimit(`post:${user.id}`, 15, 60_000)) {
    return NextResponse.json({ error: "Posting too fast. Please wait a moment." }, { status: 429 });
  }

  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 2000);
  const postType = String(body.post_type || "text");
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);
  const mediaAlt = String(body.media_alt || "").trim().slice(0, 200);
  const communityId = body.community_id ? String(body.community_id) : null;
  const pollOptions: string[] = Array.isArray(body.poll_options)
    ? body.poll_options.map((o: unknown) => String(o || "").trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!content && !mediaUrl && pollOptions.length < 2) {
    return NextResponse.json({ error: "Post must have text, media, or a poll." }, { status: 400 });
  }

  const db = getDb();
  const id = newId("pst");
  const now = Date.now();
  const finalType = pollOptions.length >= 2 ? "poll" : postType;

  db.prepare(
    `INSERT INTO posts (id, author_id, community_id, content, post_type, media_url, media_mime, media_alt, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, user.id, communityId, content, finalType, mediaUrl, mediaMime, mediaAlt, now, now);

  // Create poll if options provided
  if (pollOptions.length >= 2) {
    const pollId = newId("pol");
    db.prepare("INSERT INTO polls (id, post_id, question, expires_at) VALUES (?, ?, ?, ?)").run(
      pollId,
      id,
      content || "Community Poll",
      now + 86400000 * 3
    );
    const insOpt = db.prepare("INSERT INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)");
    pollOptions.forEach((label, idx) => {
      insOpt.run(newId("opt"), pollId, label.slice(0, 80), idx);
    });
  }

  // Extract & link hashtags
  const tags = Array.from(new Set((content.match(/#[a-zA-Z0-9_]{2,30}/g) || []).map((t) => t.slice(1).toLowerCase())));
  for (const tag of tags) {
    let existing = db.prepare("SELECT id FROM hashtags WHERE tag = ?").get(tag) as { id: string } | undefined;
    if (!existing) {
      const hid = newId("tag");
      db.prepare("INSERT INTO hashtags (id, tag, post_count) VALUES (?, ?, 1)").run(hid, tag);
      existing = { id: hid };
    } else {
      db.prepare("UPDATE hashtags SET post_count = post_count + 1 WHERE id = ?").run(existing.id);
    }
    db.prepare("INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)").run(id, existing.id);
  }

  return NextResponse.json({ id, created_at: now }, { status: 201 });
}
