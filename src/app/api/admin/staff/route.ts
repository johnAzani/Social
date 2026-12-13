import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createNotification, logAudit } from "@/lib/auth";
import {
  PERMISSION_IDS,
  PRESET_IDS,
  STAFF_PERMISSIONS,
  STAFF_PRESETS,
  parsePermissionList,
  permissionsFromRow,
  presetById,
  requirePermission,
  type Permission,
  type StaffRow,
} from "@/lib/staff";

export const dynamic = "force-dynamic";

type StaffJoin = StaffRow & {
  username: string;
  display_name: string;
  email: string;
  avatar_url: string;
  role: string;
  is_suspended: number;
  granted_by_username: string;
};

const STAFF_COLS = `SELECT s.*, u.username, u.display_name, u.email, COALESCE(u.avatar_url, '') as avatar_url,
        u.role, COALESCE(u.is_suspended, 0) as is_suspended,
        COALESCE(g.username, '') as granted_by_username`;
const STAFF_FROM = `FROM staff_access s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN users g ON g.id = s.granted_by`;
const STAFF_SELECT = `${STAFF_COLS} ${STAFF_FROM} ORDER BY s.updated_at DESC, s.granted_at DESC`;
const STAFF_SELECT_ONE = `${STAFF_COLS} ${STAFF_FROM} WHERE s.user_id = ?`;

function describe(row: StaffJoin) {
  const preset = presetById(row.preset);
  const perms = permissionsFromRow(row);
  return {
    user_id: row.user_id,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    avatar_url: row.avatar_url,
    account_role: row.role,
    is_suspended: Number(row.is_suspended || 0) === 1,
    preset: row.preset,
    preset_label: preset ? preset.label : row.preset || "custom",
    preset_summary: preset ? preset.summary : "",
    perms_add: parsePermissionList(row.perms_add),
    perms_remove: parsePermissionList(row.perms_remove),
    permissions: [...perms].filter((p) => PERMISSION_IDS.includes(p)),
    note: String(row.note || ""),
    granted_by: row.granted_by_username,
    granted_at: Number(row.granted_at || 0),
    updated_at: Number(row.updated_at || 0),
    // A suspended account resolves to nothing, whatever the row says.
    effective: Number(row.is_suspended || 0) === 1 ? [] : [...perms],
  };
}

/** Who can manage staff right now: owners (unconditional) plus granted managers. */
async function managerCount(db: Awaited<ReturnType<typeof getDb>>, rows: StaffJoin[]): Promise<number> {
  // Only owners who can actually sign in: a suspended account is refused by
  // getCurrentUser(), so counting one here would report a manager that does not exist.
  const owners = Number(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND COALESCE(is_suspended, 0) = 0"))?.c || 0
  );
  const grantedManagers = rows.filter(
    (r) => Number(r.is_suspended || 0) !== 1 && permissionsFromRow(r).has("staff.manage") && r.role !== "admin"
  ).length;
  return owners + grantedManagers;
}

/**
 * Staff directory for the People tab: who has access, what each of them can do,
 * who can be granted access next, and the full catalog the UI renders from.
 */
