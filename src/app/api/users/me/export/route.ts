import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const posts = await db.all("SELECT id, content, post_type, media_url, created_at FROM posts WHERE author_id = ?", user.id);
  const comments = await db.all("SELECT id, post_id, content, created_at FROM comments WHERE author_id = ?", user.id);
  const following = await db.all(
    "SELECT u.username, f.created_at FROM follows f JOIN users u ON u.id = f.following_id WHERE f.follower_id = ?",
    user.id
  );

  return new NextResponse(
    JSON.stringify(
      {
        exported_at: new Date().toISOString(),
        account: user,
        posts,
        comments,
        following,
      },
      null,
      2
    ),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="elsku-export-${user.username}.json"`,
      },
    }
  );
}
