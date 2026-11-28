import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { isTelegramConfigured, sendTelegramArchive } from "@/lib/telegram";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const db = getDb();
  const stats = {
    users: (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c,
    posts: (db.prepare("SELECT COUNT(*) as c FROM posts").get() as { c: number }).c,
    communities: (db.prepare("SELECT COUNT(*) as c FROM communities").get() as { c: number }).c,
    open_reports: (db.prepare("SELECT COUNT(*) as c FROM reports WHERE status = 'open'").get() as { c: number }).c,
    media_assets: (db.prepare("SELECT COUNT(*) as c FROM media_assets").get() as { c: number }).c,
    telegram_configured: isTelegramConfigured(),
  };

  const reports = db
    .prepare(
      `SELECT r.*, u.username as reporter_username
       FROM reports r JOIN users u ON u.id = r.reporter_id
       ORDER BY r.created_at DESC LIMIT 30`
    )
    .all();

  const users = db
    .prepare(
      `SELECT id, username, email, display_name, role, is_verified, is_suspended, created_at
       FROM users ORDER BY created_at DESC LIMIT 50`
    )
    .all();

  const auditLogs = db
    .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30")
    .all();

  const backups = db
    .prepare("SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 15")
    .all();

  return NextResponse.json({ stats, reports, users, auditLogs, backups });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const body = await req.json();
  const action = String(body.action || "");
  const db = getDb();

  if (action === "toggle_suspend") {
    const targetId = String(body.user_id || "");
    if (targetId === user.id) return NextResponse.json({ error: "Cannot suspend yourself" }, { status: 400 });
    const row = db.prepare("SELECT is_suspended FROM users WHERE id = ?").get(targetId) as { is_suspended: number } | undefined;
    if (!row) return NextResponse.json({ error: "User not found" }, { status: 404 });
    const next = row.is_suspended ? 0 : 1;
    db.prepare("UPDATE users SET is_suspended = ? WHERE id = ?").run(next, targetId);
    logAudit(user.id, next ? "admin.suspend_user" : "admin.unsuspend_user", "user", targetId);
    return NextResponse.json({ is_suspended: Boolean(next) });
  }

  if (action === "resolve_report") {
    const reportId = String(body.report_id || "");
    const status = body.status === "dismissed" ? "dismissed" : "resolved";
    db.prepare("UPDATE reports SET status = ? WHERE id = ?").run(status, reportId);
    logAudit(user.id, `admin.report_${status}`, "report", reportId);
    return NextResponse.json({ ok: true });
  }

  if (action === "trigger_backup") {
    const usersCount = (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c;
    const postsCount = (db.prepare("SELECT COUNT(*) as c FROM posts").get() as { c: number }).c;
    const summary = `[Kora Backup Snapshot] ${new Date().toISOString()} | Users: ${usersCount} | Posts: ${postsCount}`;
    const result = await sendTelegramArchive("backup", summary);
    logAudit(user.id, "admin.trigger_backup", "system", "telegram", result.status);
    return NextResponse.json({ result });
  }

  return NextResponse.json({ error: "Unknown admin action" }, { status: 400 });
}
