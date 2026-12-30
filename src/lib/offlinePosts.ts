/**
 * The offline post queue.
 *
 * A message outbox already existed and already did the hard parts properly:
 * idempotency keys, exponential backoff with jitter, an attempt cap, a
 * cross-tab lock, acknowledgement-driven deletion, and a refusal to drop
 * anything in silence. This module is that same machine pointed at
 * `POST /api/posts`, and it borrows the primitives rather than reinventing
 * them — two queues, one policy.
 *
 * What a post carries that a message does not: slides. A queued post can hold
 * up to seven photos, each a blob-store record, and the slides upload in the
 * author's order before the post is published. Publishing a carousel whose
 * third photo failed would be a two-photo lie, so a refusal keeps every byte
 * staged and the whole post queued.
 *
 * Failure behaviour, stated because it is the part that matters:
 *  - a resolved upload URL is persisted onto the queue the moment it lands, so
 *    a crash between "uploaded" and "published" resumes instead of re-uploading
 *    seven photos on somebody's capped plan;
 *  - a permanent refusal (type, size, admin gate, carousel rule) marks the post
 *    failed with the server's own sentence and KEEPS the bytes — the author may
 *    Retry later or Delete;
 *  - a 401 stops the drain entirely: the queue waits for a person, not a timer;
 *  - a publish whose response died is replayed against `client_id`, which the
 *    server answers with the post it already wrote;
 *  - bytes are freed by an ack or by the author's Delete, and by nothing else.
 */

import {
  BACKOFF_CAP_MS,
  MAX_OUTBOX_ATTEMPTS,
  MEDIA_UPLOAD_TIMEOUT_MS,
  acquireQueueLock,
  backoffMs,
  drainableItems,
  releaseQueueLock,
  type OutboxStatus,
} from "./offlineCache";
import { MAX_CAROUSEL_SLIDES } from "./post-media";
import { deleteMediaBlob, markMediaUploaded, readMediaBytes, setMediaRef } from "./mediaBlobStore";

export const OFFLINE_POSTS_KEY = "elsku_offline_posts";
export const OFFLINE_POSTS_LOCK = "elsku_offline_posts_lock";
/** Fired on every mutation so the composer's queued-drafts row re-renders. */
export const OFFLINE_POSTS_EVENT = "elsku:offline-posts";

/**
 * A ceiling on how many posts may wait. An unbounded queue of 25MB videos is a
 * full phone and a drain that takes an hour; a person who hits this is told, and
 * keeps their draft in the sheet rather than losing it to a queue that is full.
 */
export const MAX_QUEUED_POSTS = 12;

export interface QueuedSlide {
  /** Blob-store record holding the bytes; empty once uploaded or never local. */
  blobId: string;
  /** The asset URL — filled by the upload, or already set for a remote slide. */
  url: string;
  mime: string;
  name: string;
  size: number;
  w: number;
  h: number;
  bg: string;
  lqip: string;
}

export interface QueuedPost {
  id: string;
  /** The idempotency key; a replay returns the post the server already wrote. */
  clientId: string;
  /** The account that queued it. A shared phone must not publish as whoever signed in last. */
  ownerId: string;
  content: string;
  postType: string;
  communityId: string | null;
  /** Public posts are opt-in inside hybrid Circles; queued membership posts remain scoped. */
  communityVisibility: "public" | "members";
  /** Tip jar attached to a Circle post, in cents (0 = none). Rides along so a queued post publishes with its tip intact. */
  tipAmountCents: number;
  pollOptions: string[];
  mediaAlt: string;
  slides: QueuedSlide[];
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: OutboxStatus;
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

function normalizeSlide(raw: unknown): QueuedSlide | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const blobId = String(r.blobId || "");
  const url = String(r.url || "");
  if (!blobId && !url) return null;
  return {
    blobId,
    url,
    mime: String(r.mime || ""),
    name: String(r.name || ""),
    size: Number(r.size || 0),
    w: Number(r.w || 0),
    h: Number(r.h || 0),
    bg: String(r.bg || ""),
    lqip: String(r.lqip || ""),
  };
}

