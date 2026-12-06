import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const campaignId = String(body.campaignId || "").slice(0, 64);
  const postId = String(body.postId || "").slice(0, 64) || null;
  if (!campaignId) return NextResponse.json({ error: "campaignId required" }, { status: 400 });

  const db = await getDb();
  const me = await getCurrentUser();
  const camp = await db.get<{ id: string }>("SELECT id FROM ad_campaigns WHERE id = ?", campaignId);
  if (!camp) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 });

  await db.run(
    "INSERT INTO ad_clicks (id, campaign_id, user_id, post_id, created_at) VALUES (?, ?, ?, ?, ?)",
    newId("adc"),
    campaignId,
    me?.id || null,
    postId,
    Date.now()
  );
  return NextResponse.json({ ok: true });
}
