import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";

/**
 * GET /api/admin/reports/:id/content — staff-only re-read of a reported message
 * or group.
 *
 * A report only carries a reference, so without this an admin can see that
 * something was reported but not what. Opening the content is itself audited:
 * staff reading private conversations must always leave a trace.
 *
 * The member list is deliberately withheld — an admin needs to judge the
 * message, not to learn who else is in the chat.
 */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const { id: reportId } = await context.params;
  const db = await getDb();

  const report = await db.get<{ target_type: string; target_id: string; reason: string }>(
    "SELECT target_type, target_id, reason FROM reports WHERE id = ?",
    reportId
  );
  if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });

  const type = String(report.target_type);

  if (type === "message") {
    const msg = await db.get<{
      id: string;
      conversation_id: string;
      sender_id: string;
      sender_username: string;
      content: string;
      media_url: string;
      media_mime: string;
      created_at: number;
      is_deleted: number;
      conversation_title: string;
      conversation_is_group: number;
    }>(
      `SELECT m.id, m.conversation_id, m.sender_id, u.username AS sender_username,
              m.content, COALESCE(m.media_url, '') AS media_url,
              COALESCE(m.media_mime, '') AS media_mime, m.created_at,
              COALESCE(m.is_deleted, 0) AS is_deleted,
              COALESCE(c.title, '') AS conversation_title,
              COALESCE(c.is_group, 0) AS conversation_is_group
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = ?`,
      String(report.target_id)
    );
    if (!msg) return NextResponse.json({ error: "The reported message no longer exists" }, { status: 404 });

    await logAudit(user.id, "admin.report_content_viewed", "message", msg.id, `report ${reportId}`);

    return NextResponse.json({
      kind: "message",
      message: {
        id: msg.id,
        sender_username: msg.sender_username,
        content: msg.content,
        media_url: msg.media_url || null,
        media_mime: msg.media_mime || null,
        created_at: msg.created_at,
        is_deleted: Boolean(msg.is_deleted),
      },
      context: {
        conversation_id: msg.conversation_id,
        title: msg.conversation_title,
        is_group: Boolean(msg.conversation_is_group),
      },
      report: { reason: report.reason },
    });
  }

  if (type === "conversation") {
    const conv = await db.get<{
      id: string;
      title: string;
      is_group: number;
      created_by: string | null;
      creator_username: string | null;
      description: string | null;
      created_at: number;
      member_count: number;
    }>(
      `SELECT c.id, COALESCE(c.title, '') AS title, COALESCE(c.is_group, 0) AS is_group,
              c.created_by, u.username AS creator_username, COALESCE(c.description, '') AS description,
              c.created_at,
              (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id = c.id) AS member_count
       FROM conversations c
       LEFT JOIN users u ON u.id = c.created_by
       WHERE c.id = ?`,
      String(report.target_id)
    );
    if (!conv) return NextResponse.json({ error: "The reported group no longer exists" }, { status: 404 });

    await logAudit(user.id, "admin.report_content_viewed", "conversation", conv.id, `report ${reportId}`);

    return NextResponse.json({
      kind: "conversation",
      conversation: {
        id: conv.id,
        title: conv.title,
        description: conv.description,
        is_group: Boolean(conv.is_group),
        creator_username: conv.creator_username,
        created_at: conv.created_at,
        member_count: conv.member_count,
      },
      report: { reason: report.reason },
    });
  }

  return NextResponse.json(
    { error: `This report type (${type}) has no private content to open.` },
    { status: 400 }
  );
}
