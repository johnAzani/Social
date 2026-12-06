import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const status = String(body.status || "").trim();
  if (!["active", "paused", "ended", "draft"].includes(status)) {
    return NextResponse.json({ error: "status must be one of active, paused, ended, draft" }, { status: 400 });
  }
  const db = await getDb();
  const camp = await db.get<{ id: string }>("SELECT id FROM ad_campaigns WHERE id = ?", id);
  if (!camp) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 });
  await db.run("UPDATE ad_campaigns SET status = ?, updated_at = ? WHERE id = ?", status, Date.now(), id);
  await logAudit(user.id, "ads.status", "ad_campaign", id, `status -> ${status}`);
  return NextResponse.json({ ok: true });
}
