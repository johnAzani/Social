import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { can, effectivePermissions } from "@/lib/staff";

export const dynamic = "force-dynamic";

/** Owner (or admin) fetch of a campaign funding invoice for printing/records. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const db = await getDb();
  const row = await db.get<{
    id: string;
    campaign_id: string;
    user_id: string;
    amount_cents: number;
    currency: string;
    fx_rate: number;
    business_name: string;
    tax_id: string;
    country: string;
    issued_at: number;
    advertiser_name: string;
    headline: string;
    format: string;
    status: string;
    owner_username: string;
  }>(
    `SELECT v.id, v.campaign_id, v.user_id, v.amount_cents, v.currency, v.fx_rate, v.business_name, v.tax_id, v.country, v.issued_at,
            c.advertiser_name, c.headline, c.format, c.status, COALESCE(u.username, '') as owner_username
     FROM ad_invoices v
     JOIN ad_campaigns c ON c.id = v.campaign_id
     LEFT JOIN users u ON u.id = v.user_id
     WHERE v.id = ?`,
    String(id).slice(0, 64)
  );
  if (!row) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  if (row.user_id !== me.id && !can(await effectivePermissions(me), "money.view")) {
    return NextResponse.json({ error: "Not your invoice" }, { status: 403 });
  }
  return NextResponse.json({ invoice: row });
}
