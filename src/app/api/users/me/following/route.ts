import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const following = await db.all(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, u.is_verified AS verified
     FROM follows f
     JOIN users u ON u.id = f.following_id
     WHERE f.follower_id = ?
     ORDER BY u.display_name ASC
     LIMIT 100`,
    user.id
  );

  return NextResponse.json({ following });
}
