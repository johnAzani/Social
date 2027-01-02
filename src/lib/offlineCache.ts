/**
 * Elsku Offline-First Local Cache & Message Outbox
 * Stores feed, stories, conversations, and messages locally so Elsku opens
 * instantly even with zero internet connection (just like WhatsApp).
 */

import { deleteMediaBlob, markMediaUploaded, readMediaBytes } from "./mediaBlobStore";

export function cacheSet<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`elsku_cache_${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function cacheGet<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(`elsku_cache_${key}`);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Whether this device has EVER fetched this key — including a fetch whose
 * answer was empty.
 *
 * `cacheGet` cannot tell "nobody has posted a status in your world" from "this
 * phone has never asked": both read back as the fallback. The difference is
 * what a loading frame may claim. A device that already knows the answer is
 * empty paints that answer instantly — an empty tray — while it refreshes in
 * the background; a device that has never asked paints placeholders, because
 * it genuinely does not know yet. Treating a cached empty list as no cache
 * made every morning-after cold start (statuses expire daily, so empty IS the
 * settled answer for most readers) show grey boxes for the whole round trip.
 */
export function cacheHas(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(`elsku_cache_${key}`) !== null;
  } catch {
    return false;
  }
}

export type OutboxStatus = "pending" | "failed";

export interface QueuedMessage {
  /** Local row id. */
  id: string;
  /** The idempotency key sent to the server; a replay returns the row it wrote. */
  clientId: string;
  conversationId: string;
  content: string;
  replyToId: string | null;
  createdAt: number;
  attempts: number;
  /** 0 = due now; otherwise the earliest ms-epoch a retry may fire. */
  nextAttemptAt: number;
  status: OutboxStatus;
  /** Why a permanent refusal refused. Empty while pending. */
  failedReason: string;
  /**
   * Who queued it. A phone is shared: without this, signing out and letting
   * somebody else sign in would drain YOUR queue through THEIR session — your
   * photo arriving in your friend's chat attributed to them. Empty on rows
   * written before owners were recorded.
   */
  ownerId: string;
  /** True for a disappearing photo or video. */
  viewOnce: boolean;
  /** The blob-store record holding the bytes. Empty for a text-only message. */
  mediaBlobId: string;
  mediaMime: string;
  mediaName: string;
  mediaSize: number;
  /**
   * The asset URL from an acknowledged upload, written the moment the upload
   * lands and BEFORE the send that follows it. A crash in between resumes with
   * the bytes already paid for instead of uploading the same photo twice.
   */
  mediaUrl: string;
}

/** Retrying forever is a battery drain, a rate limit and a lie. */
export const MAX_OUTBOX_ATTEMPTS = 8;
/** Five minutes: past that, waiting longer buys nothing a person wouldn't. */
export const BACKOFF_CAP_MS = 5 * 60_000;

/**
 * How long one queued upload may take before it is called a failure and
 * rescheduled. Generous — a 25MB video on 3G legitimately needs minutes — but
 * not infinite: a hung request would otherwise hold the queue (and its lock)
 * until the tab died, and the person would watch a clock for ever.
 */
export const MEDIA_UPLOAD_TIMEOUT_MS = 3 * 60_000;

/**
 * Exponential backoff with jitter. Pure and injected-random so the maths is
 * unit-testable in node: identical attempt counts must not make every device
 * retry in the same instant (a thundering herd of one person's tabs).
 */
export function backoffMs(attempts: number, rand: () => number = Math.random): number {
  const exp = Math.min(Math.max(attempts, 0), 6);
  const base = 1_000 * 2 ** exp;
  const jitter = Math.floor(rand() * 1_000);
  return Math.min(BACKOFF_CAP_MS, base + jitter);
}

const OUTBOX_KEY = "elsku_offline_outbox";
const OUTBOX_LOCK = "elsku_offline_outbox_lock";
/** Fired on every outbox mutation so open chats re-render their bubbles. */
export const OUTBOX_EVENT = "elsku:outbox";

function newKey(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    /* private mode oddities: fall through */
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Entries written by older builds carry no state-machine fields. Upgrading
 * them on read is what makes crash recovery survive a deploy: a queue written
 * yesterday must still drain today, keyed and all (its old id becomes its key,
 * so even a legacy row can never double-send).
 */
function normalize(raw: unknown): QueuedMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const conversationId = String(r.conversationId || "");
  const content = String(r.content || "");
  const mediaBlobId = String(r.mediaBlobId || "");
  const mediaUrl = String(r.mediaUrl || "");
  // A photo with no caption is a message. The old rule required text, which
  // meant a media-only row read back from an older build was dropped on the
  // floor — content lost by the thing whose job is never to lose it.
  if (!conversationId || (!content && !mediaBlobId && !mediaUrl)) return null;
  const id = String(r.id || newKey("oq"));
  return {
    id,
    clientId: String(r.clientId || `cid_${id}`),
    conversationId,
    content,
    replyToId: r.replyToId ? String(r.replyToId) : null,
    createdAt: Number(r.createdAt || Date.now()),
    attempts: Number(r.attempts || 0),
    nextAttemptAt: Number(r.nextAttemptAt || 0),
    status: r.status === "failed" ? "failed" : "pending",
    failedReason: String(r.failedReason || ""),
    ownerId: String(r.ownerId || ""),
    viewOnce: r.viewOnce === true || r.viewOnce === 1,
    mediaBlobId,
    mediaMime: String(r.mediaMime || ""),
    mediaName: String(r.mediaName || ""),
    mediaSize: Number(r.mediaSize || 0),
    mediaUrl,
  };
}

/**
 * Which of these items this session may send.
 *
 * Pure, so the guard is testable without a browser: an item belongs to the
 * account that queued it, and an item with no recorded owner (written by an
 * older build) still drains, because refusing to send it would strand real
 * content on a device that upgraded mid-queue.
 */
export function drainableItems<T extends { ownerId?: string | null }>(list: T[], currentUserId: string): T[] {
  const me = String(currentUserId || "");
  return (Array.isArray(list) ? list : []).filter((item) => {
    const owner = String(item?.ownerId || "");
    if (!owner) return true;
    return owner === me;
  });
}

export function getOfflineOutbox(): QueuedMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map(normalize).filter((x): x is QueuedMessage => x !== null);
  } catch {
    return [];
  }
}

/** A full phone must be REPORTED, not swallowed: the caller owes the person a sentence. */
function writeOutbox(list: QueuedMessage[]): boolean {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OUTBOX_EVENT));
}

export function queueOfflineMessage(input: {
  conversationId: string;
  content: string;
  replyToId?: string | null;
  ownerId?: string;
  /**
   * The key a send already attempted with this exact payload. The live send
   * path mints one key per attempt and posts with it; when the response dies
   * mid-flight the fallback queue must reuse THAT key — minting a fresh one
   * would let the server write a second copy of a message the first attempt
   * already landed.
   */
  clientId?: string;
  viewOnce?: boolean;
  /**
   * Media, referenced rather than carried: `blobId` for bytes on this phone, or
   * `url` for an asset that already uploaded and whose SEND is what failed.
   * Never inline — a queue in localStorage has room for neither.
   */
  media?: { blobId?: string; url?: string; mime: string; name?: string; size?: number } | null;
}): QueuedMessage | null {
  if (typeof window === "undefined") return null;
  const item: QueuedMessage = {
    id: newKey("oq"),
    clientId: String(input.clientId || "").trim() || newKey("cid"),
    conversationId: input.conversationId,
    content: input.content,
    replyToId: input.replyToId || null,
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    status: "pending",
    failedReason: "",
    ownerId: String(input.ownerId || ""),
    viewOnce: Boolean(input.viewOnce),
    mediaBlobId: String(input.media?.blobId || ""),
    mediaMime: String(input.media?.mime || ""),
    mediaName: String(input.media?.name || ""),
    mediaSize: Number(input.media?.size || 0),
    mediaUrl: String(input.media?.url || ""),
  };
  const list = getOfflineOutbox();
  list.push(item);
  if (!writeOutbox(list)) return null;
  announce();
  return item;
}

/** A failed bubble's way forward: back to pending, due immediately. */
export function retryOutboxItem(id: string): boolean {
  const list = getOfflineOutbox();
  const item = list.find((x) => x.id === id);
  if (!item) return false;
  item.status = "pending";
  item.failedReason = "";
  item.attempts = 0;
  item.nextAttemptAt = 0;
  if (!writeOutbox(list)) return false;
  announce();
  return true;
}

/**
 * The only deletion: the person who wrote it chooses to discard it. Their photo
 * goes with it — bytes kept for a queue item that no longer exists are a leak
 * that no eviction rule is allowed to reclaim.
 */
export function removeOutboxItem(id: string): boolean {
  const list = getOfflineOutbox();
  const doomed = list.find((x) => x.id === id);
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  if (!writeOutbox(next)) return false;
  if (doomed?.mediaBlobId) void deleteMediaBlob(doomed.mediaBlobId);
  announce();
  return true;
}

export interface FlushResult {
  sent: number;
  failed: number;
  pending: number;
  /** A 401 stopped the drain: the queue waits for a person, not a timer. */
  authBlocked: boolean;
  /** The queue could not be persisted afterwards (quota, private mode). */
  storageError: boolean;
}

export const QUEUE_TAB_ID = newKey("tab");
const LOCK_STALE_MS = 45_000;

/**
 * Two tabs flushing at once is how a queue doubles. The lock is advisory and
 * self-expiring, and keyed: the message outbox and the post queue are separate
 * queues that may legitimately drain at the same time, but one queue may never
 * have two drains running.
 */
export function acquireQueueLock(key: string): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const held = JSON.parse(raw) as { tab?: string; at?: number };
      if (held.tab && held.tab !== QUEUE_TAB_ID && Date.now() - Number(held.at || 0) < LOCK_STALE_MS) return false;
    }
    localStorage.setItem(key, JSON.stringify({ tab: QUEUE_TAB_ID, at: Date.now() }));
    return true;
  } catch {
    return true;
  }
}

export function releaseQueueLock(key: string): void {
  try {
    const raw = localStorage.getItem(key);
    if (raw && (JSON.parse(raw) as { tab?: string }).tab === QUEUE_TAB_ID) localStorage.removeItem(key);
  } catch {
    /* nothing to defend */
  }
}

function acquireLock(): boolean {
  return acquireQueueLock(OUTBOX_LOCK);
}

function releaseLock(): void {
  releaseQueueLock(OUTBOX_LOCK);
}

export interface FlushResult {
  sent: number;
  failed: number;
  pending: number;
  /** A 401 stopped the drain: the queue waits for a person, not a timer. */
  authBlocked: boolean;
  /** The queue could not be persisted afterwards (quota, private mode). */
  storageError: boolean;
  /** Items left alone because another account on this device queued them. */
  foreignItems: number;
  /** Bytes this drain pushed up, so a data meter can be honest about it. */
  uploadedBytes: number;
}

/**
 * Drain the outbox.
 *
 * Two stages per item, in this order, because the second depends on the first:
 * upload any bytes the item carries, persist the asset URL the server returned,
 * then send the message that points at it. Persisting between the two is what
 * makes a crash cheap — the commonest failure on a bad link is a request that
 * succeeded while its response died, and without that write the retry would pay
 * for the same photo again on somebody's capped plan.
 *
 * `currentUserId` scopes the drain. Items belonging to a different account on a
 * shared device are kept and counted, never sent: a queue drained through the
 * wrong session attributes your photo to whoever signed in last.
 */
export async function flushOfflineOutbox(currentUserId?: string): Promise<FlushResult> {
  const result: FlushResult = {
    sent: 0,
    failed: 0,
    pending: 0,
    authBlocked: false,
    storageError: false,
    foreignItems: 0,
    uploadedBytes: 0,
  };
  const countPending = (list: QueuedMessage[]) => list.filter((i) => i.status === "pending").length;
  if (typeof window === "undefined") return result;
  const list = getOfflineOutbox();
  if (list.length === 0) return result;
  if (!navigator.onLine) {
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
  if (!acquireLock()) {
    result.pending = countPending(list);
    return result;
  }
  try {
    const now = Date.now();
    const kept: QueuedMessage[] = [];
    for (let i = 0; i < mine.length; i++) {
      const item = mine[i];
      if (item.status !== "pending" || item.nextAttemptAt > now) {
        kept.push(item);
        continue;
      }

      // ── stage one: the bytes ─────────────────────────────────────────────
      if (item.mediaBlobId && !item.mediaUrl) {
        const up = await uploadQueuedBytes(item);
        if (up.kind === "ok") {
          item.mediaUrl = up.url;
          // The upload budget is spent; the send that follows gets its own.
          item.attempts = 0;
          result.uploadedBytes += Number(item.mediaSize || 0);
          void markMediaUploaded(item.mediaBlobId, up.url);
          // Written before the send, so a crash in between resumes instead of
          // repeating. The foreign items go back untouched, in place.
          if (!writeOutbox([...kept, ...mine.slice(i), ...foreign])) result.storageError = true;
        } else if (up.kind === "permanent") {
          // A refusal from the server's own policy (type, size, admin gate).
          // The item is marked with the server's sentence and the BYTES STAY:
          // the person may still Retry after an admin re-enables uploads, or
          // Delete and reclaim the space. Neither choice is ours to make.
          item.status = "failed";
          item.failedReason = up.reason;
          result.failed += 1;
          kept.push(item);
          continue;
        } else if (up.kind === "auth") {
          result.authBlocked = true;
          kept.push(item);
          for (let j = i + 1; j < mine.length; j++) kept.push(mine[j]);
          break;
        } else {
          item.attempts += 1;
          if (item.attempts >= MAX_OUTBOX_ATTEMPTS) {
            item.status = "failed";
            item.failedReason =
              up.status === 429
                ? "Uploads kept being refused as too frequent — try again later."
                : up.status === 0
                  ? "No connection for the upload after every retry."
                  : "The upload kept failing after every retry.";
            result.failed += 1;
          } else {
            item.nextAttemptAt =
              Date.now() + (up.retryAfter > 0 ? Math.min(BACKOFF_CAP_MS, up.retryAfter * 1_000) : backoffMs(item.attempts));
          }
          kept.push(item);
          continue;
        }
      }

      // ── stage two: the message ───────────────────────────────────────────
      try {
        const res = await fetch(`/api/conversations/${item.conversationId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: item.content,
            reply_to_id: item.replyToId,
            client_id: item.clientId,
            ...(item.mediaUrl ? { media_url: item.mediaUrl, media_mime: item.mediaMime } : {}),
            ...(item.mediaUrl && item.viewOnce ? { view_once: true } : {}),
          }),
        });
        if (res.ok) {
          // Ack — including a deduped replay of a send that already landed.
          // Now, and only now, the bytes have served their purpose.
          if (item.mediaBlobId) await deleteMediaBlob(item.mediaBlobId);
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
                ? "Sent too often — the server kept asking us to wait."
                : "The server kept failing after every retry.";
            result.failed += 1;
          } else {
            let wait = backoffMs(item.attempts);
            if (res.status === 429) {
              const ra = Number((await res.json().catch(() => ({})))?.retry_after || 0);
              if (ra > 0) wait = Math.min(BACKOFF_CAP_MS, ra * 1_000);
            }
            item.nextAttemptAt = Date.now() + wait;
          }
          kept.push(item);
          continue;
        }
        // Any other 4xx is permanent: blocked, gone, refused. NEVER deleted —
        // marked failed with the server's own sentence, for the bubble.
        const d = await res.json().catch(() => ({}));
        item.status = "failed";
        item.failedReason = String(d.error || "The server refused this message.");
        result.failed += 1;
        kept.push(item);
      } catch {
        // The link, not the server. Schedule, don't scream.
        item.attempts += 1;
        if (item.attempts >= MAX_OUTBOX_ATTEMPTS) {
          item.status = "failed";
          item.failedReason = "No connection after every retry.";
          result.failed += 1;
        } else {
          item.nextAttemptAt = Date.now() + backoffMs(item.attempts);
        }
        kept.push(item);
      }
    }
    const finalList = [...kept, ...foreign];
    if (!writeOutbox(finalList)) result.storageError = true;
    result.pending = countPending(finalList);
    announce();
    return result;
  } finally {
    releaseLock();
  }
}

