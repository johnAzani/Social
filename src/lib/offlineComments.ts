/**
 * The offline comment queue.
 *
 * Two surfaces already queue properly — chat messages (`offlineCache`) and
 * posts (`offlinePosts`) — with idempotency keys, backoff, an attempt cap, a
 * cross-tab lock and a refusal to drop anything in silence. Comments were the
 * third surface and the odd one out: the sheet minted a stable `client_id`
 * per draft (so a retry after a lost response deduped server-side) but kept
 * the words only in component state. Close the sheet on a bad connection and
 * the comment was gone; the key died with the ref that held it.
 *
 * This module is the same machine pointed at `POST /api/posts/:id/comments`,
 * borrowing the primitives rather than reinventing them — three queues, one
 * policy. A comment carries no bytes, so there is no upload stage: queue,
 * then one POST carrying the key.
 *
 * Failure behaviour, stated because it is the part that matters:
 *  - a caller that already attempted the send (and lost the response) passes
 *    the key it attempted with, so the drained retry replays against the row
 *    the server already wrote instead of posting a second comment;
 *  - a permanent refusal (post gone, comments closed, no longer a Circle
 *    member) marks the comment failed with the server's own sentence and
 *    KEEPS the words — the author may Retry or Delete;
 *  - a 401 stops the drain entirely: the queue waits for a person, not a timer;
 *  - items are removed only by an acknowledgement or by their author.
 */

import {
  BACKOFF_CAP_MS,
  MAX_OUTBOX_ATTEMPTS,
  acquireQueueLock,
  backoffMs,
  drainableItems,
  releaseQueueLock,
  type OutboxStatus,
} from "./offlineCache";

export const OFFLINE_COMMENTS_KEY = "elsku_offline_comments";
export const OFFLINE_COMMENTS_LOCK = "elsku_offline_comments_lock";
/** Fired on every mutation so an open comments sheet re-renders its waiting rows. */
export const OFFLINE_COMMENTS_EVENT = "elsku:offline-comments";

/**
 * A ceiling on how many comments may wait. Comments are tiny, but an unbounded
 * queue is still a drain that never ends and a sheet full of ghosts; a person
 * who hits this keeps their draft in the sheet rather than losing it.
 */
export const MAX_QUEUED_COMMENTS = 20;

/** One comment waiting for a connection. Text only — a comment never carries bytes. */
export interface QueuedComment {
  id: string;
  /** The idempotency key; a replay returns the comment the server already wrote. */
  clientId: string;
  /** The account that queued it. A shared phone must not post as whoever signed in last. */
  ownerId: string;
  postId: string;
  parentId: string | null;
  content: string;
  createdAt: number;
  attempts: number;
  /** 0 = due now; otherwise the earliest ms-epoch a retry may fire. */
  nextAttemptAt: number;
  status: OutboxStatus;
  /** Why a permanent refusal refused. Empty while pending. */
  failedReason: string;
}

function newKey(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    /* private-mode oddities: fall through */
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Rows written by an older build carry no state machine. Upgrading them on
 * read is what makes crash recovery survive a deploy — the old row id becomes
 * its idempotency key, so even a legacy row can never double-post — and a row
 * with nowhere to post or nothing to say is dropped, because keeping it would
 * be a queue that can never drain.
 */
export function normalizeQueuedComment(raw: unknown): QueuedComment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const postId = String(r.postId || "");
  const content = String(r.content || "");
  if (!postId || !content) return null;
  const id = String(r.id || newKey("oqc"));
  return {
    id,
    clientId: String(r.clientId || `cid_${id}`),
    ownerId: String(r.ownerId || ""),
    postId,
    parentId: r.parentId ? String(r.parentId) : null,
    content,
    createdAt: Number(r.createdAt || Date.now()),
    attempts: Number(r.attempts || 0),
    nextAttemptAt: Number(r.nextAttemptAt || 0),
    status: r.status === "failed" ? "failed" : "pending",
    failedReason: String(r.failedReason || ""),
  };
}

export function getOfflineComments(): QueuedComment[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(OFFLINE_COMMENTS_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeQueuedComment).filter((x): x is QueuedComment => x !== null);
  } catch {
    return [];
  }
}

