/**
 * The chat list's rows, enriched without a round trip per row.
 *
 * WHY THIS FILE EXISTS. The pulse diary's first stamped window (§34.1) answered
 * the question §34 posed: the slow lines carried `srv=` — our code spent the
 * time — and the slowest lines were this page's own routes:
 * `GET /api/conversations 15487ms` and `12523ms` on a real phone, on a page that
 * polls every 4s. Provenance settled, the shape of the route explained it: the
 * main SELECT was already one query, but the enrichment that followed ran TWO
 * more queries PER 1:1 conversation inside a `Promise.all(convs.map(...))` — the
 * peer's row, then the count of their unviewed statuses. Locally, against
 * SQLite, each of those costs microseconds and no test ever flinched. In
 * production each one is a D1 round trip, so the list cost 1 + 2N round trips
 * every four seconds per active reader — N=15 chats is thirty-one hops per poll,
 * queued behind each other, which is what twelve to fifteen seconds looks like
 * from a phone.
 *
 * The fix is two batched queries, whatever N is: one for every peer of every
 * open 1:1 conversation, one for the unviewed-status rings of those peers,
 * grouped. The mapping afterwards is arithmetic in memory.
 *
 * Pure-ish on purpose: it takes a querier interface, so a test can hand it a
 * COUNTING fake and prove the round trips are constant in N — the only proof
 * that matters for a latency defect that local SQLite cannot reproduce
 * (§28.4: verify against the toolchain that runs it; here the toolchain that
 * runs it is a remote database, so the proxy is the query count).
 */
import { createHash } from "node:crypto";
import { isOnlineAt, ONLINE_WINDOW_MS } from "@/lib/presence";
import type { SqlParam } from "@/lib/db";

/**
 * The two db calls this module makes. Nothing else is allowed to query here.
 * The parameter type is the db layer's own `SqlParam`, not `unknown`: a querier
 * that promised to accept anything could not be served by the real client, and
 * the type system said so before any phone did.
 */
export interface RowQuerier {
  get: <T>(sql: string, ...args: SqlParam[]) => Promise<T | undefined>;
  all: <T>(sql: string, ...args: SqlParam[]) => Promise<T[]>;
}

/** What the list's main SELECT hands over, per conversation. */
export interface ListRow {
  id: string;
  is_group: number;
  title: string;
  updated_at: number;
  last_read_at: number;
  member_count: number;
  last_message: string | null;
  last_message_mime: string | null;
  last_message_at: number | null;
  last_message_sender: string | null;
  others_read_at: number | null;
  others_seen_at: number | null;
  others_online: number;
  typing_names: string | null;
  last_message_duration_ms: number | null;
  unread_count: number;
  store_id?: string;
  store_handle?: string | null;
  store_name?: string | null;
  [key: string]: unknown;
}

interface PeerRow {
  conversation_id: string;
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  last_seen_at?: number | null;
}

const placeholders = (n: number): string => Array.from({ length: n }, () => "?").join(",");

/**
 * Unviewed-status ring counts per peer author, grouped — one round trip
 * however many faces the list wears. Shared by the enrichment below and by
 * the conditional-poll token, so the two can never drift apart on what a
 * ring is.
 */
async function storyRings(
  db: RowQuerier,
  peerIds: string[],
  meId: string,
  now: number
): Promise<Map<string, number>> {
  const rings = new Map<string, number>();
  if (peerIds.length === 0) return rings;
  const rows = await db.all<{ author_id: string; n: number }>(
    `SELECT s.author_id as author_id, COUNT(*) as n FROM stories s
     WHERE s.author_id IN (${placeholders(peerIds.length)}) AND s.expires_at > ?
       AND NOT EXISTS (SELECT 1 FROM story_views sv WHERE sv.story_id = s.id AND sv.viewer_id = ?)
       AND (s.audience = 'all' OR s.author_id = ? OR EXISTS (
             SELECT 1 FROM close_friends cf WHERE cf.user_id = s.author_id AND cf.friend_id = ?))
     GROUP BY s.author_id`,
    ...peerIds,
    now,
    meId,
    meId,
    meId
  );
  for (const r of rows) rings.set(r.author_id, Number(r.n || 0));
  return rings;
}

/**
 * Enrich the main SELECT's rows into what the list renders. The contract is
 * unchanged from the per-row version this replaced — same field names, same
 * receipts semantics, same ring rule, same group branch — only the number of
 * database round trips changed, from 1+2N to 3.
 */