type UploadOutcome =
  | { kind: "ok"; url: string }
  /** The server's policy refused these bytes. Retrying cannot change its mind. */
  | { kind: "permanent"; reason: string }
  | { kind: "auth" }
  /** status 0 means the request never completed: a drop, a timeout, a portal. */
  | { kind: "retry"; status: number; retryAfter: number };

/**
 * Push one queued item's bytes up to /api/media/upload.
 *
 * Declared after the flush that calls it (function declarations hoist) so the
 * two stages read in the order they run. Aborts on a timeout rather than
 * waiting for ever: a hung upload would hold the queue and its lock until the
 * tab died. If an aborted upload in fact landed server-side, the asset is
 * unreferenced and the existing media sweep frees it after its grace day — the
 * same policy that already covers a dropped online upload.
 */
async function uploadQueuedBytes(item: QueuedMessage): Promise<UploadOutcome> {
  const read = await readMediaBytes(item.mediaBlobId);
  if (!read.ok) {
    // The browser dropped the payload, or the record is gone. Reported as a
    // permanent failure with the words to fix it — never sent as an empty file.
    return { kind: "permanent", reason: read.reason };
  }
  const fd = new FormData();
  fd.append("file", read.file);
  fd.append("purpose", item.mediaMime.startsWith("audio/") ? "voice" : "chat");
  fd.append("w", String(read.meta.w || 0));
  fd.append("h", String(read.meta.h || 0));
  fd.append("bg", read.meta.bg || "");
  fd.append("lqip", read.meta.lqip || "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), MEDIA_UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch("/api/media/upload", { method: "POST", body: fd, signal: ctrl.signal });
    const data = (await res.json().catch(() => ({}))) as { asset?: { url?: string }; error?: string; retry_after?: number };
    if (res.ok && data.asset?.url) return { kind: "ok", url: String(data.asset.url) };
    if (res.status === 401) return { kind: "auth" };
    if (res.status === 429 || res.status >= 500) {
      return { kind: "retry", status: res.status, retryAfter: Number(data.retry_after || 0) };
    }
    return { kind: "permanent", reason: String(data.error || "The server refused this upload.") };
  } catch {
    return { kind: "retry", status: 0, retryAfter: 0 };
  } finally {
    clearTimeout(timer);
  }
}
