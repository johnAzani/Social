import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { can, effectivePermissions } from "@/lib/staff";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const creatorRow = await db.get<{ total: number; count: number }>(
    "SELECT COALESCE(SUM(creator_earning_cents), 0) as total, COUNT(*) as count FROM transactions WHERE recipient_id = ? AND status = 'completed'",
    user.id
  );

  let platformRevenue = 0;
  if (can(await effectivePermissions(user), "money.view")) {
    const platRow = await db.get<{ total: number }>(
      "SELECT COALESCE(SUM(platform_fee_cents), 0) as total FROM transactions WHERE status = 'completed'"
    );
    platformRevenue = Number(platRow?.total || 0);
  }

  return NextResponse.json({
    flutterwaveConfigured: Boolean(process.env.FLUTTERWAVE_SECRET_KEY),
    creatorEarningsCents: Number(creatorRow?.total || 0),
    tipsCount: Number(creatorRow?.count || 0),
    platformRevenueCents: platformRevenue,
    isVerified: Boolean(user.is_verified),
  });
}
