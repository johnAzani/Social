import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

type MemberRow = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  is_verified: number;
  is_admin: number;
  last_seen_at: number;
};

async function loadGroup(db: Awaited<ReturnType<typeof getDb>>, id: string) {
  return db.get<{ id: string; is_group: number; title: string; description: string; created_at: number; created_by: string }>(
    "SELECT id, COALESCE(is_group,0) as is_group, COALESCE(title,'') as title, COALESCE(description,'') as description, COALESCE(only_admins_send,0) as only_admins_send, COALESCE(invite_code,'') as invite_code, created_at, COALESCE(created_by,'') as created_by FROM conversations WHERE id = ?",
    id
  );
}

async function memberList(db: Awaited<ReturnType<typeof getDb>>, id: string) {
  return db.all<MemberRow>(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, u.is_verified,
            COALESCE(cm.is_admin, 0) as is_admin, COALESCE(u.last_seen_at, 0) as last_seen_at
     FROM conversation_members cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.conversation_id = ?
     ORDER BY COALESCE(cm.is_admin, 0) DESC, u.display_name ASC`,
    id
  );
}

// GET /api/conversations/[id]/members — group profile: details + participants + my role
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const group = await loadGroup(db, id);
  if (!group) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

  const isMember = await db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, me.id);
  if (!isMember) return NextResponse.json({ error: "You are not in this chat" }, { status: 403 });

  const members = await memberList(db, id);
  const myRow = members.find((m) => m.id === me.id);

  return NextResponse.json({
    conversation: {
      id: group.id,
      is_group: Number(group.is_group),
      title: group.title,
      description: group.description,
      created_at: group.created_at,
      created_by: group.created_by,
    },
    members,
    my_role: Number(myRow?.is_admin || 0) ? "admin" : "member",
    member_count: members.length,
  });
}

// POST /api/conversations/[id]/members — add participants (any member can add, like WhatsApp)
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const group = await loadGroup(db, id);
  if (!group) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  if (!Number(group.is_group)) return NextResponse.json({ error: "Not a group chat" }, { status: 400 });

  const isMember = await db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, me.id);
  if (!isMember) return NextResponse.json({ error: "You are not in this chat" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const usernames: string[] = Array.isArray(body.usernames)
    ? body.usernames.map((u: unknown) => String(u || "").trim().toLowerCase().replace(/^@/, "")).filter(Boolean)
    : [];

  const added: string[] = [];
  for (const uname of usernames) {
    const target = await db.get<{ id: string; username: string }>(
      "SELECT id, username FROM users WHERE username = ? AND is_suspended = 0",
      uname
    );
    if (!target) continue;
    const exists = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      id,
      target.id
    );
    if (exists) continue;
    await db.run(
      "INSERT INTO conversation_members (conversation_id, user_id, last_read_at, is_admin) VALUES (?, ?, 0, 0)",
      id,
      target.id
    );
    added.push(target.username);
  }

  if (added.length === 0) {
    return NextResponse.json({ error: "Nobody new to add", added: [] }, { status: 400 });
  }

  await db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", Date.now(), id);
  const members = await memberList(db, id);
  return NextResponse.json({ ok: true, added, members, member_count: members.length });
}
