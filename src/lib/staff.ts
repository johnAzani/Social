import { NextResponse } from "next/server";
import { getDb } from "./db";
import { getCurrentUser, type AuthUser } from "./auth";

/**
 * Staff access control (RBAC) for the admin console.
 *
 * The model, and why it is shaped this way:
 *
 *  - **Default-deny.** A capability exists only if it was granted. Nothing falls
 *    back to "they're staff, let them in": every admin endpoint asks for one
 *    named permission and 403s without it, and the console renders only the
 *    sections the signed-in person actually holds. Hiding a button is cosmetic;
 *    the route is the wall.
 *  - **Presets, then per-person overrides.** A staff member is assigned one preset
 *    (Trust & Safety, Finance, Support, …) and can then be granted or denied
 *    individual capabilities on top of it. That covers the real shapes of small
 *    teams ("finance, but she also clears reports") without a role editor.
 *  - **`users.role = 'admin'` stays the owner.** It always resolves to every
 *    permission and cannot be reduced by a `staff_access` row, so there is always
 *    at least one person who can fix a mistake — including the mistake of
 *    revoking everyone. Existing admins keep working with no migration.
 *  - **Suspended means powerless.** A suspended account resolves to zero
 *    permissions whatever the row says, so suspending a staff member is a
 *    complete kill switch and does not depend on anyone remembering to revoke.
 *
 * Permissions are named `area.action`. `.view` capabilities are read-only;
 * anything else mutates state and is audited by the route that performs it.
 */

export const STAFF_PERMISSIONS = [
  { id: "overview.view", group: "Analytics", label: "Platform overview", hint: "KPIs, trends, retention, health and queue ageing" },
  { id: "growth.view", group: "Analytics", label: "Signup funnel", hint: "New-user activation funnel and cohort conversion" },
  { id: "chats.view", group: "Support", label: "Read any chat", hint: "Invisible, read-only DM and group inspection — the most private capability here" },
  { id: "users.view", group: "People", label: "People directory", hint: "The user list, profiles and per-user upload switches (read)" },
  { id: "users.manage", group: "People", label: "Suspend & upload switches", hint: "Suspend accounts, flip media upload permissions, read the audit trail" },
  { id: "staff.manage", group: "People", label: "Grant & revoke staff access", hint: "The keys to the kingdom: assign roles and per-person overrides" },
  { id: "reports.view", group: "Trust & safety", label: "Moderation & error queues", hint: "Open reports and platform errors (read)" },
  { id: "reports.act", group: "Trust & safety", label: "Action reports & remove content", hint: "Resolve reports, delete posts/comments/media, close errors" },
  { id: "money.view", group: "Finance", label: "Payouts & invoices", hint: "Stuck withdrawals, held payments, refunds and ad invoices (read)" },
  { id: "money.settle", group: "Finance", label: "Settle money", hint: "Settle withdrawals and payments, resolve reversals and store disputes" },
  { id: "kyb.review", group: "Finance", label: "Advertiser KYB queue", hint: "Approve or reject business verification" },
  { id: "ads.view", group: "Advertising", label: "Campaign list & reports", hint: "Campaign list plus the per-campaign drill-down (read)" },
  { id: "ads.manage", group: "Advertising", label: "Manage campaigns", hint: "Create, approve, reject, pause and end campaigns" },
  { id: "media.manage", group: "Platform", label: "Storage & upload masters", hint: "Global upload switches, storage monitor, largest assets" },
  { id: "system.backup", group: "Platform", label: "Archive snapshots", hint: "Trigger and inspect database archive snapshots" },
] as const;

export type Permission = (typeof STAFF_PERMISSIONS)[number]["id"];

export const PERMISSION_IDS: Permission[] = STAFF_PERMISSIONS.map((p) => p.id);

export const STAFF_PRESETS = [
  {
    id: "owner",
    label: "Owner",
    summary: "Everything, including granting access to others. Accounts with the admin role always resolve to this.",
    permissions: PERMISSION_IDS,
  },
  {
    id: "moderator",
    label: "Trust & Safety",
    summary: "Works the report and error queues, removes content, suspends accounts. No money, no chats, no ads.",
    permissions: ["overview.view", "reports.view", "reports.act", "users.view", "users.manage"],
  },
  {
    id: "support",
    label: "Support",
    summary: "Helps users: reads chats invisibly, looks people up, sees what is queued. Changes nothing.",
    permissions: ["overview.view", "chats.view", "users.view", "reports.view"],
  },
  {
    id: "finance",
    label: "Finance",
    summary: "Payouts, held payments, refunds, invoices and advertiser KYB. Cannot read chats or moderate.",
    permissions: ["overview.view", "money.view", "money.settle", "kyb.review", "ads.view"],
  },
  {
    id: "ads_ops",
    label: "Ads operations",
    summary: "Runs the ad console: campaign reports, approvals, pacing and the signup funnel.",
    permissions: ["overview.view", "growth.view", "ads.view", "ads.manage"],
  },
  {
    id: "analyst",
    label: "Analyst (read-only)",
    summary: "Reads every dashboard and queue. Cannot approve, settle, remove or grant anything.",
    permissions: ["overview.view", "growth.view", "ads.view", "money.view", "reports.view", "users.view"],
  },
  {
    id: "engineer",
    label: "Platform engineer",
    summary: "Health, errors, storage and archive snapshots. No access to chats, money or people.",
    permissions: ["overview.view", "reports.view", "media.manage", "system.backup"],
  },
] as const;

