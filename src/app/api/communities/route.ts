import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const me = await getCurrentUser();
  const db = await getDb();
  const rows = await db.all<Record<string, unknown>>(
    `SELECT c.*,
            (SELECT COUNT(*) FROM community_members cm WHERE cm.community_id = c.id) as member_count,
            (SELECT COUNT(*) FROM posts p WHERE p.community_id = c.id AND COALESCE(p.flagged_at, 0) = 0) as post_count
     FROM communities c
     ORDER BY member_count DESC, c.created_at DESC`
  );

  const joinedSet = new Set<string>();
  if (me) {
    for (const r of await db.all<{ community_id: string }>("SELECT community_id FROM community_members WHERE user_id = ?", me.id)) {
      joinedSet.add(r.community_id);
    }
  }

  return NextResponse.json({
    communities: rows.map((r) => ({ ...r, is_member: joinedSet.has(String(r.id)) })),
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const name = String(body.name || "").trim().slice(0, 60);
  const description = String(body.description || "").trim().slice(0, 300);
  const category = String(body.category || "General").trim().slice(0, 30);
  const rules = String(body.rules || "").trim().slice(0, 500);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);

  if (name.length < 3 || !slug) {
    return NextResponse.json({ error: "Community name must be at least 3 characters." }, { status: 400 });
  }

  const db = await getDb();
  const exists = await db.get("SELECT id FROM communities WHERE slug = ?", slug);
  if (exists) return NextResponse.json({ error: "A Circle with that name already exists." }, { status: 409 });

  const id = newId("cir");
  const now = Date.now();
  await db.run(
    `INSERT INTO communities (id, slug, name, description, category, rules, owner_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    slug,
    name,
    description,
    category,
    rules,
    user.id,
    now
  );
  await db.run(
    `INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`,
    id,
    user.id,
    now
  );

  return NextResponse.json({ id, slug }, { status: 201 });
}
