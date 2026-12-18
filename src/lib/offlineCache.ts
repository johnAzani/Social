/**
 * Elsku Offline-First Local Cache & Message Outbox
 * Stores feed, stories, conversations, and messages locally so Elsku opens
 * instantly even with zero internet connection (just like WhatsApp).
 */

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
}

/** Retrying forever is a battery drain, a rate limit and a lie. */
export const MAX_OUTBOX_ATTEMPTS = 8;
/** Five minutes: past that, waiting longer buys nothing a person wouldn't. */
export const BACKOFF_CAP_MS = 5 * 60_000;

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
  if (!conversationId || !content) return null;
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
  };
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
}): QueuedMessage | null {
  if (typeof window === "undefined") return null;
  const item: QueuedMessage = {
    id: newKey("oq"),
    clientId: newKey("cid"),
    conversationId: input.conversationId,
    content: input.content,
    replyToId: input.replyToId || null,
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    status: "pending",
    failedReason: "",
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

/** The only deletion: the person who wrote it chooses to discard it. */
export function removeOutboxItem(id: string): boolean {
  const list = getOfflineOutbox();
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  if (!writeOutbox(next)) return false;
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

const TAB_ID = newKey("tab");
const LOCK_STALE_MS = 45_000;

/** Two tabs flushing at once is how a queue doubles; the lock is advisory and self-expiring. */
function acquireLock(): boolean {
  try {
    const raw = localStorage.getItem(OUTBOX_LOCK);
    if (raw) {
      const held = JSON.parse(raw) as { tab?: string; at?: number };
      if (held.tab && held.tab !== TAB_ID && Date.now() - Number(held.at || 0) < LOCK_STALE_MS) return false;
    }
    localStorage.setItem(OUTBOX_LOCK, JSON.stringify({ tab: TAB_ID, at: Date.now() }));
    return true;
  } catch {
    return true;
  }
}

function releaseLock(): void {
  try {
    const raw = localStorage.getItem(OUTBOX_LOCK);
    if (raw && (JSON.parse(raw) as { tab?: string }).tab === TAB_ID) localStorage.removeItem(OUTBOX_LOCK);
  } catch {
    /* nothing to defend */
  }
}

export async function flushOfflineOutbox(): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, failed: 0, pending: 0, authBlocked: false, storageError: false };
  const countPending = (list: QueuedMessage[]) => list.filter((i) => i.status === "pending").length;
  if (typeof window === "undefined") return result;
  const list = getOfflineOutbox();
  if (list.length === 0) return result;
  if (!navigator.onLine) {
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
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item.status !== "pending" || item.nextAttemptAt > now) {
        kept.push(item);
        continue;
      }
      try {
        const res = await fetch(`/api/conversations/${item.conversationId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: item.content, reply_to_id: item.replyToId, client_id: item.clientId }),
        });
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
          for (let j = i + 1; j < list.length; j++) kept.push(list[j]);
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
    if (!writeOutbox(kept)) result.storageError = true;
    result.pending = countPending(kept);
    announce();
    return result;
  } finally {
    releaseLock();
  }
}
