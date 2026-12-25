import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canManageCircle, getCircleSnapshot } from "@/lib/circles";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const db = await getDb();
  const access = await getCircleSnapshot(db, id, user.id);
  if (!access) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (!canManageCircle(access.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const requests = await db.all<Record<string, unknown>>(
    `SELECT cr.id, cr.user_id, cr.request_type, cr.created_at, u.username, u.display_name, u.avatar_url
     FROM community_requests cr JOIN users u ON u.id = cr.user_id
     WHERE cr.community_id = ? AND cr.status = 'pending' AND cr.request_type = 'join'
     ORDER BY cr.created_at ASC LIMIT 50`,
    id
  );
  const invites = await db.all<Record<string, unknown>>(
    `SELECT cr.id, cr.user_id, cr.created_at, u.username, u.display_name
     FROM community_requests cr JOIN users u ON u.id = cr.user_id
     WHERE cr.community_id = ? AND cr.status = 'pending' AND cr.request_type = 'invite'
     ORDER BY cr.created_at DESC LIMIT 50`,
    id
  );
  return NextResponse.json({ requests, invites });
}
