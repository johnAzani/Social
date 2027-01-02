/**
 * Incremental chat sync — the pure half.
 *
 * The messages poll used to re-download the newest 150 messages (full joins,
 * full enrichment) every 3.5 seconds whether anything had happened or not.
 * The server now answers a poll that echoes its watermarks with only three
 * deltas: rows newer than the cursor, rows mutated since the mutation
 * watermark (`updated_at` — edits, reactions, pins, deletes, view-once
 * opens), and tombstone ids for messages this reader deleted-for-themselves
 * since the tombstone cursor. Anything too large to say in one batch comes
 * back `complete: false` and the caller falls back to one full load — the
 * merge below is only ever applied to a complete answer.
 *
 * Two pieces of server maths must hold locally or the deltas would lie:
 *
 *  - Receipts. `status` and `seen_by`/`seen_of` are NOT stored on the row;
 *    the server derives them per request from member read cursors. The
 *    incremental response therefore carries a compact receipt context
 *    (the scalars + one row per member) and `applyReceipts` recomputes the
 *    same derivation over the merged window — least-advanced reader decides
 *    "read", and a member joins the audience only from their `joined_at`.
 *
 *  - The window. A full load is the newest 150 rows, presented oldest →
 *    newest. The merge preserves that shape: changed rows replace in place
 *    (a changed row outside the window is NOT adopted — adopting it would
 *    invent history the window never had), new rows append at the head,
 *    tombstones drop, and the result trims back to the newest 150. Server
 *    rows arrive stripped of `rowid`; the sort by `created_at` is stable,
 *    so rows sharing a millisecond keep the order the server sent.
 */

export interface ReceiptMember {
  user_id: string;
  last_read_at: number | null;
  joined_at: number | null;
}

export interface ReceiptContext {
  max_read_at: number;
  max_seen_at: number;
  members: ReceiptMember[];
}

export type ReceiptFields = {
  status: "sent" | "delivered" | "read";
  seen_by: number;
  seen_of: number;
};

/** The newest window a full load ever sends; the merge holds the same line. */
export const SYNC_WINDOW_SIZE = 150;

/**
 * Fold one complete incremental answer into the window on screen.
 * Pure: same inputs, same window — the maths is unit-testable in node.
 */
export function mergeIncremental<T extends { id: string; created_at: number }>(
  current: T[],
  inc: { messages: T[]; changed: T[]; removed_ids: string[] }
): T[] {
  const fresh = inc.messages || [];
  const changed = inc.changed || [];
  const removedIds = inc.removed_ids || [];
  if (fresh.length === 0 && changed.length === 0 && removedIds.length === 0) return current;

  const removed = new Set(removedIds);
  const byId = new Map<string, T>();
  for (const m of current) {
    if (!removed.has(m.id)) byId.set(m.id, m);
  }
  // A mutation to a row this window does not hold (it scrolled off the newest
  // 150, or sits outside an around-window) is not this poll's to adopt: the
  // next full load frames history correctly on its own terms.
  for (const m of changed) {
    if (byId.has(m.id)) byId.set(m.id, m);
  }
  for (const m of fresh) {
    if (!byId.has(m.id)) byId.set(m.id, m);
  }

  const merged = Array.from(byId.values());
  merged.sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0));
  return merged.length > SYNC_WINDOW_SIZE ? merged.slice(merged.length - SYNC_WINDOW_SIZE) : merged;
}

/**
 * Recompute delivery/read receipts over the whole window from the compact
 * context the incremental response carries — the identical derivation the
 * server applies before enriching a full load, so a tick means the same
 * thing on both paths.
 */
export function applyReceipts<T extends { sender_id?: string; created_at: number }>(
  rows: T[],
  ctx: ReceiptContext | null | undefined
): Array<T & ReceiptFields> {
  if (!ctx) return rows as Array<T & ReceiptFields>;
  const maxReadAt = Number(ctx.max_read_at || 0);
  const maxSeenAt = Number(ctx.max_seen_at || 0);
  const members = Array.isArray(ctx.members) ? ctx.members : [];
  return rows.map((m) => {
    const createdAt = Number(m.created_at || 0);
    const status: ReceiptFields["status"] =
      maxReadAt >= createdAt ? "read" : maxSeenAt >= createdAt ? "delivered" : "sent";
    let seenBy = 0;
    let seenOf = 0;
    for (const cm of members) {
      if (cm.user_id === m.sender_id) continue;
      // The audience is everyone already a member when the message was sent:
      // a link-joiner neither saw nor owes a read on earlier messages.
      if (Number(cm.joined_at || 0) > createdAt) continue;
      seenOf += 1;
      if (Number(cm.last_read_at || 0) >= createdAt) seenBy += 1;
    }
    return { ...m, status, seen_by: seenBy, seen_of: seenOf };
  });
}
