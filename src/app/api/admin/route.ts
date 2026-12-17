import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { logAudit } from "@/lib/auth";
import { can, requireStaff, type Permission } from "@/lib/staff";
import { isTelegramConfigured, sendTelegramArchive } from "@/lib/telegram";
import { UPLOAD_CATEGORY_KEYS } from "@/lib/upload-categories";
import { settleWithdrawals } from "@/lib/withdrawals";

export async function GET() {
  const { user, permissions, res: guardRes } = await requireStaff();
  if (guardRes || !user) return guardRes;
  const allowed = (p: Permission) => can(permissions, p);

  const db = await getDb();
  const stats = {
    users: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users"))?.c || 0),
    posts: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM posts"))?.c || 0),
    communities: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM communities"))?.c || 0),
    telegram_configured: isTelegramConfigured(),
    // Money we are holding but have not confirmed as paid out. Non-zero here is a
    // to-do list, not a rounding error: each row is a creator waiting.
  };
  // Queue depths belong to the team that works them: a Support hire has no reason to
  // see how many payouts are stuck, and Finance has no reason to see the report
  // backlog. Omitted rather than zeroed, so a missing number is never read as "clear".
  if (allowed("reports.view")) {
    Object.assign(stats, {
      open_reports: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM reports WHERE status = 'open'"))?.c || 0),
    });
  }
  if (allowed("media.manage")) {
    Object.assign(stats, {
      media_assets: Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM media_assets"))?.c || 0),
    });
  }
  if (allowed("money.view")) {
    Object.assign(stats, {
      pending_withdrawals: Number(
        (await db.get<{ c: number }>(
          "SELECT COUNT(*) as c FROM transactions WHERE type = 'withdrawal' AND status = 'pending_payout'"
        ))?.c || 0
      ),
    });
  }

  const withdrawals = allowed("money.view")
    ? await db.all(
        `SELECT t.id, t.tx_ref, t.amount_cents, t.status, t.created_at, t.metadata_json,
                u.username
         FROM transactions t LEFT JOIN users u ON u.id = t.user_id
         WHERE t.type = 'withdrawal' AND t.status IN ('pending_payout', 'refunded')
         ORDER BY t.created_at DESC LIMIT 20`
      )
    : [];

  // Moderation assist: the queue orders by PRIORITY, not by arrival time.
  // A target several people reported is a pattern; a report that is hours old
  // is a fire. priority = 2×(open reports on the same target) + recency bonus
  // (3 < 24h, 2 < 72h, 1 < 7d) — small, explainable, and visible in the UI as
  // a P1/P2/P3 badge so a moderator can say why a row is on top.
  const reports = allowed("reports.view")
    ? await db.all(
        `SELECT q.*, (q.target_open_count * 2 + q.recency_bonus) as priority
         FROM (
           SELECT r.*, u.username as reporter_username,
                  (SELECT COUNT(*) FROM reports r2
                    WHERE r2.target_id = r.target_id AND r2.status = 'open') as target_open_count,
                  CASE WHEN ? - r.created_at < 86400000 THEN 3
                       WHEN ? - r.created_at < 259200000 THEN 2
                       WHEN ? - r.created_at < 604800000 THEN 1
                       ELSE 0 END as recency_bonus
           FROM reports r JOIN users u ON u.id = r.reporter_id
         ) q
         ORDER BY priority DESC, q.created_at DESC LIMIT 30`,
        Date.now(),
        Date.now(),
        Date.now()
      )
    : [];

  // The directory carries email addresses, so it is gated as a whole.
  const users = allowed("users.view")
    ? await db.all(
    `SELECT id, username, email, display_name, role, is_verified, is_suspended,
            COALESCE(media_uploads_enabled, 1) as media_uploads_enabled,
            ${UPLOAD_CATEGORY_KEYS.map((k) => `COALESCE(${k}, 1) as ${k}`).join(", ")},
            created_at
     FROM users ORDER BY created_at DESC LIMIT 50`
    )
    : [];

  // Media upload settings (global master switch + granular category switches)
  const settingRows = allowed("media.manage")
    ? await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM app_settings WHERE key LIKE 'upload_%_enabled' OR key = 'media_uploads_enabled'`
    )
    : [];
  const flagMap = new Map(settingRows.map((r) => [r.key, String(r.value) !== "0"]));
  const settings: Record<string, boolean> = {
    media_uploads_enabled: flagMap.get("media_uploads_enabled") ?? true,
  };
  for (const key of UPLOAD_CATEGORY_KEYS) {
    settings[key] = flagMap.get(key) ?? true;
  }

  // Storage monitor (media held by Elsku; page views billed from the same R2 free tier)
  const storage = allowed("media.manage")
    ? await db.get<{ assets: number; bytes: number }>(
        "SELECT COUNT(*) as assets, COALESCE(SUM(size_bytes), 0) as bytes FROM media_assets"
      )
    : undefined;
  const byKind = allowed("media.manage")
    ? await db.all<{ kind: string; assets: number; bytes: number }>(
    `SELECT
       CASE
         WHEN mime_type LIKE 'image/%' THEN 'image'
         WHEN mime_type LIKE 'video/%' THEN 'video'
         WHEN mime_type LIKE 'audio/%' THEN 'audio'
         ELSE 'other'
       END as kind,
       COUNT(*) as assets,
       COALESCE(SUM(size_bytes), 0) as bytes
     FROM media_assets
     GROUP BY kind`
    )
    : [];
  const largest = allowed("media.manage")
    ? await db.all<{ id: string; filename: string; mime_type: string; size_bytes: number; created_at: number; username: string }>(
    `SELECT m.id, m.filename, m.mime_type, m.size_bytes, m.created_at,
            COALESCE(u.username, 'unknown') as username
     FROM media_assets m
     LEFT JOIN users u ON u.id = m.uploader_id
     ORDER BY m.size_bytes DESC
     LIMIT 6`
    )
    : [];
  const R2_FREE_LIMIT_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB/month R2 free tier
  const media = {
    assets: Number(storage?.assets || 0),
    bytes: Number(storage?.bytes || 0),
    limit_bytes: R2_FREE_LIMIT_BYTES,
    by_kind: byKind.map((k) => ({ kind: k.kind, assets: Number(k.assets || 0), bytes: Number(k.bytes || 0) })),
    largest,
  };

  // The audit trail is for people who can act on accounts; snapshots are for whoever
  // owns the platform's recovery.
  const auditLogs = allowed("users.manage")
    ? await db.all("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30")
    : [];
  const backups = allowed("system.backup")
    ? await db.all("SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 15")
    : [];

  return NextResponse.json({
    stats,
    reports,
    users,
    auditLogs,
    backups,
    settings: allowed("media.manage") ? settings : {},
    media: allowed("media.manage") ? media : null,
    withdrawals,
    // Echoed so the console renders exactly what this person may do.
    permissions: [...permissions],
  });
}

/** Which capability each console action needs. Enforced once, before dispatch. */
const ACTION_PERMISSIONS: Record<string, Permission> = {
  toggle_media_uploads: "media.manage",
  toggle_upload_category: "media.manage",
  toggle_user_upload_category: "users.manage",
  toggle_user_media_uploads: "users.manage",
  toggle_suspend: "users.manage",
  resolve_report: "reports.act",
  remove_content: "reports.act",
  trigger_backup: "system.backup",
};

export async function POST(req: Request) {
  const { user, permissions, res: guardRes } = await requireStaff();
  if (guardRes || !user) return guardRes;

  const body = await req.json();
  const action = String(body.action || "");
  const needed = ACTION_PERMISSIONS[action];
  if (needed && !can(permissions, needed)) {
    return NextResponse.json({ error: `Missing permission: ${needed}`, required_permission: needed }, { status: 403 });
  }
  const db = await getDb();

  if (action === "toggle_media_uploads") {
    const enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1";
    await db.run(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES ('media_uploads_enabled', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      enabled ? "1" : "0",
      user.id,
      Date.now()
    );
    await logAudit(user.id, enabled ? "admin.media_uploads_enabled" : "admin.media_uploads_disabled", "system", "media_uploads_enabled");
    return NextResponse.json({ media_uploads_enabled: enabled });
  }

  if (action === "toggle_upload_category") {
    const key = String(body.key || "");
    if (!UPLOAD_CATEGORY_KEYS.includes(key)) {
      return NextResponse.json({ error: `Unknown media category: ${key}` }, { status: 400 });
    }
    const enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1";
    await db.run(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      key,
      enabled ? "1" : "0",
      user.id,
      Date.now()
    );
    const short = key.replace(/^upload_/, "").replace(/_enabled$/, "");
    await logAudit(user.id, enabled ? `admin.${short}_enabled` : `admin.${short}_disabled`, "system", key);
    return NextResponse.json({ key, enabled });
  }

  if (action === "toggle_user_upload_category") {
    const targetId = String(body.user_id || "");
    if (!targetId) return NextResponse.json({ error: "Missing user_id" }, { status: 400 });
    const key = String(body.key || "");
    if (!UPLOAD_CATEGORY_KEYS.includes(key)) {
      return NextResponse.json({ error: `Unknown media category: ${key}` }, { status: 400 });
    }
    const enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1";
    const row = await db.get<{ id: string }>("SELECT id FROM users WHERE id = ?", targetId);
    if (!row) return NextResponse.json({ error: "User not found" }, { status: 404 });
    // key is whitelisted to known column names — never raw user input
    await db.run(`UPDATE users SET ${key} = ? WHERE id = ?`, enabled ? 1 : 0, targetId);
    const short = key.replace(/^upload_/, "").replace(/_enabled$/, "");
    await logAudit(user.id, enabled ? `admin.user_${short}_enabled` : `admin.user_${short}_disabled`, "user", targetId);
    return NextResponse.json({ key, enabled });
  }

  if (action === "toggle_user_media_uploads") {
    const targetId = String(body.user_id || "");
    if (!targetId) return NextResponse.json({ error: "Missing user_id" }, { status: 400 });
    const enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1";
    const row = await db.get<{ id: string }>("SELECT id FROM users WHERE id = ?", targetId);
    if (!row) return NextResponse.json({ error: "User not found" }, { status: 404 });
    await db.run("UPDATE users SET media_uploads_enabled = ? WHERE id = ?", enabled ? 1 : 0, targetId);
    await logAudit(user.id, enabled ? "admin.user_media_enabled" : "admin.user_media_disabled", "user", targetId);
    return NextResponse.json({ media_uploads_enabled: enabled });
  }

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

  // ── Removal: the act reports.act actually promises ────────────────────────
  // "Action reports & remove content" used to have a gap in it. The console
  // could resolve a report, and that was all: closing the report left the
  // reported post, comment or message standing, so the only place a moderator
  // could take content down was the member-facing post menu — a staff power
  // wearing a member's clothes. Removal belongs here, on the report, behind the
  // capability and in the audit log.
  //
  // The rows go, and foreign keys (PRAGMA foreign_keys = ON) take the children
  // with them: a post's comments, likes and reports, a conversation's members
  // and messages. There is no soft-delete column in this schema, so this is a
  // real takedown rather than a hide — which is what the console's dialogue
  // says before it happens.
  if (action === "remove_content") {
    const targetType = String(body.target_type || "");
    const targetId = String(body.target_id || "");
    if (!targetId) {
      return NextResponse.json({ error: "target_id is required" }, { status: 400 });
    }
    // The kinds the console's own content viewer knows how to open. Anything
    // else is a report shape this lever has no opinion about.
    const table =
      targetType === "comment"
        ? "comments"
        : targetType === "message"
          ? "messages"
          : targetType === "conversation"
            ? "conversations"
            : targetType === "media"
              ? "media_assets"
              : targetType === "post"
                ? "posts"
                : "";
    if (!table) {
      return NextResponse.json({ error: `Unsupported target_type: ${targetType}` }, { status: 400 });
    }
    const existing = await db.get<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, targetId);
    if (!existing) {
      // Say so plainly: "removed" for something already gone would let a
      // moderator believe they had acted when they had not.
      return NextResponse.json({ error: `${targetType} not found` }, { status: 404 });
    }
    const res = await db.run(`DELETE FROM ${table} WHERE id = ?`, targetId);
    await logAudit(user.id, "admin.remove_content", targetType, targetId, `table=${table}`);
    return NextResponse.json({ ok: true, removed: Number(res?.changes ?? 0), target_type: targetType });
  }

  if (action === "trigger_backup") {
    const usersCount = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users"))?.c || 0);
    const postsCount = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM posts"))?.c || 0);
    const summary = `[Elsku Backup Snapshot] ${new Date().toISOString()} | Users: ${usersCount} | Posts: ${postsCount}`;
    const result = await sendTelegramArchive("backup", summary);
    await logAudit(user.id, "admin.trigger_backup", "system", "telegram", result.status);
    return NextResponse.json({ result });
  }

  return NextResponse.json({ error: "Unknown admin action" }, { status: 400 });
}
