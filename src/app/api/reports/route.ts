import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { renderableCommentClause } from "@/lib/commentThreads";
import { sendTelegramArchive } from "@/lib/telegram";
import { logEvent } from "@/lib/analytics";
import { rateLimit } from "@/lib/rate-limit";
import { canViewCirclePost, getCircleSnapshot } from "@/lib/circles";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const targetType = String(body.target_type || "post");
  const targetId = String(body.target_id || "").trim();
  const reason = String(body.reason || "").trim().slice(0, 400);

  if (!targetId || !reason) {
    return NextResponse.json({ error: "Target and reason are required" }, { status: 400 });
  }

  const db = await getDb();
  const reportLimit = await rateLimit(`report:${user.id}`, 10, 60 * 60_000);
  if (!reportLimit.allowed) {
    return NextResponse.json(
      { error: "You've sent several reports recently. Please wait before sending another.", retry_after: reportLimit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(reportLimit.retryAfterSeconds) } }
    );
  }

  if (targetType === "community") {
    const circle = await getCircleSnapshot(db, targetId, user.id);
    if (!circle || circle.archived_at > 0 || (circle.visibility === "private" && !circle.is_member)) {
      return NextResponse.json({ error: "Circle not found" }, { status: 404 });
    }
  } else if (targetType === "post") {
    const post = await db.get<{ community_id: string | null; community_visibility: string; flagged_at: number }>(
      "SELECT community_id, COALESCE(community_visibility, 'public') as community_visibility, COALESCE(flagged_at, 0) as flagged_at FROM posts WHERE id = ?",
      targetId
    );
    if (!post || Number(post.flagged_at) > 0 || !(await canViewCirclePost(db, post.community_id, post.community_visibility, user.id, targetId))) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }
  } else if (targetType === "comment") {
    const comment = await db.get<{ community_id: string | null; community_visibility: string; post_id: string; comment_hidden_at: number }>(
      `SELECT p.community_id, COALESCE(p.community_visibility, 'public') as community_visibility,
              p.id as post_id, COALESCE(cm.circle_hidden_at, 0) as comment_hidden_at
       FROM comments cm JOIN posts p ON p.id = cm.post_id WHERE cm.id = ? AND ${renderableCommentClause("cm")}`,
      targetId
    );
    if (!comment || Number(comment.comment_hidden_at) > 0 || !(await canViewCirclePost(db, comment.community_id, comment.community_visibility, user.id, comment.post_id))) {
      return NextResponse.json({ error: "Comment not found" }, { status: 404 });
    }
  }

  const duplicate = await db.get(
    "SELECT 1 FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'",
    user.id,
    targetType,
    targetId
  );
  if (duplicate) return NextResponse.json({ error: "You've already reported this item." }, { status: 409 });

  // Reporting a message or a group requires that the reporter could actually
  // see it — otherwise the endpoint becomes a way to fish for content in
  // conversations you were never part of.
  if (targetType === "message") {
    const msg = await db.get<{ conversation_id: string }>(
      "SELECT conversation_id FROM messages WHERE id = ?",
      targetId
    );
    if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    const member = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      msg.conversation_id,
      user.id
    );
    if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  } else if (targetType === "conversation") {
    const member = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      targetId,
      user.id
    );
    if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const id = newId("rpt");
  await db.run(
    `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    user.id,
    targetType,
    targetId,
    reason,
    Date.now()
  );

  await logAudit(user.id, "report.create", targetType, targetId, reason);
  void sendTelegramArchive("alert", `[Elsku Report] ${targetType}:${targetId} reported by @${user.username}: ${reason}`);

  void logEvent(user.id, "report_created");

  return NextResponse.json({ id }, { status: 201 });
}