export async function enrichConversationRows(
  db: RowQuerier,
  convs: ListRow[],
  meId: string,
  now: number
): Promise<ListRow[]> {
  const oneOnOne = convs.filter((c) => !Number(c.is_group));

  // Every peer of every open 1:1 conversation, in one round trip. A 1:1 row has
  // exactly one other member; first-wins keeps the old `LIMIT 1` semantics if a
  // legacy row ever carries a third.
  const peers = new Map<string, PeerRow>();
  if (oneOnOne.length > 0) {
    const ids = oneOnOne.map((c) => c.id);
    const rows = await db.all<PeerRow>(
      `SELECT cm.conversation_id as conversation_id, u.id, u.username, u.display_name, u.avatar_url, u.last_seen_at
       FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id IN (${placeholders(ids.length)}) AND cm.user_id != ?`,
      ...ids,
      meId
    );
    for (const r of rows) {
      if (!peers.has(r.conversation_id)) peers.set(r.conversation_id, r);
    }
  }

  // The unviewed-status rings for exactly those peers, grouped: one round trip
  // instead of one per face in the list.
  const rings = await storyRings(
    db,
    [...new Set([...peers.values()].map((p) => p.id))],
    meId,
    now
  );

  return convs.map((c) => {
    // Receipts for the message heading the row. "Read" is the other side's read
    // cursor having passed it; delivery is not tracked anywhere in this schema,
    // so the list offers two truths (sent, read) and never a third it cannot keep.
    const mine = Boolean(c.last_message_sender) && c.last_message_sender === meId && c.last_message_at != null;
    const read = mine && c.others_read_at != null && Number(c.others_read_at) >= Number(c.last_message_at);
    const delivered =
      mine && !read && c.others_seen_at != null && Number(c.others_seen_at) >= Number(c.last_message_at);
    const receipts = {
      last_message_mine: mine ? 1 : 0,
      last_message_read: read ? 1 : 0,
      last_message_delivered: delivered ? 1 : 0,
    };

    if (Number(c.is_group)) {
      return {
        ...c,
        ...receipts,
        peer_status_unviewed: 0,
        store_handle: c.store_handle || "",
        store_name: c.store_name || "",
        peer_id: "",
        peer_username: "",
        peer_name: c.title || "Group Chat",
        peer_avatar: "",
      };
    }

    const peer = peers.get(c.id);
    return {
      ...c,
      ...receipts,
      peer_status_unviewed: (rings.get(peer?.id || "") || 0) > 0 ? 1 : 0,
      peer_id: peer?.id || "",
      peer_username: peer?.username || "",
      peer_name: peer?.display_name || "Chat",
      peer_avatar: peer?.avatar_url || "",
      peer_last_seen: Number(peer?.last_seen_at || 0),
      // Computed server-side on purpose: "online" compares a heartbeat against
      // the server's clock, so a phone whose clock drifts cannot make itself see
      // peers as online (or hide them) — the list and the open-chat header read
      // the same truth.
      peer_online: isOnlineAt(peer?.last_seen_at, now) ? 1 : 0,
    };
  });
}

/**
 * The conditional-poll token for the chat list: a digest over a strict
 * SUPERSET of everything the payload is derived from. The route answers a
 * poll whose If-None-Match equals this digest with 304 and skips the main
 * SELECT — sound only while every payload input is in here, so the inputs
 * are enumerated against the derivation, not remembered:
 *
 *  - My conversations as the payload's WHERE sees them (hidden excluded)
 *    with their titles, store rows and `updated_at` (the sort key), plus my
 *    member flags and read cursor — pin/mute/archive/favourite/hide and my
 *    own reads all change the payload and all live in this row set.
 *  - Every OTHER member's read cursor (the least-advanced one decides my
 *    ticks) and user row (peer name/avatar for 1:1s). Presence enters
 *    DERIVED — the online flag/count the payload renders, and the
 *    delivered boolean over the head message — never as the raw
 *    `last_seen_at` stamp: every active contact heartbeats every ~20s, and
 *    the raw stamp measured the 304 hit-rate at 0/40 polls with even one
 *    heartbeat between them. Derived flags flip only at real crossings
 *    (window expiry, the seen-past-my-message moment), which is exactly
 *    when the payload would change; the header's "last seen Xm ago" text
 *    recomputes client-side from the last payload's timestamp, so it ages
 *    correctly through 304s without the stamp itself being hashed.
 *  - The live typing set (raw rows: a superset of the payload's
 *    "hasn't sent since" refinement — busting on a heartbeat that the
 *    payload then filters out costs one full load, never a stale row).
 *  - `MAX(messages.updated_at)` across my conversations. Every message
 *    mutation bumps `updated_at` (send/edit/react/pin/delete/view-once),
 *    so new head messages, edited previews, delete-for-everyone tombstones
 *    and unread-count changes all move this stamp.
 *  - `MAX(message_deletions.deleted_at)` for me: a delete-for-me on the
 *    head message changes what heads the row without touching the message.
 *  - The unviewed-story rings, via the same query the enrichment runs.
 *
 * The reader's OWN user row is deliberately absent: my heartbeat rewrites
 * `last_seen_at` every ~20s and changes nothing in my own list — including
 * it would bust the token five times a minute on presence alone.
 *
 * Five bounded queries, none of them the payload's per-row subqueries.
 */
