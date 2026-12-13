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

export interface QueuedMessage {
  id: string;
  conversationId: string;
  content: string;
  replyToId: string | null;
  createdAt: number;
}

const OUTBOX_KEY = "elsku_offline_outbox";

export function queueOfflineMessage(msg: QueuedMessage): void {
  if (typeof window === "undefined") return;
  const list = getOfflineOutbox();
  list.push(msg);
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
  } catch {
    // Ignore
  }
}

export function getOfflineOutbox(): QueuedMessage[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]") as QueuedMessage[];
  } catch {
    return [];
  }
}

export async function flushOfflineOutbox(): Promise<number> {
  if (typeof window === "undefined" || !navigator.onLine) return 0;
  const list = getOfflineOutbox();
  if (list.length === 0) return 0;

  const remaining: QueuedMessage[] = [];
  let sentCount = 0;

  for (const item of list) {
    try {
      const res = await fetch(`/api/conversations/${item.conversationId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: item.content, reply_to_id: item.replyToId }),
      });
      if (res.ok) {
        sentCount++;
      } else if (res.status >= 500) {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore
  }
  return sentCount;
}