export type PresetId = (typeof STAFF_PRESETS)[number]["id"];

export const PRESET_IDS: PresetId[] = STAFF_PRESETS.map((p) => p.id);

export function presetById(id: string) {
  return STAFF_PRESETS.find((p) => p.id === id) || null;
}

export function isPermission(id: unknown): id is Permission {
  return PERMISSION_IDS.includes(String(id) as Permission);
}

/** Comma-separated, de-duplicated, validated against the catalog. */
export function parsePermissionList(raw: unknown): Permission[] {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => isPermission(s))
    .filter((s, i, arr) => arr.indexOf(s) === i) as Permission[];
}

export type StaffRow = {
  user_id: string;
  preset: string;
  perms_add: string;
  perms_remove: string;
  /** Free-text reason for the grant, shown to other owners. */
  note: string;
  granted_by: string;
  granted_at: number;
  updated_at: number;
};

const ALL = new Set<Permission>(PERMISSION_IDS);

/**
 * Resolve what a person can actually do.
 *
 * Owner (`role = 'admin'`) is unconditional. Everyone else is
 * preset + additions − removals, and a suspended account resolves to nothing.
 */
export async function effectivePermissions(user: Pick<AuthUser, "id" | "role" | "is_suspended">): Promise<Set<Permission>> {
  // Suspension outranks ownership. getCurrentUser() already refuses a suspended
  // session outright, so this is the second lock on the same door — it keeps the
  // resolver honest for callers that hand it a row read elsewhere (the staff
  // directory), where a suspended owner must not be reported as all-powerful.
  if (Number(user.is_suspended || 0) === 1) return new Set();
  if (user.role === "admin") return new Set(ALL);
  const db = await getDb();
  const row = await db.get<StaffRow>("SELECT * FROM staff_access WHERE user_id = ?", user.id);
  if (!row) return new Set();
  return permissionsFromRow(row);
}

/** Pure resolution, for callers that already have the row (staff listing). */
export function permissionsFromRow(row: Pick<StaffRow, "preset" | "perms_add" | "perms_remove">): Set<Permission> {
  const preset = presetById(row.preset);
  // An unknown or retired preset grants nothing rather than everything.
  const base = new Set<Permission>(preset ? [...preset.permissions] : []);
  for (const p of parsePermissionList(row.perms_add)) base.add(p);
  for (const p of parsePermissionList(row.perms_remove)) base.delete(p);
  return base;
}

export function can(permissions: Set<Permission> | Permission[], permission: Permission): boolean {
  return permissions instanceof Set ? permissions.has(permission) : permissions.includes(permission);
}

/** True if this person should see the admin console at all. */
export function hasConsoleAccess(permissions: Set<Permission> | Permission[]): boolean {
  return permissions instanceof Set ? permissions.size > 0 : permissions.length > 0;
}

export type GuardResult =
  | { user: AuthUser; permissions: Set<Permission>; res: null }
  | { user: null; permissions: Set<Permission>; res: NextResponse };

/**
 * The one gate every admin endpoint uses. Same `{ user, res }` shape the old
 * `adminGuard()` returned, so converting a route is a one-line change.
 *
 * 401 when nobody is signed in, 403 when they are but lack the capability — the
 * distinction matters because a staff member's session expiring looks like a
 * permissions bug otherwise.
 */
export async function requirePermission(permission: Permission): Promise<GuardResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { user: null, permissions: new Set(), res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const permissions = await effectivePermissions(user);
  if (!can(permissions, permission)) {
    return {
      user: null,
      permissions,
      res: NextResponse.json(
        { error: `Missing permission: ${permission}`, required_permission: permission },
        { status: 403 }
      ),
    };
  }
  return { user, permissions, res: null };
}

/** Gate for endpoints that only need *some* staff access (the console bootstrap). */
export async function requireStaff(): Promise<GuardResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { user: null, permissions: new Set(), res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const permissions = await effectivePermissions(user);
  if (!hasConsoleAccess(permissions)) {
    return { user: null, permissions, res: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
  }
  return { user, permissions, res: null };
}

/**
 * Can `actor` grant `permission` to somebody else?
 *
 * Owners can grant anything. Everyone else is capped at their own set: a Finance
 * lead can hand out finance access but cannot invent an owner, and nobody can
 * bootstrap themselves upward from a permission they do not hold.
 */
export function mayGrant(actorPermissions: Set<Permission>, actorIsOwner: boolean, permission: Permission): boolean {
  return actorIsOwner || actorPermissions.has(permission);
}

export const STAFF_PERMISSION_CATALOG = STAFF_PERMISSIONS;
export const STAFF_PRESET_CATALOG = STAFF_PRESETS;