export async function GET(req: Request) {
  const { user, permissions, res } = await requirePermission("staff.manage");
  if (res) return res;

  const db = await getDb();
  const q = String(new URL(req.url).searchParams.get("q") || "").trim().slice(0, 80);

  const staffRows = await db.all<StaffJoin>(STAFF_SELECT);
  const staff = staffRows.map(describe);

  const owners = await db.all<{ id: string; username: string; display_name: string; is_suspended: number }>(
    `SELECT id, username, display_name, COALESCE(is_suspended, 0) as is_suspended
     FROM users WHERE role = 'admin' ORDER BY created_at ASC`
  );

  // People who could be granted access: not already staff, not an owner (owners are
  // unconditional and cannot be reduced). Searched when asked, most recent otherwise.
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const candidates = await db.all<{ id: string; username: string; display_name: string; email: string; avatar_url: string; is_suspended: number; created_at: number }>(
    q
      ? `SELECT id, username, display_name, email, COALESCE(avatar_url, '') as avatar_url,
                COALESCE(is_suspended, 0) as is_suspended, created_at
         FROM users
         WHERE role != 'admin'
           AND id NOT IN (SELECT user_id FROM staff_access)
           AND (username LIKE ? OR display_name LIKE ? OR email LIKE ?)
         ORDER BY username ASC LIMIT 25`
      : `SELECT id, username, display_name, email, COALESCE(avatar_url, '') as avatar_url,
                COALESCE(is_suspended, 0) as is_suspended, created_at
         FROM users
         WHERE role != 'admin'
           AND id NOT IN (SELECT user_id FROM staff_access)
         ORDER BY created_at DESC LIMIT 25`,
    ...(q ? [like, like, like] : [])
  );

  return NextResponse.json(
    {
      catalog: {
        permissions: STAFF_PERMISSIONS.map((p) => ({ id: p.id, group: p.group, label: p.label, hint: p.hint })),
        presets: STAFF_PRESETS.map((p) => ({ id: p.id, label: p.label, summary: p.summary, permissions: [...p.permissions] })),
      },
      you: {
        user_id: user.id,
        username: user.username,
        is_owner: user.role === "admin",
        permissions: [...permissions],
      },
      staff,
      owners: owners.map((o) => ({
        user_id: o.id,
        username: o.username,
        display_name: o.display_name,
        is_suspended: Number(o.is_suspended || 0) === 1,
        permissions: PERMISSION_IDS,
      })),
      candidates: candidates.map((c) => ({
        user_id: c.id,
        username: c.username,
        display_name: c.display_name,
        email: c.email,
        avatar_url: c.avatar_url,
        is_suspended: Number(c.is_suspended || 0) === 1,
        created_at: Number(c.created_at || 0),
      })),
      managers: await managerCount(db, staffRows),
      query: q,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * Grant, adjust or revoke staff access.
 *
 * Four guards, each of which exists because the alternative is unrecoverable:
 *  1. you cannot edit your own access (no self-escalation, no accidental lockout);
 *  2. you cannot grant a capability you do not hold yourself — owners excepted,
 *     since an owner is the one role that must be able to hand out everything;
 *  3. you cannot reduce an owner; `role = 'admin'` is unconditional by design;
 *  4. you cannot leave the platform with nobody able to manage staff.
 */
export async function POST(req: Request) {
  const { user, permissions, res } = await requirePermission("staff.manage");
  if (res) return res;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim();
  const targetId = String(body.user_id || "").trim().slice(0, 64);
  const db = await getDb();
  const isOwner = user.role === "admin";

  if (!["grant", "update", "revoke"].includes(action)) {
    return NextResponse.json({ error: "action must be grant, update or revoke" }, { status: 400 });
  }
  if (!targetId) return NextResponse.json({ error: "user_id is required" }, { status: 400 });

  const target = await db.get<{ id: string; username: string; display_name: string; role: string; is_suspended: number }>(
    "SELECT id, username, display_name, role, COALESCE(is_suspended, 0) as is_suspended FROM users WHERE id = ?",
    targetId
  );
  if (!target) return NextResponse.json({ error: "Unknown user" }, { status: 404 });

  // 1 — your own access is not yours to edit
  if (target.id === user.id) {
    return NextResponse.json(
      { error: "You cannot change your own staff access. Ask another owner or staff manager." },
      { status: 400 }
    );
  }

  // 3 — owners are unconditional
  if (target.role === "admin") {
    return NextResponse.json(
      { error: `${target.username} is an owner and already has full access. Owners cannot be reduced here.` },
      { status: 400 }
    );
  }

  const existingRows = await db.all<StaffJoin>(STAFF_SELECT);
  const existing = existingRows.find((r) => r.user_id === target.id) || null;

  if (action === "revoke") {
    if (!existing) return NextResponse.json({ error: "That person has no staff access to revoke" }, { status: 400 });

    // 4 — never strand the platform without a staff manager
    const after = existingRows.filter((r) => r.user_id !== target.id);
    if ((await managerCount(db, after)) < 1) {
      return NextResponse.json(
        { error: "Refused: that would leave nobody able to manage staff access." },
        { status: 400 }
      );
    }

    await db.run("DELETE FROM staff_access WHERE user_id = ?", target.id);
    await logAudit(user.id, "staff.revoke", "user", target.id, `revoked ${existing.preset} from ${target.username}`);
    await createNotification({
      userId: target.id,
      actorId: user.id,
      type: "staff_access",
      message: `Your Elsku staff access (${presetById(existing.preset)?.label || existing.preset}) was revoked by ${user.username}`,
    });
    return NextResponse.json({ ok: true, revoked: target.id });
  }

  // ---- grant / update -------------------------------------------------------
  const preset = String(body.preset || "").trim();
  if (!(PRESET_IDS as string[]).includes(preset)) {
    return NextResponse.json({ error: "preset must be one of " + PRESET_IDS.join(", ") }, { status: 400 });
  }

  const add = parsePermissionList(body.perms_add);
  const remove = parsePermissionList(body.perms_remove);
  const note = String(body.note || "").trim().slice(0, 200);
  const requested = permissionsFromRow({ preset, perms_add: add.join(","), perms_remove: remove.join(",") });

  // 2 — no capability you do not hold yourself
  if (!isOwner) {
    const beyond = [...requested].filter((p: Permission) => !permissions.has(p));
    if (beyond.length > 0) {
      return NextResponse.json(
        { error: `You cannot grant capabilities you do not hold: ${beyond.join(", ")}`, beyond },
        { status: 400 }
      );
    }
  }

  // 4 — never strand the platform without a staff manager
  if (!requested.has("staff.manage")) {
    const projected = existingRows
      .filter((r) => r.user_id !== target.id)
      .concat([
        {
          ...(existing || ({} as StaffJoin)),
          user_id: target.id,
          preset,
          perms_add: add.join(","),
          perms_remove: remove.join(","),
          role: "user",
          is_suspended: target.is_suspended,
        } as StaffJoin,
      ]);
    if ((await managerCount(db, projected)) < 1) {
      return NextResponse.json(
        { error: "Refused: that would leave nobody able to manage staff access." },
        { status: 400 }
      );
    }
  }

  const now = Date.now();
  await db.run(
    `INSERT INTO staff_access (user_id, preset, perms_add, perms_remove, note, granted_by, granted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       preset = excluded.preset,
       perms_add = excluded.perms_add,
       perms_remove = excluded.perms_remove,
       note = excluded.note,
       granted_by = excluded.granted_by,
       updated_at = excluded.updated_at`,
    target.id,
    preset,
    add.join(","),
    remove.join(","),
    note,
    user.id,
    existing ? Number(existing.granted_at || now) : now,
    now
  );

  const before = existing ? permissionsFromRow(existing) : new Set<Permission>();
  const gained = [...requested].filter((p) => !before.has(p));
  const lost = [...before].filter((p) => !requested.has(p));
  const detail = [
    `${preset} for ${target.username}`,
    gained.length ? `+${gained.join(",")}` : "",
    lost.length ? `-${lost.join(",")}` : "",
    note ? `note: ${note}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  await logAudit(user.id, existing ? "staff.update" : "staff.grant", "user", target.id, detail);

  const presetLabel = presetById(preset)?.label || preset;
  await createNotification({
    userId: target.id,
    actorId: user.id,
    type: "staff_access",
    message: existing
      ? `Your Elsku staff access was updated to ${presetLabel} by ${user.username}`
      : `${user.username} granted you ${presetLabel} access to the Elsku admin console`,
  });

  const row = await db.get<StaffJoin>(STAFF_SELECT_ONE, target.id);
  return NextResponse.json({
    ok: true,
    action: existing ? "update" : "grant",
    staff: row ? describe(row) : null,
    granted: gained,
    removed: lost,
    // Surfaced so the UI can say it out loud rather than let someone discover it later.
    suspended_no_access: Number(target.is_suspended || 0) === 1,
  });
}
