import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit, createNotification } from "@/lib/auth";
import { refundCampaignUnspent, type CampaignFundingRow } from "@/lib/ads";

export const dynamic = "force-dynamic";

const VALID_STATUSES = ["active", "paused", "ended", "draft", "rejected"];

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const status = String(body.status || "").trim();
  const reason = String(body.reason || "").trim().slice(0, 280);
  if (!VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: "status must be one of " + VALID_STATUSES.join(", ") }, { status: 400 });
  }

  const db = await getDb();
  const camp = await db.get<
    CampaignFundingRow & { status: string; advertiser_name: string }
  >(
    "SELECT id, budget_cents, spent_cents, refunded_cents, created_by_user_id, status, advertiser_name FROM ad_campaigns WHERE id = ?",
    id
  );
  if (!camp) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 });

  // Refund the unspent escrow whenever a campaign is rejected or ended
  let refunded = 0;
  if (status === "rejected" || status === "ended") {
    refunded = await refundCampaignUnspent(camp);
  }

  await db.run(
    "UPDATE ad_campaigns SET status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?",
    status,
    status === "rejected" ? reason : "",
    Date.now(),
    id
  );
  await logAudit(user.id, "ads.status", "ad_campaign", id, `status -> ${status}${refunded ? `, refunded $${(refunded / 100).toFixed(2)}` : ""}${reason ? `, reason: ${reason}` : ""}`);

  // Notify the owner on approval / rejection / end
  if (camp.created_by_user_id && (status === "active" || status === "rejected" || status === "ended")) {
    const message =
      status === "active"
        ? `Your ad “${camp.advertiser_name}” was approved and is now live on Kora`
        : status === "rejected"
        ? `Your ad “${camp.advertiser_name}” was rejected${reason ? `: ${reason}` : ""}${refunded > 0 ? `. $${(refunded / 100).toFixed(2)} unspent was refunded to your wallet` : ""}`
        : `Your ad “${camp.advertiser_name}” was ended${refunded > 0 ? ` — $${(refunded / 100).toFixed(2)} unspent was refunded to your wallet` : ""}`;
    await createNotification({
      userId: camp.created_by_user_id,
      actorId: user.id,
      type: `ad_${status}`,
      entityId: id,
      message,
    });
  }

  return NextResponse.json({ ok: true, refunded_cents: refunded });
}
