import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { isTelegramConfigured, sendTelegramArchive } from "@/lib/telegram";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const db = await getDb();
  const stats = {
    users: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users"))?.c || 0),
    posts: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM posts"))?.c || 0),
    communities: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM communities"))?.c || 0),
    open_reports: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM reports WHERE status = 'open'"))?.c || 0),
    media_assets: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM media_assets"))?.c || 0),
    telegram_configured: isTelegramConfigured(),
  };

  const reports = await db.all(
    `SELECT r.*, u.username as reporter_username
     FROM reports r JOIN users u ON u.id = r.reporter_id
     ORDER BY r.created_at DESC LIMIT 30`
  );

  const users = await db.all(
    `SELECT id, username, email, display_name, role, is_verified, is_suspended, created_at
     FROM users ORDER BY created_at DESC LIMIT 50`
  );

  const auditLogs = await db.all("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30");
  const backups = await db.all("SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 15");

  return NextResponse.json({ stats, reports, users, auditLogs, backups });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const body = await req.json();
  const action = String(body.action || "");
  const db = await getDb();

  if (action === "toggle_suspend") {
    const targetId = String(body.user_id || "");
    if (targetId === user.id) return NextResponse.json({ error: "Cannot suspend yourself" }, { status: 400 });
    const row = await db.get<{ is_suspended: number }>("SELECT is_suspended FROM users WHERE id = ?", targetId);
    if (!row) return NextResponse.json({ error: "User not found" }, { status: 404 });
    const next = row.is_suspended ? 0 : 1;
    await db.run("UPDATE users SET is_suspended = ? WHERE id = ?", next, targetId);
    await logAudit(user.id, next ? "admin.suspend_user" : "admin.unsuspend_user", "user", targetId);
    return NextResponse.json({ is_suspended: Boolean(next) });
  }

  if (action === "resolve_report") {
    const reportId = String(body.report_id || "");
    const status = body.status === "dismissed" ? "dismissed" : "resolved";
    await db.run("UPDATE reports SET status = ? WHERE id = ?", status, reportId);
    await logAudit(user.id, `admin.report_${status}`, "report", reportId);
    return NextResponse.json({ ok: true });
  }

  if (action === "trigger_backup") {
    const usersCount = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users"))?.c || 0);
    const postsCount = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM posts"))?.c || 0);
    const summary = `[Kora Backup Snapshot] ${new Date().toISOString()} | Users: ${usersCount} | Posts: ${postsCount}`;
    const result = await sendTelegramArchive("backup", summary);
    await logAudit(user.id, "admin.trigger_backup", "system", "telegram", result.status);
    return NextResponse.json({ result });
  }

  return NextResponse.json({ error: "Unknown admin action" }, { status: 400 });
}
