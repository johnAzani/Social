import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: true });

  const { id } = await context.params;
  const db = await getDb();
  await db.run(
    `INSERT OR IGNORE INTO story_views (story_id, viewer_id, viewed_at) VALUES (?, ?, ?)`,
    id,
    user.id,
    Date.now()
  );

  return NextResponse.json({ ok: true });
}
