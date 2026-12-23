import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { logAudit } from "@/lib/auth";
import { requirePermission } from "@/lib/staff";

export const dynamic = "force-dynamic";

/** Reviewing business verification is a single capability, for both handlers. */
function adminGuard() {
  return requirePermission("kyb.review");
}

/** Pending business-verification (KYB) submissions from advertisers. */
export async function GET() {
  const { res } = await adminGuard();
  if (res) return res;
  const db = await getDb();
  const rows = await db.all<{
    id: string;
    username: string;
    display_name: string;
    kyb_business: string;
    kyb_registration: string;
    kyb_submitted_at: number;
    lifetime_spend_cents: number;
  }>(
    `SELECT u.id, u.username, u.display_name, COALESCE(u.kyb_business, '') as kyb_business,
            COALESCE(u.kyb_registration, '') as kyb_registration, COALESCE(u.kyb_submitted_at, 0) as kyb_submitted_at,
            (SELECT COALESCE(SUM(c.budget_cents), 0) FROM ad_campaigns c
             WHERE c.created_by_user_id = u.id AND COALESCE(c.payment_mode, 'standard') = 'standard') as lifetime_spend_cents
     FROM users u
     WHERE u.kyb_status = 'pending' AND u.is_suspended = 0
     ORDER BY u.kyb_submitted_at ASC`
  );
  return NextResponse.json({ pending: rows });
}

/** Approve or reject a KYB submission. */
export async function PATCH(req: Request) {
  const { user, res } = await adminGuard();
  if (res) return res;
  const body = await req.json().catch(() => ({}));
  const userId = String(body.user_id || "").slice(0, 64);
  const action = String(body.action || "") === "approve" ? "verified" : String(body.action || "") === "reject" ? "rejected" : "";
  if (!userId || !action) return NextResponse.json({ error: "user_id and action (approve|reject) required" }, { status: 400 });

  const db = await getDb();
  const target = await db.get<{ id: string; username: string; kyb_status: string }>(
    "SELECT id, username, COALESCE(kyb_status, '') as kyb_status FROM users WHERE id = ?",
    userId
  );
  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });

  await db.run("UPDATE users SET kyb_status = ?, updated_at = ? WHERE id = ?", action, Date.now(), userId);
  await logAudit(user!.id, "ads.kyb", "user", userId, `${action} KYB for @${target.username}`);
  return NextResponse.json({ ok: true, kyb_status: action });
}
