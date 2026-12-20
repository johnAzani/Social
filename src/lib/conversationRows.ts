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
import { isOnlineAt } from "@/lib/presence";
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
  const rings = new Map<string, number>();
  const peerIds = [...new Set([...peers.values()].map((p) => p.id))];
  if (peerIds.length > 0) {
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
  }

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
