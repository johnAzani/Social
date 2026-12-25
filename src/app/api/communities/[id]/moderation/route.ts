import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { canManageCircle, getCircleSnapshot } from "@/lib/circles";

type Ctx = { params: Promise<{ id: string }> };

async function requireCircleModerator(circleId: string, userId: string) {
  const db = await getDb();
  const access = await getCircleSnapshot(db, circleId, userId);
  if (!access || access.archived_at > 0) return { db, access: null };
  if (!canManageCircle(access.role)) return { db, access: null };
  return { db, access };
}

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const { db, access } = await requireCircleModerator(id, user.id);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const reports = await db.all<Record<string, unknown>>(
    `SELECT r.id, r.target_type, r.target_id, r.reason, r.created_at, r.status,
            reporter.username as reporter_username, reporter.display_name as reporter_name,
            COALESCE(p.content, cm.content, c.name, '') as target_preview,
            COALESCE(p.author_id, cm.author_id, c.owner_id, '') as target_author_id
     FROM reports r
     JOIN users reporter ON reporter.id = r.reporter_id
     LEFT JOIN posts p ON r.target_type = 'post' AND p.id = r.target_id AND p.community_id = ?
     LEFT JOIN comments cm ON r.target_type = 'comment' AND cm.id = r.target_id
     LEFT JOIN posts cp ON cp.id = cm.post_id AND cp.community_id = ?
     LEFT JOIN communities c ON r.target_type = 'community' AND c.id = r.target_id AND c.id = ?
     WHERE r.status = 'open' AND (
       (r.target_type = 'post' AND p.id IS NOT NULL)
       OR (r.target_type = 'comment' AND cp.id IS NOT NULL)
       OR (r.target_type = 'community' AND c.id IS NOT NULL)
     )
     ORDER BY r.created_at DESC LIMIT 50`,
    id,
    id,
    id
  );
  const hiddenContent = await db.all<Record<string, unknown>>(
    `SELECT 'post' as target_type, p.id as target_id, p.content as target_preview,
            p.circle_hidden_reason as reason, p.circle_hidden_at as created_at, u.username as author_username
     FROM posts p JOIN users u ON u.id = p.author_id
     WHERE p.community_id = ? AND COALESCE(p.circle_hidden_at, 0) > 0
     UNION ALL
     SELECT 'comment' as target_type, cm.id as target_id, cm.content as target_preview,
            cm.circle_hidden_reason as reason, cm.circle_hidden_at as created_at, u.username as author_username
     FROM comments cm JOIN posts p ON p.id = cm.post_id JOIN users u ON u.id = cm.author_id
     WHERE p.community_id = ? AND COALESCE(cm.circle_hidden_at, 0) > 0
     ORDER BY created_at DESC LIMIT 50`,
    id,
    id
  );
  return NextResponse.json({ reports, hidden_content: hiddenContent, my_role: access.role });
}

export async function POST(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const reportId = String(body.report_id || "").trim();
  const action = String(body.action || "");
  const targetType = String(body.target_type || "");
  const targetId = String(body.target_id || "").trim();
  if (!["dismiss", "remove", "archive_circle", "restore"].includes(action) || (action !== "restore" && !reportId)) {
    return NextResponse.json({ error: "Choose a report and a valid moderation action." }, { status: 400 });
  }
  const { db, access } = await requireCircleModerator(id, user.id);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (action === "restore") {
    if (!targetId || !["post", "comment"].includes(targetType)) {
      return NextResponse.json({ error: "Choose hidden Circle content to restore." }, { status: 400 });
    }
    const restored = targetType === "post"
      ? await db.run(
          "UPDATE posts SET circle_hidden_at = 0, circle_hidden_by = '', circle_hidden_reason = '' WHERE id = ? AND community_id = ? AND circle_hidden_at > 0",
          targetId,
          id
        )
      : await db.run(
          `UPDATE comments SET circle_hidden_at = 0, circle_hidden_by = '', circle_hidden_reason = ''
           WHERE id = ? AND circle_hidden_at > 0 AND post_id IN (SELECT id FROM posts WHERE community_id = ?)`,
          targetId,
          id
        );
    if (!restored.changes) return NextResponse.json({ error: "Hidden Circle content not found" }, { status: 404 });
    await logAudit(user.id, "circle.content_restore", targetType, targetId, id);
    return NextResponse.json({ ok: true, restored: true, target_type: targetType, target_id: targetId });
  }

  const report = await db.get<{ id: string; target_type: string; target_id: string; reason: string; status: string }>(
    `SELECT r.id, r.target_type, r.target_id, r.reason, r.status FROM reports r
     LEFT JOIN posts p ON r.target_type = 'post' AND p.id = r.target_id
     LEFT JOIN comments cm ON r.target_type = 'comment' AND cm.id = r.target_id
     LEFT JOIN posts cp ON cp.id = cm.post_id
     WHERE r.id = ? AND r.status = 'open'
       AND ((r.target_type = 'community' AND r.target_id = ?)
         OR (r.target_type = 'post' AND p.community_id = ?)
         OR (r.target_type = 'comment' AND cp.community_id = ?))`,
    reportId,
    id,
    id,
    id
  );
  if (!report) return NextResponse.json({ error: "Open Circle report not found" }, { status: 404 });

  if (action === "dismiss") {
    await db.run("UPDATE reports SET status = 'dismissed' WHERE id = ? AND status = 'open'", reportId);
    await logAudit(user.id, "circle.report_dismiss", report.target_type, report.target_id, id);
    return NextResponse.json({ ok: true, status: "dismissed" });
  }

  if (report.target_type === "community") {
    if (action !== "archive_circle" || access.role !== "owner") {
      return NextResponse.json({ error: "Only the Circle owner can archive a Circle after a report." }, { status: 403 });
    }
    await db.run("UPDATE communities SET archived_at = ? WHERE id = ? AND archived_at = 0", Date.now(), id);
    await db.run("UPDATE reports SET status = 'resolved' WHERE id = ?", reportId);
    await logAudit(user.id, "circle.report_archive", "community", id, reportId);
    return NextResponse.json({ ok: true, archived: true });
  }

  if (action !== "remove") return NextResponse.json({ error: "Choose a valid moderation action." }, { status: 400 });
  const hiddenAt = Date.now();
  const hidden = report.target_type === "post"
    ? await db.run(
        `UPDATE posts SET circle_hidden_at = ?, circle_hidden_by = ?, circle_hidden_reason = ?
         WHERE id = ? AND community_id = ? AND circle_hidden_at = 0`,
        hiddenAt,
        user.id,
        report.reason,
        report.target_id,
        id
      )
    : report.target_type === "comment"
      ? await db.run(
          `UPDATE comments SET circle_hidden_at = ?, circle_hidden_by = ?, circle_hidden_reason = ?
           WHERE id = ? AND circle_hidden_at = 0
             AND post_id IN (SELECT id FROM posts WHERE community_id = ?)`,
          hiddenAt,
          user.id,
          report.reason,
          report.target_id,
          id
        )
      : null;
  if (!hidden?.changes) return NextResponse.json({ error: "Reported Circle content not found or already hidden" }, { status: 404 });
  await db.run(
    "UPDATE reports SET status = 'resolved' WHERE target_type = ? AND target_id = ? AND status = 'open'",
    report.target_type,
    report.target_id
  );
  await logAudit(user.id, "circle.content_hide", report.target_type, report.target_id, id);
  return NextResponse.json({ ok: true, hidden: true, target_type: report.target_type, target_id: report.target_id });
}