export async function conversationListToken(
  db: RowQuerier,
  meId: string,
  now: number
): Promise<string> {
  const mine = await db.all(
    `SELECT c.id, COALESCE(c.is_group, 0) as is_group, COALESCE(c.title, '') as title,
            COALESCE(c.only_admins_send, 0) as only_admins_send,
            COALESCE(c.store_id, '') as store_id, st.handle as store_handle, st.name as store_name,
            c.updated_at, cm_me.last_read_at,
            COALESCE(cm_me.is_admin, 0) as is_admin, COALESCE(cm_me.is_pinned, 0) as is_pinned,
            COALESCE(cm_me.is_muted, 0) as is_muted, COALESCE(cm_me.is_archived, 0) as is_archived,
            COALESCE(cm_me.is_favorite, 0) as is_favorite, COALESCE(cm_me.is_hidden, 0) as is_hidden
       FROM conversations c
       JOIN conversation_members cm_me ON cm_me.conversation_id = c.id AND cm_me.user_id = ?
       LEFT JOIN stores st ON st.id = COALESCE(c.store_id, '')
      WHERE COALESCE(cm_me.is_hidden, 0) = 0
      ORDER BY c.id ASC`,
    meId
  );
  // Presence enters the token DERIVED, never raw: `online_now` is the same
  // 2-minute-window test the payload renders (peer_online / others_online),
  // computed against this request's clock. A heartbeat that merely refreshes
  // an already-online peer (every ~20s per active contact) leaves every
  // rendered value identical — and with the raw stamp in the digest, ONE
  // such heartbeat between polls measured the 304 hit-rate at 0/40.
  const others = await db.all(
    `SELECT cm.conversation_id, cm.user_id, cm.last_read_at,
            u.username, u.display_name, u.avatar_url,
            (CASE WHEN COALESCE(u.last_seen_at, 0) > ? THEN 1 ELSE 0 END) as online_now
       FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
      WHERE cm.conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id = ?)
        AND cm.user_id != ?
      ORDER BY cm.conversation_id ASC, cm.user_id ASC`,
    now - ONLINE_WINDOW_MS,
    meId,
    meId
  );
  const typing = await db.all(
    `SELECT conversation_id, user_id, COALESCE(mode, 'text') as mode
       FROM typing_state
      WHERE user_id != ? AND expires_at > ?
        AND conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id = ?)
      ORDER BY conversation_id ASC, user_id ASC`,
    meId,
    now,
    meId
  );
  const stamps = await db.get(
    `SELECT
       (SELECT COALESCE(MAX(updated_at), 0) FROM messages
         WHERE conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id = ?)) as msg_stamp,
       (SELECT COALESCE(MAX(deleted_at), 0) FROM message_deletions WHERE user_id = ?) as del_stamp`,
    meId,
    meId
  );
  const isGroup = new Map<string, number>(mine.map((r: any) => [String(r.id), Number(r.is_group || 0)]));
  const dmPeerIds = [
    ...new Set(
      others
        .filter((r: any) => !isGroup.get(String(r.conversation_id)))
        .map((r: any) => String(r.user_id))
    ),
  ];
  const rings = await storyRings(db, dmPeerIds, meId, now);
  // The delivered-tick inputs, derived: per conversation, whether the head
  // message is mine and whether the freshest other-side heartbeat has passed
  // it — the exact booleans the enrichment renders, over the same
  // head-message descent the payload uses (system senders nulled identically).
  // Raw stamps stay out: a heartbeat past my message flips `delivered` once;
  // the hundredth heartbeat after it flips nothing.
  const heads = await db.all(
    `SELECT c.id,
            (SELECT m.created_at FROM messages m
              WHERE m.conversation_id = c.id
              ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) as head_at,
            (SELECT CASE WHEN COALESCE(m.is_system, 0) = 1 THEN NULL ELSE m.sender_id END
               FROM messages m
              WHERE m.conversation_id = c.id
              ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) as head_sender,
            (SELECT MAX(u2.last_seen_at) FROM conversation_members cm2
               JOIN users u2 ON u2.id = cm2.user_id
              WHERE cm2.conversation_id = c.id AND cm2.user_id != ?) as others_seen_max
       FROM conversations c
       JOIN conversation_members cm_me ON cm_me.conversation_id = c.id AND cm_me.user_id = ?
      WHERE COALESCE(cm_me.is_hidden, 0) = 0
      ORDER BY c.id ASC`,
    meId,
    meId
  );
  const onlineByConv = new Map<string, number>();
  for (const r of others) {
    if (Number((r as any).online_now) === 1) {
      const cid = String((r as any).conversation_id);
      onlineByConv.set(cid, (onlineByConv.get(cid) || 0) + 1);
    }
  }
  const presence = heads.map((h: any) => {
    const headAt = h.head_at == null ? null : Number(h.head_at);
    const mineHead = headAt != null && h.head_sender != null && String(h.head_sender) === meId;
    const delivered =
      mineHead && h.others_seen_max != null && Number(h.others_seen_max) >= headAt;
    return [String(h.id), onlineByConv.get(String(h.id)) || 0, mineHead ? 1 : 0, delivered ? 1 : 0];
  });
  const digest = createHash("sha256")
    .update(JSON.stringify([mine, others, typing, stamps, [...rings.entries()].sort(), presence]))
    .digest("hex")
    .slice(0, 32);
  return `"${digest}"`;
}