/** A full phone must be REPORTED, not swallowed: the caller owes the person a sentence. */
function writeQueue(list: QueuedComment[]): boolean {
  try {
    localStorage.setItem(OFFLINE_COMMENTS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function announce(): void {
  try {
    if (typeof window !== "undefined" && typeof Event === "function") {
      window.dispatchEvent(new Event(OFFLINE_COMMENTS_EVENT));
    }
  } catch {
    /* a notification that cannot fire changes nothing that was stored */
  }
}

export type QueueCommentResult = { ok: true; comment: QueuedComment } | { ok: false; reason: string };

export function queueOfflineComment(input: {
  postId: string;
  parentId?: string | null;
  content: string;
  ownerId?: string;
  /**
   * The key a failed live attempt already used. The sheet mints one key per
   * draft and reuses it across retries; when the connection dies mid-send the
   * words land here carrying that same key, so if the server did write the
   * comment the drain's replay is answered with the existing row.
   */
  clientId?: string;
}): QueueCommentResult {
  if (typeof window === "undefined") return { ok: false, reason: "Comments can only be queued in a browser." };
  const postId = String(input.postId || "");
  const content = String(input.content || "");
  if (!postId || !content) {
    return { ok: false, reason: "There is nothing to queue — a comment needs words and a post." };
  }
  const list = getOfflineComments();
  if (list.length >= MAX_QUEUED_COMMENTS) {
    return {
      ok: false,
      reason: `${MAX_QUEUED_COMMENTS} comments are already waiting to post. Let a few of those through first — your words are still here.`,
    };
  }
  const comment: QueuedComment = {
    id: newKey("oqc"),
    clientId: String(input.clientId || "").trim() || newKey("cid"),
    ownerId: String(input.ownerId || ""),
    postId,
    parentId: input.parentId ? String(input.parentId) : null,
    content,
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    status: "pending",
    failedReason: "",
  };
  if (!writeQueue([...list, comment])) {
    return { ok: false, reason: "Phone storage is full — the comment couldn't be queued. Your draft is kept here." };
  }
  announce();
  return { ok: true, comment };
}

/** A failed comment's way forward: back to pending, due immediately. */
export function retryOfflineComment(id: string): boolean {
  const list = getOfflineComments();
  const item = list.find((x) => x.id === id);
  if (!item) return false;
  item.status = "pending";
  item.failedReason = "";
  item.attempts = 0;
  item.nextAttemptAt = 0;
  if (!writeQueue(list)) return false;
  announce();
  return true;
}

/** The only deletion: the author discards their own queued words. */
export function removeOfflineComment(id: string): boolean {
  const list = getOfflineComments();
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  if (!writeQueue(next)) return false;
  announce();
  return true;
}

export interface CommentFlushResult {
  sent: number;
  failed: number;
  pending: number;
  authBlocked: boolean;
  storageError: boolean;
  /** Items left alone because another account on this device queued them. */
  foreignItems: number;
}

/**
 * Drain the comment queue. `currentUserId` scopes the drain — a comment queued
 * by one member is never posted through another member's session on a shared
 * phone. Items send in queue order, so a thread reads the way it was written.
 */
export async function flushOfflineComments(currentUserId?: string): Promise<CommentFlushResult> {
  const result: CommentFlushResult = {
    sent: 0,
    failed: 0,
    pending: 0,
    authBlocked: false,
    storageError: false,
    foreignItems: 0,
  };
  const countPending = (list: QueuedComment[]) => list.filter((i) => i.status === "pending").length;
  if (typeof window === "undefined") return result;
  const list = getOfflineComments();
  if (list.length === 0) return result;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    result.pending = countPending(list);
    return result;
  }
  const mine = drainableItems(list, String(currentUserId || ""));
  const foreign = list.filter((item) => !mine.includes(item));
  result.foreignItems = foreign.length;
  if (mine.length === 0) {
    result.pending = countPending(list);
    return result;
  }
  if (!acquireQueueLock(OFFLINE_COMMENTS_LOCK)) {
    result.pending = countPending(list);
    return result;
  }
  try {
    const now = Date.now();
    const kept: QueuedComment[] = [];
    for (let i = 0; i < mine.length; i++) {
      const item = mine[i];
      if (item.status !== "pending" || item.nextAttemptAt > now) {
        kept.push(item);
        continue;
      }
      try {
        const res = await fetch(`/api/posts/${item.postId}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: item.content,
            parent_id: item.parentId,
            client_id: item.clientId,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; retry_after?: number };
        if (res.ok) {
          // Ack — including a deduped replay of a send that already landed.
          result.sent += 1;
          continue;
        }
        if (res.status === 401) {
          // Session expired while offline: every further item fails the same
          // way, and retrying cannot fix it. Stop, keep everything, say so.
          result.authBlocked = true;
          kept.push(item);
          for (let j = i + 1; j < mine.length; j++) kept.push(mine[j]);
          break;
        }
        if (res.status === 429 || res.status >= 500) {
          item.attempts += 1;
          if (item.attempts >= MAX_OUTBOX_ATTEMPTS) {
            item.status = "failed";
            item.failedReason =
              res.status === 429
                ? "Commenting too fast — the server kept asking us to wait. Your words are still here."
                : "The server kept failing after every retry. Your words are still here.";
            result.failed += 1;
          } else {
            const ra = Number(data.retry_after || 0);
            item.nextAttemptAt = Date.now() + (ra > 0 ? Math.min(BACKOFF_CAP_MS, ra * 1_000) : backoffMs(item.attempts));
          }
          kept.push(item);
          continue;
        }
        // Any other 4xx is permanent: the post is gone, comments closed, the
        // Circle no longer has this author in it. NEVER deleted — marked
        // failed with the server's own sentence, for the sheet to quote.
        item.status = "failed";
        item.failedReason = String(data.error || "The server refused this comment.");
        result.failed += 1;
        kept.push(item);
      } catch {
        // The link, not the server. Schedule, don't scream.
        item.attempts += 1;
        if (item.attempts >= MAX_OUTBOX_ATTEMPTS) {
          item.status = "failed";
          item.failedReason = "No connection after every retry. Your words are still here.";
          result.failed += 1;
        } else {
          item.nextAttemptAt = Date.now() + backoffMs(item.attempts);
        }
        kept.push(item);
      }
    }
    const finalList = [...kept, ...foreign];
    if (!writeQueue(finalList)) result.storageError = true;
    result.pending = countPending(finalList);
    announce();
    return result;
  } finally {
    releaseQueueLock(OFFLINE_COMMENTS_LOCK);
  }
}