/**
 * Rows written by an older build carry no state machine. Upgrading them on read
 * is what makes crash recovery survive a deploy — and a row with nothing to
 * publish (no text, no slides, no poll) is dropped, because keeping it would be
 * a queue that can never drain.
 */
function normalizePost(raw: unknown): QueuedPost | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const content = String(r.content || "");
  const slides = (Array.isArray(r.slides) ? r.slides : [])
    .map(normalizeSlide)
    .filter((x): x is QueuedSlide => x !== null)
    .slice(0, MAX_CAROUSEL_SLIDES);
  const pollOptions = (Array.isArray(r.pollOptions) ? r.pollOptions : []).map((o) => String(o || "")).filter(Boolean).slice(0, 4);
  if (!content && slides.length === 0 && pollOptions.length < 2) return null;
  const id = String(r.id || newKey("pq"));
  return {
    id,
    clientId: String(r.clientId || `pid_${id}`),
    ownerId: String(r.ownerId || ""),
    content,
    postType: String(r.postType || (slides.length ? "image" : "text")),
    communityId: r.communityId ? String(r.communityId) : null,
    communityVisibility: r.communityVisibility === "public" ? "public" : "members",
    tipAmountCents: Math.floor(Number(r.tipAmountCents || 0)) || 0,
    pollOptions,
    mediaAlt: String(r.mediaAlt || ""),
    slides,
    createdAt: Number(r.createdAt || Date.now()),
    attempts: Number(r.attempts || 0),
    nextAttemptAt: Number(r.nextAttemptAt || 0),
    status: r.status === "failed" ? "failed" : "pending",
    failedReason: String(r.failedReason || ""),
  };
}

export function getOfflinePosts(): QueuedPost[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(OFFLINE_POSTS_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizePost).filter((x): x is QueuedPost => x !== null);
  } catch {
    return [];
  }
}

