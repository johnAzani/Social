import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { requestGroupAdd } from "@/lib/requests";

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
  return db.get<{
    id: string;
    is_group: number;
    title: string;
    description: string;
    invite_code: string;
    created_at: number;
    created_by: string;
    store_id: string;
    store_handle: string | null;
    store_name: string | null;
  }>(
    `SELECT c.id, COALESCE(c.is_group,0) as is_group, COALESCE(c.title,'') as title, COALESCE(c.description,'') as description,
            COALESCE(c.only_admins_send,0) as only_admins_send, COALESCE(c.invite_code,'') as invite_code,
            c.created_at, COALESCE(c.created_by,'') as created_by,
            COALESCE(c.store_id,'') as store_id, st.handle as store_handle, st.name as store_name
     FROM conversations c LEFT JOIN stores st ON st.id = COALESCE(c.store_id,'')
     WHERE c.id = ?`,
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
      store_id: group.store_id || "",
      store_handle: group.store_handle || "",
      store_name: group.store_name || "",
    },
    members,
    my_role: Number(myRow?.is_admin || 0) ? "admin" : "member",
    member_count: members.length,
  });
}

// POST /api/conversations/[id]/members — invite participants (any member can invite)
//
// This used to INSERT a `conversation_members` row straight away, so anybody in a group
// could put anybody else into it and that person would start receiving everything said
// there with no say in it. Being in a group is not the same as being mentioned in one:
// a group is a standing stream of other people's messages, and joining it is the
// member's decision.
//
// So this now writes a `group_add_requests` row and notifies the invitee, who accepts
// or declines from Activity (see lib/requests.ts). The response distinguishes the two
// outcomes: `added` (already a member) vs `invited` (a request was sent), so the UI
// cannot claim somebody joined when they were only asked.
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

  const invited: string[] = [];
  const alreadyMembers: string[] = [];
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
    if (exists) {
      alreadyMembers.push(target.username);
      continue;
    }
    const result = await requestGroupAdd(me, { id: group.id, title: group.title || "Group Chat" }, target);
    if (result.added) invited.push(target.username);
  }

  if (invited.length === 0) {
    return NextResponse.json(
      { error: alreadyMembers.length ? "Already in this group" : "Nobody new to invite", added: [], invited: [], members: await memberList(db, id) },
      { status: 400 }
    );
  }

  // The group itself is unchanged until somebody accepts; only the pending list moved,
  // so `updated_at` is deliberately not touched (it would reorder the chat list for
  // every member for an event none of them has agreed to yet).
  const members = await memberList(db, id);
  return NextResponse.json({ ok: true, invited, added: [], already_members: alreadyMembers, members, member_count: members.length });
}
