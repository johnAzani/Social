import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { refundCampaignUnspent, type CampaignFundingRow } from "@/lib/ads";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "end");
  if (action !== "end") return NextResponse.json({ error: "Only action 'end' is supported" }, { status: 400 });

  const db = await getDb();
  const camp = await db.get<CampaignFundingRow & { status: string; payment_mode: string }>(
    "SELECT id, budget_cents, spent_cents, refunded_cents, created_by_user_id, status, COALESCE(payment_mode, 'standard') as payment_mode FROM ad_campaigns WHERE id = ?",
    id
  );
  if (!camp) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 });
  if (camp.payment_mode !== "standard") return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
  if (!camp.created_by_user_id) return NextResponse.json({ error: "House campaigns can only be ended by an admin" }, { status: 403 });
  if (camp.created_by_user_id !== me.id) return NextResponse.json({ error: "You can only end your own campaigns" }, { status: 403 });

  if (camp.status === "ended") {
    return NextResponse.json({ ok: true, already: "ended", refunded_cents: 0 });
  }
  const refund = await refundCampaignUnspent(camp);
  await db.run("UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ?", Date.now(), id);
  await logAudit(me.id, "ads.end", "ad_campaign", id, `owner ended; refunded $${(refund / 100).toFixed(2)}`);
  return NextResponse.json({ ok: true, status: "ended", refunded_cents: refund });
}