/** A full phone must be REPORTED, not swallowed: the caller owes the person a sentence. */
function writeQueue(list: QueuedPost[]): boolean {
  try {
    localStorage.setItem(OFFLINE_POSTS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function announce(): void {
  try {
    if (typeof window !== "undefined" && typeof Event === "function") {
      window.dispatchEvent(new Event(OFFLINE_POSTS_EVENT));
    }
  } catch {
    /* a notification that cannot fire changes nothing that was stored */
  }
}

export type QueuePostResult = { ok: true; post: QueuedPost } | { ok: false; reason: string };

export function queueOfflinePost(input: {
  content: string;
  postType: string;
  ownerId?: string;
  communityId?: string | null;
  communityVisibility?: "public" | "members";
  tipAmountCents?: number;
  pollOptions?: string[];
  mediaAlt?: string;
  slides?: Array<Partial<QueuedSlide>>;
}): QueuePostResult {
  if (typeof window === "undefined") return { ok: false, reason: "Posts can only be queued in a browser." };
  const slides = (input.slides || [])
    .map(normalizeSlide)
    .filter((x): x is QueuedSlide => x !== null)
    .slice(0, MAX_CAROUSEL_SLIDES);
  const pollOptions = (input.pollOptions || []).map((o) => String(o || "")).filter(Boolean).slice(0, 4);
  const content = String(input.content || "");
  if (!content && slides.length === 0 && pollOptions.length < 2) {
    return { ok: false, reason: "There is nothing to queue — a post needs text, a photo, or a poll." };
  }
  const list = getOfflinePosts();
  if (list.length >= MAX_QUEUED_POSTS) {
    return {
      ok: false,
      reason: `${MAX_QUEUED_POSTS} posts are already waiting to publish. Send one of those first — your draft is still here.`,
    };
  }
  const post: QueuedPost = {
    id: newKey("pq"),
    clientId: newKey("pid"),
    ownerId: String(input.ownerId || ""),
    content,
    postType: String(input.postType || (slides.length ? "image" : "text")),
    communityId: input.communityId ? String(input.communityId) : null,
    communityVisibility: input.communityVisibility === "public" ? "public" : "members",
    tipAmountCents: Math.floor(Number(input.tipAmountCents || 0)) || 0,
    pollOptions,
    mediaAlt: String(input.mediaAlt || ""),
    slides,
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: 0,
    status: "pending",
    failedReason: "",
  };
  // The slides now belong to this queue item: from here on no eviction rule may
  // reclaim them, because they are a post somebody has not published yet.
  for (const slide of slides) {
    if (slide.blobId) void setRef(slide.blobId, post.id);
  }
  if (!writeQueue([...list, post])) {
    return { ok: false, reason: "Phone storage is full — the post couldn't be queued. Your draft is kept here." };
  }
  announce();
  return { ok: true, post };
}

/**
 * Claim stored bytes for a queue item. Best-effort on purpose: if the claim
 * cannot be written the bytes stay reclaimable by the eviction rule, but the
 * queue still holds their id and the drain still reads them — and losing a
 * claim is reported by the drain as a missing photo rather than hidden.
 */
async function setRef(blobId: string, ref: string): Promise<void> {
  try {
    await setMediaRef(blobId, ref);
  } catch {
    /* nothing to defend: the queue is the source of truth for what is pending */
  }
}

/** A failed draft's way forward: back to pending, due immediately. */
export function retryOfflinePost(id: string): boolean {
  const list = getOfflinePosts();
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

/** The only deletion: the author discards their own draft, bytes and all. */
export function removeOfflinePost(id: string): boolean {
  const list = getOfflinePosts();
  const doomed = list.find((x) => x.id === id);
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  if (!writeQueue(next)) return false;
  if (doomed) for (const slide of doomed.slides) if (slide.blobId) void deleteMediaBlob(slide.blobId);
  announce();
  return true;
}

export interface PostFlushResult {
  published: number;
  failed: number;
  pending: number;
  authBlocked: boolean;
  storageError: boolean;
  foreignItems: number;
  uploadedBytes: number;
}

type SlideOutcome =
  | { kind: "ok"; url: string }
  | { kind: "permanent"; reason: string }
  | { kind: "auth" }
  | { kind: "retry"; status: number; retryAfter: number };

/**
 * Upload one slide. Declared after the flush that calls it (declarations hoist)
 * so the two stages read in the order they run, and aborting on a timeout so a
 * hung upload cannot hold the queue and its lock until the tab dies.
 */
async function uploadQueuedSlide(slide: QueuedSlide): Promise<SlideOutcome> {
  const read = await readMediaBytes(slide.blobId);
  if (!read.ok) return { kind: "permanent", reason: read.reason };
  const fd = new FormData();
  fd.append("file", read.file);
  fd.append("purpose", "post");
  fd.append("w", String(slide.w || read.meta.w || 0));
  fd.append("h", String(slide.h || read.meta.h || 0));
  fd.append("bg", slide.bg || read.meta.bg || "");
  fd.append("lqip", slide.lqip || read.meta.lqip || "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), MEDIA_UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch("/api/media/upload", { method: "POST", body: fd, signal: ctrl.signal });
    const data = (await res.json().catch(() => ({}))) as { asset?: { url?: string; mimeType?: string }; error?: string; retry_after?: number };
    if (res.ok && data.asset?.url) {
      slide.mime = String(data.asset?.mimeType || slide.mime);
      return { kind: "ok", url: String(data.asset.url) };
    }
    if (res.status === 401) return { kind: "auth" };
    if (res.status === 429 || res.status >= 500) return { kind: "retry", status: res.status, retryAfter: Number(data.retry_after || 0) };
    return { kind: "permanent", reason: String(data.error || "The server refused this photo.") };
  } catch {
    return { kind: "retry", status: 0, retryAfter: 0 };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Drain the post queue: slides up in order, then one publish carrying all of
 * them. `currentUserId` scopes the drain — a post queued by one member is never
 * published through another member's session on a shared phone.
 */
export async function flushOfflinePosts(currentUserId?: string): Promise<PostFlushResult> {
  const result: PostFlushResult = {
    published: 0,
    failed: 0,
    pending: 0,
    authBlocked: false,
    storageError: false,
    foreignItems: 0,
    uploadedBytes: 0,
  };
  const countPending = (list: QueuedPost[]) => list.filter((i) => i.status === "pending").length;
  if (typeof window === "undefined") return result;
  const list = getOfflinePosts();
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
  if (!acquireQueueLock(OFFLINE_POSTS_LOCK)) {
    result.pending = countPending(list);
    return result;
  }
  try {
    const now = Date.now();
    const kept: QueuedPost[] = [];
    for (let i = 0; i < mine.length; i++) {
      const item = mine[i];
      if (item.status !== "pending" || item.nextAttemptAt > now) {
        kept.push(item);
        continue;
      }

      // ── stage one: every slide, in the author's order ────────────────────
      let blocked: "auth" | "retry" | "permanent" | null = null;
      let blockReason = "";
      for (let s = 0; s < item.slides.length; s++) {
        const slide = item.slides[s];
        if (!slide.blobId || slide.url) continue;
        const up = await uploadQueuedSlide(slide);
        if (up.kind === "ok") {
          slide.url = up.url;
          result.uploadedBytes += Number(slide.size || 0);
          void markMediaUploaded(slide.blobId, up.url);
          // Persisted the moment it lands: a crash after slide four of seven
          // resumes at slide five instead of paying for all seven again.
          if (!writeQueue([...kept, ...mine.slice(i), ...foreign])) result.storageError = true;
          continue;
        }
        if (up.kind === "permanent") {
          blocked = "permanent";
          blockReason = item.slides.length > 1 ? `Photo ${s + 1}: ${up.reason}` : up.reason;
        } else if (up.kind === "auth") {
          blocked = "auth";
        } else {
          blocked = "retry";
          blockReason =
            up.status === 429
              ? "Uploads kept being refused as too frequent — try again later."
              : up.status === 0
                ? "No connection for the upload."
                : "The upload kept failing.";
          item.attempts += 1;
          item.nextAttemptAt =
            Date.now() + (up.retryAfter > 0 ? Math.min(BACKOFF_CAP_MS, up.retryAfter * 1_000) : backoffMs(item.attempts));
        }
        break;
      }
      if (blocked === "auth") {
        result.authBlocked = true;
        kept.push(item);
        for (let j = i + 1; j < mine.length; j++) kept.push(mine[j]);
        break;
      }
      if (blocked === "permanent") {
        item.status = "failed";
        item.failedReason = blockReason;
        result.failed += 1;
        kept.push(item);
        continue;
      }
      if (blocked === "retry") {
        if (item.attempts >= MAX_OUTBOX_ATTEMPTS) {
          item.status = "failed";
          item.failedReason = `${blockReason} Nothing was published, and every photo is still on this phone.`;
          result.failed += 1;
        }
        kept.push(item);
        continue;
      }

      // ── stage two: publish ───────────────────────────────────────────────
      const urls = item.slides.map((s) => s.url).filter(Boolean);
      try {
        const res = await fetch("/api/posts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: item.content,
            post_type: item.postType,
            media_url: urls[0] || "",
            media_mime: item.slides[0]?.mime || "",
            media_urls: urls,
            media_alt: item.mediaAlt,
            community_id: item.communityId,
            community_visibility: item.communityVisibility,
            tip_amount_cents: item.tipAmountCents || 0,
            poll_options: item.pollOptions,
            client_id: item.clientId,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string; retry_after?: number; deduped?: boolean };
        if (res.ok) {
          // Ack — including a deduped replay of a publish that already landed.
          // Only now are the bytes free to go.
          for (const slide of item.slides) if (slide.blobId) await deleteMediaBlob(slide.blobId);
          result.published += 1;
          continue;
        }
        if (res.status === 401) {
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
                ? "Posting too fast — the server kept asking us to wait. Nothing was published; the photos are still here."
                : "The server kept failing after every retry. Nothing was published; the photos are still here.";
            result.failed += 1;
          } else {
            const ra = Number(data.retry_after || 0);
            item.nextAttemptAt = Date.now() + (ra > 0 ? Math.min(BACKOFF_CAP_MS, ra * 1_000) : backoffMs(item.attempts));
          }
          kept.push(item);
          continue;
        }
        item.status = "failed";
        item.failedReason = String(data.error || "The server refused this post.");
        result.failed += 1;
        kept.push(item);
      } catch {
        item.attempts += 1;
        if (item.attempts >= MAX_OUTBOX_ATTEMPTS) {
          item.status = "failed";
          item.failedReason = "No connection after every retry. Nothing was published; the photos are still here.";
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
    releaseQueueLock(OFFLINE_POSTS_LOCK);
  }
}
