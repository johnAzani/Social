import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { requestGroupAdd } from "@/lib/requests";
import { insertSystemMessage, actorName } from "@/lib/system-messages";
import { ONLINE_WINDOW_MS, TYPING_TTL_MS } from "@/lib/presence";
import { conversationListToken, enrichConversationRows, type ListRow } from "@/lib/conversationRows";

// This is a per-user, live list. Keep both the framework and every HTTP cache
// out of the response path: a cached pre-send snapshot makes a sent message
// appear to vanish from the conversation row until its cache entry expires.
export const dynamic = "force-dynamic";
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE_HEADERS });

  // Advance any due group games (reminder → live → ended) — polled by every active client
  try {
    const { sweepGroupGames } = await import("@/lib/group-games");
    await sweepGroupGames();
  } catch {
    // game lifecycle is best-effort; never block the chats list
  }

  const db = await getDb();
  const now = Date.now();
  // Presence heartbeat, throttled at the door: the online window is two
  // minutes and no UI reads last_seen_at at finer granularity than "online /
  // Nm ago", so rewriting the row on every 4s poll bought nothing and paid
  // for it in write amplification (WAL churn here, a D1 write in prod).
  // One write per 20s per active client is indistinguishable upstairs.
  await db
    .run("UPDATE users SET last_seen_at = ? WHERE id = ? AND COALESCE(last_seen_at, 0) < ?", now, user.id, now - 20_000)
    .catch(() => {});

  // Conditional poll: this list is revalidated every 4s while Chats is
  // watched, and in the quiet common case the payload would be identical.
  // The token is a digest over a superset of the payload's inputs (see
  // conversationListToken) — computed AFTER the heartbeat above, and the
  // reader's own user row is not among its inputs, so the heartbeat cannot
  // bust it. A match answers 304 and skips the main SELECT entirely; a
  // mismatch falls through to the full payload with the fresh token as its
  // ETag. The token is a validator for the manual header exchange below —
  // `no-store` still keeps every HTTP cache out of it.
  const token = await conversationListToken(db, user.id, now);
  const ifNoneMatch = String(req.headers.get("if-none-match") || "");
  if (ifNoneMatch && ifNoneMatch.split(",").map((v) => v.trim()).includes(token)) {
    return new NextResponse(null, { status: 304, headers: { ...NO_STORE_HEADERS, ETag: token } });
  }
  const convs = await db.all<ListRow>(
    `SELECT c.id, COALESCE(c.is_group, 0) as is_group, COALESCE(c.title, '') as title,
            COALESCE(c.only_admins_send, 0) as only_admins_send,
            COALESCE(cm_me.is_admin, 0) as i_am_admin,
            COALESCE(cm_me.is_pinned, 0) as is_pinned,
            COALESCE(cm_me.is_muted, 0) as is_muted,
            COALESCE(cm_me.is_archived, 0) as is_archived,
            COALESCE(cm_me.is_favorite, 0) as is_favorite,
            COALESCE(cm_me.is_hidden, 0) as is_hidden,
            COALESCE(c.store_id, '') as store_id,
            st.handle as store_handle, st.name as store_name,
            c.updated_at, cm_me.last_read_at,
            -- The row's head message is fetched ONCE per conversation: five
            -- separate ORDER BY created_at DESC LIMIT 1 descents (content,
            -- mime, time, sender, and the media duration further down) used
            -- to run per row on every poll. The LEFT JOIN below descends the
            -- messages index a single time and every column reads off it.
            -- rowid breaks same-millisecond ties in insertion order, so a later
            -- send cannot lose the row head to an arbitrary equal timestamp.
            CASE WHEN COALESCE(lm.is_deleted, 0) = 1 OR COALESCE(lm.deleted_for_everyone, 0) = 1
                 THEN 'Message deleted' ELSE lm.content END as last_message,
            lm.media_mime as last_message_mime,
            lm.created_at as last_message_at,
            -- Whose message heads the row. System rows head the row as text but are
            -- nobody's for receipt purposes, so they report no sender.
            CASE WHEN COALESCE(lm.is_system, 0) = 1 THEN NULL ELSE lm.sender_id END as last_message_sender,
            (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id != ? AND m.created_at > cm_me.last_read_at AND COALESCE(m.is_system, 0) = 0) as unread_count,
            -- The least-advanced read cursor among the people I am talking to: a
            -- message of mine is "read" only once EVERYONE else in the chat has
            -- read past it, which is what a blue double tick has always meant.
            (SELECT MIN(cm2.last_read_at) FROM conversation_members cm2
              WHERE cm2.conversation_id = c.id AND cm2.user_id != ?) as others_read_at,
            -- The freshest heartbeat on the other side: this app's long-standing
            -- proxy for "delivered" (their app was open after I sent), the same
            -- one the message pane's grey double tick uses.
            (SELECT MAX(u2.last_seen_at) FROM conversation_members cm3
              JOIN users u2 ON u2.id = cm3.user_id
              WHERE cm3.conversation_id = c.id AND cm3.user_id != ?) as others_seen_at,
            -- Live headcount of the OTHER members for the group row's "N online".
            -- The reader is deliberately NOT counted: a lone reader kept seeing
            -- "1 online" and reading it as somebody else waiting in the group.
            -- When the count is zero the row says "Only you online" instead —
            -- the reader's own heartbeat makes that true at every fetch.
            (SELECT COUNT(*) FROM conversation_members cm4
              JOIN users u4 ON u4.id = cm4.user_id
              WHERE cm4.conversation_id = c.id AND cm4.user_id != ?
                AND COALESCE(u4.last_seen_at, 0) > ?) as others_online,
            -- Who is typing right now, for the list row's live "typing…".
            -- Same rule as the open chat's indicator: an unexpired heartbeat
            -- from someone who has not already sent the message they were
            -- composing (a sent message retires the indicator immediately).
            (SELECT GROUP_CONCAT(COALESCE(NULLIF(u5.display_name, ''), u5.username) || ':' || COALESCE(ts5.mode, 'text'), ',')
               FROM typing_state ts5
               JOIN users u5 ON u5.id = ts5.user_id
              WHERE ts5.conversation_id = c.id AND ts5.user_id != ? AND ts5.expires_at > ?
                AND NOT EXISTS (
                  SELECT 1 FROM messages m
                   WHERE m.conversation_id = ts5.conversation_id
                     AND m.sender_id = ts5.user_id
                     AND m.created_at >= ts5.expires_at - ?)) as typing_names,
            -- Duration of the media the row previews, so a voice note can say
            -- (0:01) in the list instead of making the reader open the chat.
            -- A primary-key seek on the id parsed out of the media URL; the
            -- old form joined media_assets on a concatenated string, which no
            -- index can serve and which re-scanned the asset table per row.
            (SELECT ma.duration_ms FROM media_assets ma
              WHERE lm.media_url LIKE '/api/media/%' AND ma.id = substr(lm.media_url, 12)) as last_message_duration_ms
     FROM conversations c
     JOIN conversation_members cm_me ON cm_me.conversation_id = c.id AND cm_me.user_id = ?
     LEFT JOIN messages lm
            ON lm.id = (SELECT m2.id FROM messages m2
                         WHERE m2.conversation_id = c.id
                         ORDER BY m2.created_at DESC, m2.rowid DESC LIMIT 1)
     LEFT JOIN stores st ON st.id = COALESCE(c.store_id, '')
     WHERE COALESCE(cm_me.is_hidden, 0) = 0
     ORDER BY COALESCE(cm_me.is_pinned, 0) DESC, c.updated_at DESC`,
    user.id,
    user.id,
    user.id,
    user.id,
    now - ONLINE_WINDOW_MS,
    user.id,
    now,
    TYPING_TTL_MS,
    user.id
  );

  // Two batched round trips, however many chats are open. This used to cost
  // 1+2N: a peer row and an unviewed-status count PER 1:1 conversation, inside a
  // map. SQLite hides that cost in microseconds per query, which is why no local
  // test ever flinched; D1 charges a network hop per query, which is why the
  // first stamped production window measured this page's poll in seconds
  // (§34.1). The batching and its contract live in src/lib/conversationRows.ts,
  // where a counting fake can prove the round trips are constant in N.
  const enriched = await enrichConversationRows(db, convs, user.id, now);

  return NextResponse.json(
    { conversations: enriched },
    { headers: { ...NO_STORE_HEADERS, ETag: token } }
  );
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
        "INSERT INTO conversation_members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, ?, ?)",
        cid,
        mid,
        mid === user.id ? now : 0,
        now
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
  await db.run("INSERT INTO conversation_members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, ?, ?)", cid, user.id, now, now);
  await db.run("INSERT INTO conversation_members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, ?, ?)", cid, target.id, 0, 0);

  return NextResponse.json({ id: cid }, { status: 201 });
}

