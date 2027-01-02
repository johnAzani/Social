import { NextResponse } from "next/server";
import { normalizeLqip } from "@/lib/lqip";
import { normalizeHexColor } from "@/lib/dominant-color";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";
import { ONLINE_WINDOW_MS, TYPING_TTL_MS } from "@/lib/presence";
import { MAX_CONTENT_CHARS, tooLongError } from "@/lib/content-limits";
import { logEvent } from "@/lib/analytics";
import { rateLimit } from "@/lib/rate-limit";
import { BRAND_SLUG } from "@/lib/brand";

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const url = new URL(req.url);
  // `?peek=1` lists what is UNREAD without advancing the read cursor. The chat
  // poll uses it to turn a burst of messages into one notification per message:
  // the plain GET marks everything read as a side effect, so a notifier calling
  // it would erase the unread state it came to report (and flip the other
  // side's delivery ticks).
  const peek = url.searchParams.get("peek") === "1";
  const db = await getDb();
  const isMember = await db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, user.id);
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const prevRow = await db.get<{ last_read_at: number | null }>(
    "SELECT last_read_at FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    user.id
  );
  const prevLastReadAt = Number(prevRow?.last_read_at || 0);

  if (!peek) {
    await db.run("UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?", Date.now(), id, user.id);
  }

  const messageSelect = `SELECT m.*, m.rowid as message_rowid,
            u.username as sender_username, u.display_name as sender_name,
            COALESCE(u.avatar_url, '') as sender_avatar,
            COALESCE(cm.is_admin, 0) as sender_is_admin,
            CASE WHEN COALESCE(c.created_by, '') = m.sender_id THEN 1 ELSE 0 END as sender_is_owner,
            CASE WHEN COALESCE(rm.is_deleted, 0) = 1 OR COALESCE(rm.deleted_for_everyone, 0) = 1 THEN '' ELSE rm.content END as reply_to_content, ru.display_name as reply_to_sender
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     JOIN conversations c ON c.id = m.conversation_id
     LEFT JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = m.sender_id
     LEFT JOIN messages rm ON rm.id = m.reply_to_id
     LEFT JOIN users ru ON ru.id = rm.sender_id`;
  // ── Incremental sync ─────────────────────────────────────────────────────
  // A poll that echoes the watermarks from its last full load gets only the
  // deltas: rows newer than the cursor, rows mutated since the mutation
  // watermark (`updated_at` — edit/react/pin/delete/view-once-open and the
  // placeholder heal all stamp it), and tombstone ids for messages this
  // reader deleted-for-themselves. `peek` and `around` keep their exact old
  // shapes and precedence: peeks never sync, around-loads are one-shot full
  // windows. A batch too big to say completely answers complete:false with
  // the OLD watermarks untouched — the client falls back to one full load
  // rather than merging a partial truth (a skipped row would never resend).
  const syncNum = (name: string) => {
    const v = Number(url.searchParams.get(name));
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
  };
  const sinceTs = syncNum("since_ts");
  const sinceRowid = syncNum("since_rowid");
  const mutTs = syncNum("mut_ts");
  const mutRowid = syncNum("mut_rowid");
  const remTs = syncNum("rem_ts");
  const remId = String(url.searchParams.get("rem_id") || "").trim().slice(0, 128);
  const wantsSync = url.searchParams.has("since_ts") && url.searchParams.has("mut_ts");
  const aroundRequested = String(url.searchParams.get("around") || "").trim().slice(0, 128);

  /**
   * The receipt inputs, shared by both response shapes.
   *
   * The read cursor for receipts is the LEAST-advanced one among the people I
   * am talking to: in a group, my message is read only when even the slowest
   * member has read past it — the same rule the chat list's blue double tick
   * uses, so a bubble and its row can never disagree. (MAX here used to turn
   * ticks blue when ANY member had read, which is not what a double blue
   * tick means.) Per-message group receipts ("seen by N of M") fetch every
   * member's cursor once: the audience is everyone who was ALREADY a member
   * when the message was sent, minus the sender — a link-joiner who arrives
   * next month neither saw nor owes a read on earlier messages. The reader's
   * own cursor was advanced above, so "have I seen this" counts like anyone
   * else's. Typing heartbeats expire at read time, so an abandoned indicator
   * cleans itself up on the next poll instead of needing a sweep.
   */
  const loadReceiptContext = async () => {
    const [peerState, memberCursors, onlineRow, typers] = await Promise.all([
      db.get<{ others_read_at: number | null; max_seen_at: number | null }>(
      `SELECT MIN(cm.last_read_at) as others_read_at, MAX(u.last_seen_at) as max_seen_at
       FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? AND cm.user_id != ?`,
      id,
      user.id
    ),
      db.all<{ user_id: string; last_read_at: number | null; joined_at: number | null }>(
      "SELECT user_id, last_read_at, COALESCE(joined_at, 0) as joined_at FROM conversation_members WHERE conversation_id = ?",
      id
    ),
      db.get<{ n: number }>(
      `SELECT COUNT(*) as n FROM conversation_members cm
         JOIN users u ON u.id = cm.user_id
        WHERE cm.conversation_id = ? AND cm.user_id != ? AND u.last_seen_at > ?`,
      id,
      user.id,
      Date.now() - ONLINE_WINDOW_MS
    ),
      db.all<{ name: string; mode: string }>(
      // A heartbeat whose sender has since SENT is a stale heartbeat: the message
      // arrival is the stronger signal, and "typing…" beside a message that already
      // landed is the indicator overstaying by the whole ttl.
      `SELECT ts.mode, u.display_name as name FROM typing_state ts
         JOIN users u ON u.id = ts.user_id
        WHERE ts.conversation_id = ? AND ts.user_id != ? AND ts.expires_at > ?
          AND NOT EXISTS (
            SELECT 1 FROM messages m
             WHERE m.conversation_id = ts.conversation_id
               AND m.sender_id = ts.user_id
               AND m.created_at >= ts.expires_at - ?)
        ORDER BY ts.expires_at DESC`,
      id,
      user.id,
      Date.now(),
      TYPING_TTL_MS
    ),
    ]);
    return {
      maxReadAt: Number(peerState?.others_read_at || 0),
      maxSeenAt: Number(peerState?.max_seen_at || 0),
      memberCursors,
      onlineCount: Number(onlineRow?.n || 0),
      typers,
    };
  };

  /**
   * Masking + receipts for one batch of rows — the enrichment a full load has
   * always applied, shared verbatim with the incremental deltas so a changed
   * row lands already masked (delete-for-everyone keeps its stored content
   * for moderators; members never receive it) and already receipted.
   */
  const enrichRows = (
    rows: any[],
    maxReadAt: number,
    maxSeenAt: number,
    memberCursors: Array<{ user_id: string; last_read_at: number | null; joined_at: number | null }>
  ) =>
    rows.map((m) => {
      const row = m as {
        created_at: number;
        view_once?: number;
        view_once_opened_at?: number;
        media_url?: string;
      };
      const createdAt = Number(row.created_at || 0);
      const status = maxReadAt >= createdAt ? "read" : maxSeenAt >= createdAt ? "delivered" : "sent";
      const isOpenedViewOnce = Number(row.view_once || 0) === 1 && Number(row.view_once_opened_at || 0) > 0;
      const goneForEveryone =
        Number((m as { is_deleted?: number }).is_deleted || 0) === 1 ||
        Number((m as { deleted_for_everyone?: number }).deleted_for_everyone || 0) === 1;
      const senderId = String((m as { sender_id?: string }).sender_id || "");
      const audience = memberCursors.filter(
        (cm) => cm.user_id !== senderId && Number(cm.joined_at || 0) <= createdAt
      );
      const seenBy = audience.filter((cm) => Number(cm.last_read_at || 0) >= createdAt).length;
      const { message_rowid: _messageRowId, ...visibleMessage } = m;
      return {
        ...visibleMessage,
        content: goneForEveryone ? "" : (m as { content?: string }).content,
        media_url: goneForEveryone || isOpenedViewOnce ? "" : row.media_url,
        media_mime: goneForEveryone ? "" : (m as { media_mime?: string }).media_mime,
        reactions: goneForEveryone ? "{}" : (m as { reactions?: string }).reactions,
        status,
        seen_by: seenBy,
        seen_of: audience.length,
      };
    });

  /** The three watermarks a full load hands back — three LIMIT 1 reads. */
  const loadSyncHead = async () => {
    const [headRow, mutRow, remRow] = await Promise.all([
      db.get<{ created_at: number; rowid: number }>(
      `SELECT created_at, rowid FROM messages
        WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      id
    ),
      db.get<{ updated_at: number; rowid: number }>(
      `SELECT updated_at, rowid FROM messages
        WHERE conversation_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
      id
    ),
      db.get<{ deleted_at: number; message_id: string }>(
      `SELECT md.deleted_at, md.message_id FROM message_deletions md
         JOIN messages m ON m.id = md.message_id
        WHERE m.conversation_id = ? AND md.user_id = ?
        ORDER BY md.deleted_at DESC, md.message_id DESC LIMIT 1`,
      id,
      user.id
    ),
    ]);
    return {
      cursor: { ts: Number(headRow?.created_at || 0), rowid: Number(headRow?.rowid || 0) },
      mut: { ts: Number(mutRow?.updated_at || 0), rowid: Number(mutRow?.rowid || 0) },
      removed_cursor: { ts: Number(remRow?.deleted_at || 0), id: remRow?.message_id || "" },
    };
  };

  if (wantsSync && !peek && !aroundRequested) {
    const { maxReadAt, maxSeenAt, memberCursors, onlineCount, typers } = await loadReceiptContext();
    // The head is read BEFORE the deltas, deliberately: the cursor it yields
    // must never run ahead of a row the delta queries have not delivered yet.
    // A row landing mid-batch then arrives next poll (or is redelivered and
    // deduped by id in the merge) — it can never be skipped by a watermark
    // that jumped it. Do not "optimise" this into one Promise.all with them.
    const head = await loadSyncHead();
    const NEW_LIMIT = 200;
    const CHANGED_LIMIT = 500;
    const REMOVED_LIMIT = 500;
    const notDeletedForMe = `NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)`;

    const [newRaw, changedRaw, removedRaw] = await Promise.all([
      db.all(
      `${messageSelect}
       WHERE m.conversation_id = ?
         AND (m.created_at > ? OR (m.created_at = ? AND m.rowid > ?))
         AND ${notDeletedForMe}
       ORDER BY m.created_at ASC, m.rowid ASC
       LIMIT ${NEW_LIMIT + 1}`,
      id, sinceTs, sinceTs, sinceRowid, user.id
      ),
      // Mutated since the watermark, excluding the brand-new rows (they
      // travel in `messages`; reporting them again as changed would double
      // them on every other reader's merge).
      db.all(
      `${messageSelect}
       WHERE m.conversation_id = ?
         AND (m.updated_at > ? OR (m.updated_at = ? AND m.rowid > ?))
         AND NOT (m.created_at > ? OR (m.created_at = ? AND m.rowid > ?))
         AND ${notDeletedForMe}
       ORDER BY m.updated_at ASC, m.rowid ASC
       LIMIT ${CHANGED_LIMIT + 1}`,
      id, mutTs, mutTs, mutRowid, sinceTs, sinceTs, sinceRowid, user.id
      ),
      db.all<{ id: string; deleted_at: number }>(
      `SELECT md.message_id as id, md.deleted_at FROM message_deletions md
         JOIN messages m ON m.id = md.message_id
        WHERE m.conversation_id = ? AND md.user_id = ?
          AND (md.deleted_at > ? OR (md.deleted_at = ? AND md.message_id > ?))
        ORDER BY md.deleted_at ASC, md.message_id ASC
        LIMIT ${REMOVED_LIMIT + 1}`,
      id, user.id, remTs, remTs, remId
      ),
    ]);
    const newOverflow = newRaw.length > NEW_LIMIT;
    const newRows = newOverflow ? newRaw.slice(0, NEW_LIMIT) : newRaw;
    const changedOverflow = changedRaw.length > CHANGED_LIMIT;
    const changedRows = changedOverflow ? changedRaw.slice(0, CHANGED_LIMIT) : changedRaw;
    const removedOverflow = removedRaw.length > REMOVED_LIMIT;
    const removedRows = removedOverflow ? removedRaw.slice(0, REMOVED_LIMIT) : removedRaw;

    const complete = !newOverflow && !changedOverflow && !removedOverflow;
    const lastChanged = changedRows[changedRows.length - 1] as any;
    const lastRemoved = removedRows[removedRows.length - 1];
    return NextResponse.json({
      incremental: true,
      complete,
      messages: enrichRows(newRows, maxReadAt, maxSeenAt, memberCursors),
      changed: enrichRows(changedRows, maxReadAt, maxSeenAt, memberCursors),
      removed_ids: removedRows.map((r) => r.id),
      // Watermarks advance ONLY on a complete answer. On overflow the caller
      // refetches in full and re-bases from that response's watermarks.
      cursor: complete ? head.cursor : { ts: sinceTs, rowid: sinceRowid },
      mut: complete && lastChanged
        ? { ts: Number(lastChanged.updated_at || 0), rowid: Number(lastChanged.message_rowid || 0) }
        : { ts: mutTs, rowid: mutRowid },
      removed_cursor: complete && lastRemoved
        ? { ts: Number(lastRemoved.deleted_at || 0), id: lastRemoved.id }
        : { ts: remTs, id: remId },
      receipt_context: { max_read_at: maxReadAt, max_seen_at: maxSeenAt, members: memberCursors },
      prev_last_read_at: prevLastReadAt,
      others_online: onlineCount,
      typing: typers || [],
    });
  }

  // Keep the newest window, then present it oldest-to-newest. Applying ASC
  // before LIMIT used to return the FIRST 150 messages in a long conversation,
  // so a newly-sent message could update the chat-list preview but never appear
  // in the open thread. rowid makes equal-millisecond sends deterministic too.
  const newestFirst = await db.all(
    `${messageSelect}
     WHERE m.conversation_id = ?
       AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
       ${peek ? "AND m.sender_id != ? AND m.created_at > ?" : ""}
     ORDER BY m.created_at DESC, m.rowid DESC
     LIMIT 150`,
    id,
    user.id,
    ...(peek ? [user.id, prevLastReadAt] : [])
  );
  let messages = newestFirst.reverse();

  // Pushes carry the message id, not just the conversation id. If that bubble
  // has aged out of the latest window, return a bounded context window around it
  // instead of silently falling back to the latest messages. Membership and
  // per-reader deletions match an ordinary load.
  const aroundMessageId = peek ? "" : String(url.searchParams.get("around") || "").trim().slice(0, 128);
  if (aroundMessageId && !messages.some((message) => message.id === aroundMessageId)) {
    const targetRows = await db.all(
      `${messageSelect}
       WHERE m.conversation_id = ?
         AND m.id = ?
         AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
       LIMIT 1`,
      id,
      aroundMessageId,
      user.id
    );
    const target = targetRows[0];
    if (target) {
      const targetCreatedAt = Number(target.created_at || 0);
      const targetRowId = Number(target.message_rowid || 0);
      const olderNewestFirst = await db.all(
        `${messageSelect}
         WHERE m.conversation_id = ?
           AND (m.created_at < ? OR (m.created_at = ? AND m.rowid < ?))
           AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT 74`,
        id,
        targetCreatedAt,
        targetCreatedAt,
        targetRowId,
        user.id
      );
      const newerOldestFirst = await db.all(
        `${messageSelect}
         WHERE m.conversation_id = ?
           AND (m.created_at > ? OR (m.created_at = ? AND m.rowid > ?))
           AND NOT EXISTS (SELECT 1 FROM message_deletions md WHERE md.message_id = m.id AND md.user_id = ?)
         ORDER BY m.created_at ASC, m.rowid ASC
         LIMIT 75`,
        id,
        targetCreatedAt,
        targetCreatedAt,
        targetRowId,
        user.id
      );
      messages = [...olderNewestFirst.reverse(), target, ...newerOldestFirst];
    }
  }

  const { maxReadAt, maxSeenAt, memberCursors, onlineCount, typers } = await loadReceiptContext();

  const enriched = enrichRows(messages, maxReadAt, maxSeenAt, memberCursors);

  const syncHead = peek ? null : await loadSyncHead();
  return NextResponse.json({
    messages: enriched,
    prev_last_read_at: prevLastReadAt,
    others_online: onlineCount,
    typing: typers || [],
    // Watermarks for the next incremental poll. Peek skips them: the notifier
    // shape stays exactly as it was, and a peek never syncs.
    cursor: syncHead?.cursor ?? { ts: 0, rowid: 0 },
    mut: syncHead?.mut ?? { ts: 0, rowid: 0 },
    removed_cursor: syncHead?.removed_cursor ?? { ts: 0, id: "" },
  });
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const isMember = await db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    user.id
  );
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Flood brake: a scripted client can POST sends far faster than a person
  // types, and every send fans out a notification (usually a push). 120/min
  // per user is several times a fast human burst — paste-storms and
  // multi-chat forwards included — and invisible to the offline drain,
  // whose replays the outbox already classifies 429 as transient (retry
  // with backoff, never a lost word). The composer keeps the draft on a
  // refusal and toasts this reason. System messages bypass this route
  // entirely (direct ledger inserts) and are unaffected.
  const sendLimit = await rateLimit(`chat-send:${user.id}`, 120, 60_000);
  if (!sendLimit.allowed) {
    return NextResponse.json(
      { error: "You're sending messages too quickly — give it a few seconds, then try again." },
      { status: 429, headers: { "Retry-After": String(sendLimit.retryAfterSeconds) } }
    );
  }

  const conv = await db.get<{ is_group: number; only_admins_send: number }>(
    "SELECT COALESCE(is_group, 0) as is_group, COALESCE(only_admins_send, 0) as only_admins_send FROM conversations WHERE id = ?",
    id
  );
  if (conv?.is_group && conv?.only_admins_send && !isMember.is_admin) {
    return NextResponse.json({ error: "Only admins can send messages in this group" }, { status: 403 });
  }

  const body = await req.json();
  const content = String(body.content || "").trim();
  if (content.length > MAX_CONTENT_CHARS) {
    // This route used to cut bodies at two thousand characters in silence: a
    // three-thousand-character message lost its last third mid-sentence with no
    // warning anywhere. A limit
    // is fine — bubbles clamp at six lines behind "See more" — but it must refuse
    // loudly, and the composer keeps the draft for trimming or splitting.
    return NextResponse.json({ error: tooLongError(content.length) }, { status: 400 });
  }
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);
  const replyToId = body.reply_to_id ? String(body.reply_to_id) : null;
  const isForwarded = body.is_forwarded === true || body.is_forwarded === 1 || body.is_forwarded === "1" ? 1 : 0;
  const viewOnce = (body.view_once === true || body.view_once === 1 || body.view_once === "1") && mediaUrl ? 1 : 0;

  if (!content && !mediaUrl) return NextResponse.json({ error: "Message cannot be empty" }, { status: 400 });

  // Blocking must actually stop messages in a chat that already exists —
  // otherwise "block" only prevents starting new conversations, and someone you
  // blocked keeps talking to you in the one you already have.
  if (!conv?.is_group) {
    const peer = await db.get<{ peer_id: string }>(
      `SELECT user_id AS peer_id FROM conversation_members
       WHERE conversation_id = ? AND user_id != ? LIMIT 1`,
      id,
      user.id
    );
    if (peer) {
      const blocked = await db.get(
        `SELECT 1 FROM blocked_users
         WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
        user.id,
        peer.peer_id,
        peer.peer_id,
        user.id
      );
      if (blocked) {
        return NextResponse.json(
          { error: "You can't send messages in this conversation." },
          { status: 403 }
        );
      }
    }
  }

  // A bubble reserves its box from the ledger, exactly like a feed card: the
  // geometry and the wash are read from the ASSET the media_url points at, so a
  // client cannot dictate the shape of a conversation it is typing into.
  let mediaWidth = 0;
  let mediaHeight = 0;
  let mediaBgColor = "";
  let mediaLqip = "";
  const assetId = /\/api\/media\/([\w-]+)$/.exec(mediaUrl)?.[1];
  if (assetId) {
    const dims = await db.get<{ width?: number; height?: number; bg_color?: string; lqip?: string }>(
      "SELECT width, height, bg_color, lqip FROM media_assets WHERE id = ?",
      assetId
    );
    mediaWidth = Number(dims?.width || 0);
    mediaHeight = Number(dims?.height || 0);
    mediaBgColor = normalizeHexColor(dims?.bg_color);
    mediaLqip = normalizeLqip(dims?.lqip);
  }

  // Idempotency: the offline outbox retries until it holds an ack, and on a
  // flaky link the commonest failure is a send that SUCCEEDED while its
  // response died in transit. Without a key, that retry is a second message in
  // your friend's chat. With one, the replay answers with the row already
  // written — exactly-once delivery over an at-least-once transport. The key is
  // scoped to (conversation, sender) by the partial unique index, so a copied
  // or hostile request from somebody else collides with nothing.
  const clientId = String(body.client_id || "").trim().slice(0, 64);
  if (clientId) {
    const existing = await db.get<{ id: string }>(
      "SELECT id FROM messages WHERE conversation_id = ? AND sender_id = ? AND client_id = ?",
      id,
      user.id,
      clientId
    );
    if (existing) {
      const dup = await db.get(
        `SELECT m.*, u.username as sender_username, u.display_name as sender_name,
                CASE WHEN COALESCE(rm.is_deleted, 0) = 1 OR COALESCE(rm.deleted_for_everyone, 0) = 1 THEN '' ELSE rm.content END as reply_to_content, ru.display_name as reply_to_sender
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         LEFT JOIN messages rm ON rm.id = m.reply_to_id
         LEFT JOIN users ru ON ru.id = rm.sender_id
         WHERE m.id = ?`,
        existing.id
      );
      return NextResponse.json({ message: dup, deduped: true }, { status: 200 });
    }
  }

  const mid = newId("msg");
  const now = Date.now();
  await db.run(
    `INSERT INTO messages (id, conversation_id, sender_id, content, media_url, media_mime, media_width, media_height, media_bg_color, media_lqip, reply_to_id, reactions, is_deleted, is_forwarded, view_once, client_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 0, ?, ?, ?, ?, ?)`,
    mid,
    id,
    user.id,
    content,
    mediaUrl,
    mediaMime,
    mediaWidth,
    mediaHeight,
    mediaBgColor,
    mediaLqip,
    replyToId,
    isForwarded,
    viewOnce,
    clientId,
    now,
    now
  );

  await db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", now, id);
  // A new message restores a chat someone deleted-for-themselves, without
  // restoring any of the messages they cleared from their own history.
  await db.run("UPDATE conversation_members SET is_hidden = 0 WHERE conversation_id = ? AND is_hidden = 1", id);
  await db.run("UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?", now, id, user.id);
  // Funnel marker (one row per sent message; the funnel query counts distinct users).
  void logEvent(user.id, "message_sent");

  // Chat messages use the Chat tab unread badge & mobile device notifications — never spam the social Bell feed.

  const msg = await db.get(
    `SELECT m.*, u.username as sender_username, u.display_name as sender_name,
            CASE WHEN COALESCE(rm.is_deleted, 0) = 1 OR COALESCE(rm.deleted_for_everyone, 0) = 1 THEN '' ELSE rm.content END as reply_to_content, ru.display_name as reply_to_sender
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN messages rm ON rm.id = m.reply_to_id
     LEFT JOIN users ru ON ru.id = rm.sender_id
     WHERE m.id = ?`,
    mid
  );

  // Notify other conversation members (in-app Notifications + FCM/WebPush via createNotification)
  try {
    const others = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? AND COALESCE(is_muted, 0) = 0",
      id,
      user.id
    );
    if (others.length) {
      const convInfo = await db.get<{ title: string; is_group: number }>(
        "SELECT COALESCE(title, '') as title, COALESCE(is_group, 0) as is_group FROM conversations WHERE id = ?",
        id
      );
      const senderName = String((msg as { sender_name?: string })?.sender_name || user.username || "Elsku");
      const preview = content
        ? content.slice(0, 140)
        : mediaMime.startsWith("image/")
        ? "📷 Photo"
        : mediaMime.startsWith("video/")
        ? "🎬 Video"
        : mediaMime.startsWith("audio/")
        ? "🎤 Voice note"
        : "Sent you a message";
      const isGroup = Number(convInfo?.is_group || 0) === 1;
      const notifText =
        isGroup && convInfo?.title
          ? `${senderName} in ${convInfo.title}: ${preview}`
          : `${senderName} sent you a message: ${preview}`;

      for (const o of others) {
        await createNotification({
          userId: o.user_id,
          actorId: user.id,
          type: "message",
          entityId: id,
          message: notifText,
          // Push presentation differs from the Bell row: the sender is the
          // title, the preview is the body, and the tag is the one the
          // client's chat tap-handler routes on — not the generic action tag.
          pushTitle: isGroup && convInfo?.title ? `${senderName} in ${convInfo.title}` : senderName,
          pushBody: preview,
          // One tag per MESSAGE, not per conversation: the tray replaces
          // notifications that share a tag, so a conversation-wide tag made
          // three quick messages collapse into a single alert showing only
          // the last one. Per-message tags keep all three visible; the chat
          // poll uses the same scheme so a poll alert and a push alert for
          // the same message replace each other instead of stacking.
          pushTag: `${BRAND_SLUG}-chat-${id}-${mid}`,
          // Carry the message itself through the tap, not just the conversation:
          // the client can center this bubble above its fixed composer.
          pushUrl: `/?chat=${encodeURIComponent(id)}&message=${encodeURIComponent(mid)}`,
        });
      }
    }
  } catch {
    // never let push delivery break messaging
  }

  return NextResponse.json({ message: msg }, { status: 201 });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const isMember = await db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, user.id);
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json();
  const messageId = String(body.message_id || "");
  const action = String(body.action || "");

  const msg = await db.get<{ id: string; sender_id: string; reactions: string; is_deleted: number; is_system: number }>(
    "SELECT id, sender_id, COALESCE(reactions, '{}') as reactions, COALESCE(is_deleted, 0) as is_deleted, COALESCE(is_system, 0) as is_system FROM messages WHERE id = ? AND conversation_id = ?",
    messageId,
    id
  );
  if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
  if (Number(msg.is_system) === 1) {
    return NextResponse.json({ error: "System messages can't be reacted to, pinned, or deleted" }, { status: 400 });
  }

  if (action === "delete") {
    if (msg.sender_id !== user.id) {
      // Non-sender deletion allowed only for group admins, inside their own group —
      // platform role grants nothing.
      const conv = await db.get<{ is_group: number }>(
        "SELECT COALESCE(is_group, 0) as is_group FROM conversations WHERE id = ?",
        id
      );
      let allowed = false;
      if (conv && Number(conv.is_group) === 1) {
        const mem = await db.get<{ is_admin: number }>(
          "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
          id,
          user.id
        );
        allowed = Number(mem?.is_admin || 0) === 1;
      }
      if (!allowed) {
        return NextResponse.json(
          { error: "Only the sender or a group admin can delete this message" },
          { status: 403 }
        );
      }
    }
    await db.run(
      "UPDATE messages SET is_deleted = 1, deleted_for_everyone = 1, updated_at = ? WHERE id = ?",
      Date.now(),
      messageId
    );
    return NextResponse.json({ ok: true });
  }

  if (action === "pin" || action === "unpin") {
    const conv = await db.get<{ is_group: number }>(
      "SELECT COALESCE(is_group, 0) as is_group FROM conversations WHERE id = ?",
      id
    );
    if (!conv || Number(conv.is_group) !== 1) {
      return NextResponse.json({ error: "Pinning is only available in group chats" }, { status: 400 });
    }
    const mem = await db.get<{ is_admin: number }>(
      "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      id,
      user.id
    );
    // Strictly the group's own admins — platform role gives no pin/unpin rights
    const isGroupAdmin = Number(mem?.is_admin || 0) === 1;
    if (!isGroupAdmin) {
      return NextResponse.json(
        { error: action === "unpin" ? "Only group admins can unpin messages" : "Only group admins can pin messages" },
        { status: 403 }
      );
    }
    if (action === "pin") {
      if (Number(msg.is_deleted) === 1) {
        return NextResponse.json({ error: "Cannot pin a deleted message" }, { status: 400 });
      }
      const count = await db.get<{ c: number }>(
        "SELECT COUNT(*) as c FROM messages WHERE conversation_id = ? AND pinned_at > 0",
        id
      );
      if (Number(count?.c || 0) >= 3) {
        return NextResponse.json({ error: "Only 3 pinned messages per group — unpin one first" }, { status: 400 });
      }
      const pinStamp = Date.now();
      await db.run("UPDATE messages SET pinned_at = ?, pinned_by = ?, updated_at = ? WHERE id = ?", pinStamp, user.id, pinStamp, messageId);
      return NextResponse.json({ ok: true, pinned: true });
    }
    await db.run("UPDATE messages SET pinned_at = 0, pinned_by = '', updated_at = ? WHERE id = ?", Date.now(), messageId);
    return NextResponse.json({ ok: true, pinned: false });
  }

  if (action === "react") {
    const emoji = String(body.emoji || "").slice(0, 8);
    if (!emoji) return NextResponse.json({ error: "Missing emoji" }, { status: 400 });
    let map: Record<string, string[]> = {};
    try {
      map = JSON.parse(msg.reactions || "{}") as Record<string, string[]>;
    } catch {
      map = {};
    }
    const list = new Set(map[emoji] || []);
    if (list.has(user.id)) list.delete(user.id);
    else list.add(user.id);
    if (list.size === 0) delete map[emoji];
    else map[emoji] = Array.from(list);

    await db.run("UPDATE messages SET reactions = ?, updated_at = ? WHERE id = ?", JSON.stringify(map), Date.now(), messageId);
    return NextResponse.json({ reactions: map });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const isMember = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    user.id
  );
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let messageId = "";
  let scope: "me" | "everyone" = "me";
  try {
    const body = await req.json();
    messageId = String(body.message_id || "").trim();
    if (body.scope === "everyone") scope = "everyone";
  } catch {
    const url = new URL(req.url);
    messageId = String(url.searchParams.get("message_id") || "").trim();
    if (url.searchParams.get("scope") === "everyone") scope = "everyone";
  }

  if (!messageId) return NextResponse.json({ error: "Missing message_id" }, { status: 400 });

  const msg = await db.get<{ id: string; sender_id: string }>(
    "SELECT id, sender_id FROM messages WHERE id = ? AND conversation_id = ?",
    messageId,
    id
  );
  if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });

  if (scope === "everyone") {
    if (msg.sender_id !== user.id) {
      return NextResponse.json({ error: "Only the sender can delete for everyone" }, { status: 403 });
    }
    await db.run(
      `UPDATE messages
       SET is_deleted = 1, deleted_for_everyone = 1, updated_at = ?
       WHERE id = ? AND conversation_id = ?`,
      Date.now(),
      messageId,
      id
    );
    return NextResponse.json({ ok: true, scope: "everyone", message_id: messageId });
  }

  await db.run(
    "INSERT OR IGNORE INTO message_deletions (message_id, user_id, deleted_at) VALUES (?, ?, ?)",
    messageId,
    user.id,
    Date.now()
  );
  return NextResponse.json({ ok: true, scope: "me", message_id: messageId });
}
