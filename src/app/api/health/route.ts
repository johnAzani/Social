import { NextResponse } from "next/server";
import { getCloudflareBindings, getDb } from "@/lib/db";

export async function GET() {
  try {
    const db = await getDb();
    const { DB, MEDIA_BUCKET } = await getCloudflareBindings();
    const row = await db.get<{ users: number }>("SELECT COUNT(*) as users FROM users");
    return NextResponse.json({
      status: "ok",
      runtime: DB ? "cloudflare-d1" : "local-sqlite",
      media: MEDIA_BUCKET ? "cloudflare-r2" : "local-disk",
      users: Number(row?.users || 0),
      timestamp: Date.now(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "DB error";
    return NextResponse.json({ status: "error", error: message }, { status: 500 });
  }
}