/** Persist per-member chat-list actions for a bounded set of conversations. */
export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { action?: unknown; conversation_ids?: unknown } | null;
  const action = String(body?.action || "");
  const validActions = new Set([
    "pin", "unpin", "mute", "unmute", "archive", "unarchive",
    "favorite", "unfavorite", "delete_for_me",
  ]);
  if (!validActions.has(action)) return NextResponse.json({ error: "Unknown chat action" }, { status: 400 });

  const rawIds = Array.isArray(body?.conversation_ids) ? body.conversation_ids : [];
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === "string").map((id) => id.trim()).filter(Boolean))];
  if (rawIds.length > 50) return NextResponse.json({ error: "Select no more than 50 chats at a time" }, { status: 400 });
  if (ids.length === 0 || ids.length !== rawIds.length) {
    return NextResponse.json({ error: "Choose at least one valid chat" }, { status: 400 });
  }

  const db = await getDb();
  const marks = ids.map(() => "?").join(", ");
  const memberRows = await db.all<{ conversation_id: string }>(
    `SELECT conversation_id FROM conversation_members
     WHERE user_id = ? AND conversation_id IN (${marks})`,
    user.id,
    ...ids
  );
  if (memberRows.length !== ids.length) {
    // Do not distinguish a missing chat from one that belongs to another user.
    return NextResponse.json({ error: "One or more chats are unavailable" }, { status: 404 });
  }

  const now = Date.now();
  if (action === "delete_for_me") {
    // Clear only this member's copy. The other participants keep their messages;
    // a later message can bring the chat back into this member's list, carrying
    // forward their own pin/mute/archive/Favourites preferences.
    await db.batch([
      {
        sql: `INSERT OR IGNORE INTO message_deletions (message_id, user_id, deleted_at)
              SELECT m.id, ?, ? FROM messages m WHERE m.conversation_id IN (${marks})`,
        params: [user.id, now, ...ids],
      },
      {
        sql: `UPDATE conversation_members
              SET is_hidden = 1, last_read_at = ?
              WHERE user_id = ? AND conversation_id IN (${marks})`,
        params: [now, user.id, ...ids],
      },
    ]);
    return NextResponse.json({ ok: true, action, updated: ids.length });
  }

  const flags: Record<string, { column: "is_pinned" | "is_muted" | "is_archived" | "is_favorite"; value: number }> = {
    pin: { column: "is_pinned", value: 1 },
    unpin: { column: "is_pinned", value: 0 },
    mute: { column: "is_muted", value: 1 },
    unmute: { column: "is_muted", value: 0 },
    archive: { column: "is_archived", value: 1 },
    unarchive: { column: "is_archived", value: 0 },
    favorite: { column: "is_favorite", value: 1 },
    unfavorite: { column: "is_favorite", value: 0 },
  };
  const update = flags[action];
  if (!update) return NextResponse.json({ error: "Unknown chat action" }, { status: 400 });
  await db.run(
    `UPDATE conversation_members SET ${update.column} = ? WHERE user_id = ? AND conversation_id IN (${marks})`,
    update.value,
    user.id,
    ...ids
  );
  return NextResponse.json({ ok: true, action, updated: ids.length });
}
