import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { requestGroupAdd } from "@/lib/requests";
import { insertSystemMessage, actorName } from "@/lib/system-messages";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Advance any due group games (reminder → live → ended) — polled by every active client
  try {
    const { sweepGroupGames } = await import("@/lib/group-games");
    await sweepGroupGames();
  } catch {
    // game lifecycle is best-effort; never block the chats list
  }

  const db = await getDb();
  await db.run("UPDATE users SET last_seen_at = ? WHERE id = ?", Date.now(), user.id).catch(() => {});
  const convs = await db.all<{
    id: string;
    is_group: number;
    title: string;
    updated_at: number;
    last_read_at: number;
    member_count: number;
    last_message: string | null;
    last_message_mime: string | null;
    last_message_at: number | null;
    unread_count: number;
    store_id?: string;
    store_handle?: string | null;
    store_name?: string | null;
  }>(
    `SELECT c.id, COALESCE(c.is_group, 0) as is_group, COALESCE(c.title, '') as title,
            COALESCE(c.only_admins_send, 0) as only_admins_send,
            COALESCE(cm_me.is_admin, 0) as i_am_admin,
            COALESCE(c.store_id, '') as store_id,
            st.handle as store_handle, st.name as store_name,
            c.updated_at, cm_me.last_read_at,
            (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id = c.id) as member_count,
            (SELECT CASE WHEN COALESCE(m.is_deleted, 0) = 1 OR COALESCE(m.deleted_for_everyone, 0) = 1 THEN 'Message deleted' ELSE m.content END FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message,
            (SELECT m.media_mime FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message_mime,
            (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message_at,
            (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id != ? AND m.created_at > cm_me.last_read_at AND COALESCE(m.is_system, 0) = 0) as unread_count
     FROM conversations c
     JOIN conversation_members cm_me ON cm_me.conversation_id = c.id AND cm_me.user_id = ?
     LEFT JOIN stores st ON st.id = COALESCE(c.store_id, '')
     ORDER BY c.updated_at DESC`,
    user.id,
    user.id
  );

  const enriched = await Promise.all(
    convs.map(async (c) => {
      if (c.is_group) {
        return {
          ...c,
          store_handle: c.store_handle || "",
          store_name: c.store_name || "",
          peer_id: "",
          peer_username: "",
          peer_name: c.title || "Group Chat",
          peer_avatar: "",
        };
      }
      const peer = await db.get<{ id: string; username: string; display_name: string; avatar_url: string; last_seen_at?: number }>(
        `SELECT u.id, u.username, u.display_name, u.avatar_url, u.last_seen_at
         FROM conversation_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.conversation_id = ? AND cm.user_id != ?
         LIMIT 1`,
        c.id,
        user.id
      );
      return {
        ...c,
        peer_id: peer?.id || "",
        peer_username: peer?.username || "",
        peer_name: peer?.display_name || "Chat",
        peer_avatar: peer?.avatar_url || "",
        peer_last_seen: Number(peer?.last_seen_at || 0),
      };
    })
  );

  return NextResponse.json({ conversations: enriched });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const db = await getDb();

  // Create Group Chat
  if (body.is_group) {
    const title = String(body.title || "").trim().slice(0, 60);
    const usernames: string[] = Array.isArray(body.usernames)
      ? body.usernames.map((u: unknown) => String(u || "").trim().toLowerCase().replace(/^@/, "")).filter(Boolean)
      : [];

    if (title.length < 2) {
      return NextResponse.json({ error: "Group name must be at least 2 characters" }, { status: 400 });
    }

    // Only the creator is a member at creation. Everybody else is *invited* and joins
    // when they accept, because a group chat is a standing stream of other people's
    // messages and consent cannot be inferred from the person who made the group.
    // The invitation is written after the conversation exists, below.
    const invitees: { id: string; username: string }[] = [];
    for (const uname of usernames) {
      const u = await db.get<{ id: string; username: string }>(
        "SELECT id, username FROM users WHERE username = ? AND is_suspended = 0",
        uname
      );
      if (u && u.id !== user.id) invitees.push(u);
    }
    const memberIds = new Set<string>([user.id]);

    const cid = newId("grp");
    const now = Date.now();
    await db.run(
      "INSERT INTO conversations (id, is_group, title, created_at, updated_at) VALUES (?, 1, ?, ?, ?)",
      cid,
      title,
      now,
      now
    );
    try {
      await db.run("UPDATE conversations SET created_by = ? WHERE id = ?", user.id, cid);
    } catch {
      // column added by migration
    }
    for (const mid of memberIds) {
      await db.run(
        "INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)",
        cid,
        mid,
        mid === user.id ? now : 0
      );
      if (mid === user.id) {
        try {
          await db.run(
            "UPDATE conversation_members SET is_admin = 1 WHERE conversation_id = ? AND user_id = ?",
            cid,
            mid
          );
        } catch {
          // column added by migration
        }
      }
    }
    // WhatsApp-style: "~ Name created the group."
    await insertSystemMessage(db, cid, user.id, "created", `${actorName(user)} created the group.`);
    // Send the invitations. Best-effort per person: one bad row must not lose the group
    // that was just created and leave the caller with nothing.
    const invited: string[] = [];
    for (const invitee of invitees) {
      try {
        const res = await requestGroupAdd(user, { id: cid, title }, invitee);
        if (res.added) invited.push(invitee.username);
      } catch {
        // The group exists; the invite did not go out. Reported below, not thrown.
      }
    }
    return NextResponse.json({ id: cid, invited, member_count: 1 }, { status: 201 });
  }

  // Create or fetch 1-on-1 DM
  const targetUsername = String(body.username || "").trim().toLowerCase().replace(/^@/, "");
  const target = await db.get<{ id: string }>("SELECT id FROM users WHERE username = ? AND is_suspended = 0", targetUsername);
  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === user.id) return NextResponse.json({ error: "Cannot message yourself" }, { status: 400 });

  const blocked = await db.get(
    "SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)",
    user.id,
    target.id,
    target.id,
    user.id
  );
  if (blocked) return NextResponse.json({ error: "Messaging is unavailable with this user" }, { status: 403 });

  const existing = await db.get<{ id: string }>(
    `SELECT cm1.conversation_id as id
     FROM conversation_members cm1
     JOIN conversation_members cm2 ON cm1.conversation_id = cm2.conversation_id
     JOIN conversations c ON c.id = cm1.conversation_id
     WHERE COALESCE(c.is_group, 0) = 0 AND cm1.user_id = ? AND cm2.user_id = ?
     LIMIT 1`,
    user.id,
    target.id
  );

  if (existing) {
    return NextResponse.json({ id: existing.id });
  }

  const cid = newId("cnv");
  const now = Date.now();
  await db.run("INSERT INTO conversations (id, is_group, title, created_at, updated_at) VALUES (?, 0, '', ?, ?)", cid, now, now);
  await db.run("INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)", cid, user.id, now);
  await db.run("INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)", cid, target.id, 0);

  return NextResponse.json({ id: cid }, { status: 201 });
}
