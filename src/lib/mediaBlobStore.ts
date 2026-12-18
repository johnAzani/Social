/**
 * The offline media blob store: a place on the phone for the bytes.
 *
 * Elsku's outbox could already carry text offline. It could not carry a photo,
 * because a photo is not a string — it is four megabytes that lived in a React
 * state object and died with the tab. Refusing out loud ("photos can't queue
 * yet") was honest, but honesty is the floor, not the feature: a picture taken
 * in a tunnel should still be there on the train.
 *
 * localStorage holds kilobytes and throws when full. IndexedDB holds hundreds of
 * megabytes, survives a refresh, a browser restart and a device reboot, and
 * stores a `Blob` without copying it. That is what this is.
 *
 * The rules this module is built to keep:
 *
 *  - NEVER LOSE A BYTE IN SILENCE. Every failure returns a sentence and a
 *    category; nothing is swallowed. A store that cannot be opened says so, so
 *    the caller can keep the draft and tell the person why.
 *  - NEVER FREE SOMEBODY'S PENDING PHOTO. Eviction under pressure only ever
 *    touches orphans — bytes no queued item references. Bytes with an owner are
 *    the owner's to delete.
 *  - REFUSE EARLY. The server's own size and type caps are applied before a
 *    write, so a phone is never filled with a byte destined for a 400.
 *  - DETECT A BROWSER THAT DROPPED THE PAYLOAD. Safari and Chrome reclaim blob
 *    data under storage pressure and leave the record behind. A record whose
 *    payload is missing, or whose size no longer matches, is reported `gone` —
 *    because uploading it would send an empty message and call it sent.
 *  - RESUME, DON'T REPEAT. Once an upload is acknowledged the asset URL is
 *    written back onto the record, so a crash between "uploaded" and "sent"
 *    resumes instead of paying for the same bytes twice on a capped plan.
 */

import { mediaKindForMime, sizeRefusal, type MediaKind } from "./media-limits";

export const MEDIA_DB_NAME = "elsku_media";
export const MEDIA_DB_VERSION = 1;
export const MEDIA_STORE_NAME = "blobs";

/**
 * How much of the origin's quota this store may take. Half, because the origin
 * also holds caches, the database and whatever the browser keeps for itself —
 * and because a store that fills the quota gets the whole origin evicted, which
 * would take the feed cache and the service worker with it.
 */
export const STORE_SHARE_OF_QUOTA = 0.5;

/** An absolute ceiling above the share, for devices that report a huge quota. */
export const STORE_HARD_CAP_BYTES = 200 * 1024 * 1024;

/** Fired on every mutation so a storage meter or a queue can re-render. */
export const MEDIA_STORE_EVENT = "elsku:media-store";

/**
 * The ref written when bytes are stored a moment before the queue row that will
 * own them exists. Without it there is a window — small, but real, and wider on
 * a slow phone — in which the bytes are an orphan: another tab draining under
 * storage pressure could legally reclaim a photo that is about to be queued.
 */
export const PENDING_CLAIM = "pending";

/**
 * How long a pending claim may stay unclaimed before it is treated as the
 * wreckage of a crash between "stored" and "queued" and becomes reclaimable.
 * An hour: far longer than any queue write takes, short enough that a tab
 * killed mid-claim does not strand megabytes for good.
 */
export const STALE_CLAIM_MS = 60 * 60_000;

export type MediaStoreFailure = "unavailable" | "unsupported" | "too-large" | "quota" | "gone" | "error";

export interface StoredMediaMeta {
  id: string;
  mime: string;
  name: string;
  size: number;
  kind: MediaKind;
  /** The upload purpose sent to /api/media/upload: post, chat, voice, … */
  purpose: string;
  w: number;
  h: number;
  bg: string;
  lqip: string;
  createdAt: number;
  /** The account that queued it. Bytes are not the next person's to send. */
  ownerId: string;
  /** The queue item that needs these bytes. Empty means orphan: reclaimable. */
  ref: string;
  /** The asset URL from an acknowledged upload; empty until then. */
  uploadedUrl: string;
}

interface StoredMediaRecord extends StoredMediaMeta {
  /** A Blob where the platform can clone one; raw bytes where it cannot. */
  payload: Blob | Uint8Array | null;
}

export interface MediaStoreRefusal {
  ok: false;
  failure: MediaStoreFailure;
  reason: string;
  /** Free bytes on the device, when the browser will say. -1 when unknown. */
  freeBytes: number;
}

export interface MediaStoreSaved {
  ok: true;
  id: string;
  size: number;
  freeBytes: number;
}

export type MediaStoreResult = MediaStoreRefusal | MediaStoreSaved;

export interface MediaBytesRead {
  ok: true;
  /** Bytes wrapped as the File the upload form wants: name and mime intact. */
  file: File;
  meta: StoredMediaMeta;
}

export interface MediaBytesGone {
  ok: false;
  failure: MediaStoreFailure;
  reason: string;
}

export type MediaBytesResult = MediaBytesRead | MediaBytesGone;

function newBlobId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `blb_${crypto.randomUUID()}`;
    }
  } catch {
    /* private-mode oddities: fall through */
  }
  return `blb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Can this browser keep bytes at all? Askable before the person is promised. */
export function blobStoreAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

const refuse = (failure: MediaStoreFailure, reason: string, freeBytes = -1): MediaStoreRefusal => ({
  ok: false,
  failure,
  reason,
  freeBytes,
});

let dbPromise: Promise<IDBDatabase | null> | null = null;
let persistPromise: Promise<void> | null = null;
let persisted = false;

/**
 * Ask the browser to keep this origin out of best-effort eviction. It can say
 * no, and often does; the answer is recorded rather than assumed, because
 * "your photos are safe" and "your photos are probably safe" are different
 * promises and only one of them is honest.
 */
function requestPersistentStorage(): Promise<void> {
  // Cached as a promise, not a flag: whoever reports persistence must be able
  // to await the answer that is already in flight instead of reading a stale no.
  if (!persistPromise) {
    persistPromise = (async () => {
      try {
        const nav =
          typeof navigator !== "undefined"
            ? (navigator as unknown as { storage?: { persist?: () => Promise<boolean> } })
            : undefined;
        persisted = nav?.storage?.persist ? Boolean(await nav.storage.persist()) : false;
      } catch {
        persisted = false;
      }
    })();
  }
  return persistPromise;
}

export function openMediaDb(): Promise<IDBDatabase | null> {
  if (!blobStoreAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
        const os = db.createObjectStore(MEDIA_STORE_NAME, { keyPath: "id" });
        // Oldest-first eviction and a storage meter both read in this order.
        os.createIndex("by_created", "createdAt", { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // A connection killed by the browser (version change, eviction) must not
      // leave a dead handle cached: drop it so the next call reopens.
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      void requestPersistentStorage();
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

/**
 * Close the cached connection. Used on sign-out and by tests that reopen.
 * The persistence answer is reset with it: it belongs to a connection, and a
 * browser that reclaimed best-effort storage must be asked again rather than
 * trusted on a stale yes.
 */
export function closeMediaDb(): void {
  const p = dbPromise;
  dbPromise = null;
  persistPromise = null;
  persisted = false;
  if (p) void p.then((db) => db?.close()).catch(() => undefined);
}

function txResult<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => resolve();
    tx.onerror = () => resolve();
  });
}

function stripPayload(rec: StoredMediaRecord): StoredMediaMeta {
  const { payload: _payload, ...meta } = rec;
  void _payload;
  return meta;
}

async function allRecords(db: IDBDatabase): Promise<StoredMediaRecord[]> {
  const tx = db.transaction(MEDIA_STORE_NAME, "readonly");
  const rows = (await txResult(tx.objectStore(MEDIA_STORE_NAME).getAll())) as unknown as StoredMediaRecord[];
  await txDone(tx);
  return Array.isArray(rows) ? rows : [];
}

/** Bytes this store is holding, and how many records they are in. */
async function ownedBytes(db: IDBDatabase): Promise<{ bytes: number; count: number }> {
  const rows = await allRecords(db);
  let bytes = 0;
  for (const r of rows) bytes += Number(r.size) || 0;
  return { bytes, count: rows.length };
}

async function estimateStorage(): Promise<{ usage: number; quota: number; freeBytes: number } | null> {
  try {
    const nav = typeof navigator !== "undefined" ? (navigator as unknown as { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } }) : undefined;
    if (!nav?.storage?.estimate) return null;
    const est = await nav.storage.estimate();
    const usage = Number(est?.usage || 0);
    const quota = Number(est?.quota || 0);
    if (!(quota > 0)) return null;
    return { usage, quota, freeBytes: Math.max(0, quota - usage) };
  } catch {
    return null;
  }
}

/** How many bytes this store may hold on this device, right now. */
async function budgetBytes(): Promise<number> {
  const est = await estimateStorage();
  const share = est ? est.quota * STORE_SHARE_OF_QUOTA : STORE_HARD_CAP_BYTES;
  return Math.max(0, Math.min(STORE_HARD_CAP_BYTES, share));
}

/**
 * Free orphans — bytes no queue item references — oldest first, until `needed`
 * more bytes fit inside the budget. Referenced bytes are never touched: freeing
 * a pending photo to make room for a new one is losing content in silence.
 */
export async function evictOrphanMedia(neededBytes = 0): Promise<{ freedBytes: number; freedCount: number }> {
  const freed = { freedBytes: 0, freedCount: 0 };
  const db = await openMediaDb();
  if (!db) return freed;
  try {
    const rows = await allRecords(db);
    let owned = rows.reduce((n, r) => n + (Number(r.size) || 0), 0);
    const budget = await budgetBytes();
    const cutoff = Date.now() - STALE_CLAIM_MS;
    const orphans = rows
      .filter((r) => !r.ref || (r.ref === PENDING_CLAIM && (Number(r.createdAt) || 0) < cutoff))
      .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
    for (const orphan of orphans) {
      if (owned + neededBytes <= budget) break;
      const tx = db.transaction(MEDIA_STORE_NAME, "readwrite");
      tx.objectStore(MEDIA_STORE_NAME).delete(orphan.id);
      await txDone(tx);
      owned -= Number(orphan.size) || 0;
      freed.freedBytes += Number(orphan.size) || 0;
      freed.freedCount += 1;
      revokeMediaObjectUrl(orphan.id);
    }
    if (freed.freedCount > 0) announce();
  } catch {
    /* an eviction that cannot run must not block the write that asked for it */
  }
  return freed;
}

/**
 * Keep bytes on the device. Returns the record id, or a refusal with a reason a
 * person can act on — never a throw, and never a silent no.
 */
export async function storeMediaBlob(input: {
  blob: Blob | File | { size: number; type?: string };
  mime: string;
  name?: string;
  purpose?: string;
  w?: number;
  h?: number;
  bg?: string;
  lqip?: string;
  ownerId?: string;
  ref?: string;
  createdAt?: number;
}): Promise<MediaStoreResult> {
  const mime = String(input.mime || input.blob?.type || "");
  const size = Number(input.blob?.size || 0);
  const kind = mediaKindForMime(mime);

  // The server's own verdict, applied before a byte is written: an unsupported
  // type or an over-cap photo is refused here, cheaply, instead of after a day
  // on the device and a minute of upload.
  const refusal = sizeRefusal(mime, size);
  if (refusal) {
    const failure: MediaStoreFailure = kind === null ? "unsupported" : "too-large";
    return refuse(failure, refusal);
  }
  if (!kind) return refuse("unsupported", `Unsupported file type: ${mime || "unknown"}`);

  if (!blobStoreAvailable()) {
    return refuse(
      "unavailable",
      "This browser won't let Elsku keep photos on the device — private browsing and some settings turn off local storage. Send it while you have a connection."
    );
  }
  const db = await openMediaDb();
  if (!db) {
    return refuse("unavailable", "This device's local storage could not be opened, so the photo can't be kept offline.");
  }

  const est = await estimateStorage();
  const freeBytes = est ? est.freeBytes : -1;
  const budget = est ? Math.min(STORE_HARD_CAP_BYTES, est.quota * STORE_SHARE_OF_QUOTA) : STORE_HARD_CAP_BYTES;
  const owned = await ownedBytes(db);

  // Room to spare? No: free what is already nobody's, then look again.
  if (owned.bytes + size > budget || (est !== null && size > est.freeBytes)) {
    await evictOrphanMedia(size);
    const ownedAfter = await ownedBytes(db);
    const estAfter = await estimateStorage();
    const budgetAfter = estAfter ? Math.min(STORE_HARD_CAP_BYTES, estAfter.quota * STORE_SHARE_OF_QUOTA) : STORE_HARD_CAP_BYTES;
    if (ownedAfter.bytes + size > budgetAfter || (estAfter !== null && size > estAfter.freeBytes)) {
      const mb = (n: number) => (n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0);
      return refuse(
        "quota",
        estAfter
          ? `Not enough phone storage to keep this offline — ${mb(Math.max(0, estAfter.freeBytes))}MB free and this is ${mb(size)}MB. Delete something, or send it while you're connected.`
          : "Not enough phone storage to keep this offline. Free some space, or send it while you're connected.",
        estAfter ? estAfter.freeBytes : -1
      );
    }
  }

  const payload: Blob | Uint8Array =
    typeof Blob !== "undefined" && input.blob instanceof Blob
      ? input.blob
      : new Uint8Array(await (input.blob as Blob).arrayBuffer().catch(() => new ArrayBuffer(0)));

  const record: StoredMediaRecord = {
    id: newBlobId(),
    mime,
    name: String(input.name || `media-${Date.now()}`),
    size,
    kind,
    purpose: String(input.purpose || ""),
    w: Math.min(20000, Math.max(0, Math.round(Number(input.w) || 0))),
    h: Math.min(20000, Math.max(0, Math.round(Number(input.h) || 0))),
    bg: String(input.bg || "").slice(0, 8),
    lqip: String(input.lqip || "").slice(0, 4096),
    createdAt: Number(input.createdAt) || Date.now(),
    ownerId: String(input.ownerId || ""),
    ref: String(input.ref || ""),
    uploadedUrl: "",
    payload,
  };

  const write = async (rec: StoredMediaRecord): Promise<DOMException | null> => {
    const tx = db.transaction(MEDIA_STORE_NAME, "readwrite");
    let failure: DOMException | null = null;
    tx.objectStore(MEDIA_STORE_NAME).put(rec as unknown as Record<string, unknown>);
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        failure = tx.error;
        resolve();
      };
      tx.onabort = () => {
        failure = tx.error;
        resolve();
      };
    });
    return failure;
  };

  const isQuota = (e: DOMException | null): boolean =>
    Boolean(e) && (e!.name === "QuotaExceededError" || /quota/i.test(String(e!.name || "")));

  let err = await write(record);
  if (isQuota(err)) {
    // The browser's own verdict, which no estimate can be trusted to predict.
    // Free orphans once and try again; if it still refuses, the person is told.
    await evictOrphanMedia(size);
    err = await write(record);
  }
  if (err) {
    const name = String(err.name || "");
    if (isQuota(err)) {
      return refuse("quota", "Your phone's storage is full — Elsku can't keep this offline. Free some space and try again.", freeBytes);
    }
    return refuse("error", `The photo couldn't be saved on this device (${name || "storage error"}).`, freeBytes);
  }
  announce();
  return { ok: true, id: record.id, size, freeBytes };
}

async function getRecord(id: string): Promise<StoredMediaRecord | null> {
  const db = await openMediaDb();
  if (!db || !id) return null;
  try {
    const tx = db.transaction(MEDIA_STORE_NAME, "readonly");
    const rec = (await txResult(tx.objectStore(MEDIA_STORE_NAME).get(id))) as unknown as StoredMediaRecord | undefined;
    await txDone(tx);
    return rec && rec.id ? rec : null;
  } catch {
    return null;
  }
}

/** The record without its bytes: enough for a list, a meter, a queue row. */
export async function getMediaMeta(id: string): Promise<StoredMediaMeta | null> {
  const rec = await getRecord(id);
  return rec ? stripPayload(rec) : null;
}

export async function listMediaMeta(): Promise<StoredMediaMeta[]> {
  const db = await openMediaDb();
  if (!db) return [];
  try {
    const rows = await allRecords(db);
    return rows.map(stripPayload).sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
  } catch {
    return [];
  }
}

function payloadSize(payload: StoredMediaRecord["payload"]): number {
  if (!payload) return 0;
  if (typeof Blob !== "undefined" && payload instanceof Blob) return payload.size;
  const bytes = payload as Uint8Array;
  return Number(bytes.byteLength ?? bytes.length ?? 0);
}

/**
 * Read the bytes back as the File the upload form wants.
 *
 * Integrity is checked, not assumed: browsers evict blob data under storage
 * pressure while leaving the record in place, and a record with no payload (or
 * one whose size no longer matches) would upload as an empty message that the
 * server may well accept. That is the worst possible failure — a photo reported
 * as sent that was never a photo — so it is detected and named instead.
 */
export async function readMediaBytes(id: string): Promise<MediaBytesResult> {
  if (!blobStoreAvailable()) {
    return { ok: false, failure: "unavailable", reason: "This browser can't keep photos on the device." };
  }
  const rec = await getRecord(id);
  if (!rec) {
    return { ok: false, failure: "gone", reason: "That photo is no longer stored on this phone — attach it again." };
  }
  const actual = payloadSize(rec.payload);
  if (!rec.payload || actual <= 0 || actual !== Number(rec.size)) {
    // Free the husk so it stops counting against the budget, then say so.
    await deleteMediaBlob(id).catch(() => false);
    return {
      ok: false,
      failure: "gone",
      reason: "This phone dropped the photo's bytes to free storage — attach it again and it will send.",
    };
  }
  try {
    const file =
      typeof File === "function"
        ? new File([rec.payload as Blob], rec.name, { type: rec.mime })
        : (rec.payload as unknown as File);
    return { ok: true, file, meta: stripPayload(rec) };
  } catch {
    return { ok: false, failure: "error", reason: "The stored photo couldn't be read back. Attach it again." };
  }
}

async function patchRecord(id: string, patch: Partial<StoredMediaRecord>): Promise<boolean> {
  const rec = await getRecord(id);
  if (!rec) return false;
  const db = await openMediaDb();
  if (!db) return false;
  try {
    const tx = db.transaction(MEDIA_STORE_NAME, "readwrite");
    tx.objectStore(MEDIA_STORE_NAME).put({ ...rec, ...patch } as unknown as Record<string, unknown>);
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}

/**
 * Record an acknowledged upload against the bytes. Written before the send that
 * follows it, so a crash in between resumes with the asset already in hand
 * instead of uploading the same photo a second time.
 */
export async function markMediaUploaded(id: string, url: string): Promise<boolean> {
  const ok = await patchRecord(id, { uploadedUrl: String(url || "") });
  if (ok) announce();
  return ok;
}

/** Attach these bytes to a queue item, or release them back to reclaimable. */
export async function setMediaRef(id: string, ref: string): Promise<boolean> {
  return patchRecord(id, { ref: String(ref || "") });
}

const urlCache = new Map<string, string>();

function revokeMediaObjectUrl(id: string): void {
  const url = urlCache.get(id);
  if (!url) return;
  urlCache.delete(id);
  try {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
  } catch {
    /* a URL that cannot be revoked is a leak, not a failure */
  }
}

/**
 * A preview URL for stored bytes, so a queued photo can be shown in the thread
 * it was typed into — including after a refresh, when the original object URL
 * is long gone. Cached per record and revoked on delete: an object URL held for
 * the life of a tab is a memory leak the size of the photo.
 */
export async function mediaObjectUrl(id: string): Promise<string | null> {
  const cached = urlCache.get(id);
  if (cached) return cached;
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const rec = await getRecord(id);
  if (!rec || !rec.payload || payloadSize(rec.payload) !== Number(rec.size)) return null;
  try {
    const blob =
      typeof Blob !== "undefined" && rec.payload instanceof Blob
        ? rec.payload
        : new Blob([rec.payload as unknown as BlobPart], { type: rec.mime });
    const url = URL.createObjectURL(blob);
    urlCache.set(id, url);
    return url;
  } catch {
    return null;
  }
}

/**
 * Delete bytes. Called on an acknowledged send and on the author's own Delete —
 * the only two ways stored media leaves the device.
 */
export async function deleteMediaBlob(id: string): Promise<boolean> {
  revokeMediaObjectUrl(id);
  const db = await openMediaDb();
  if (!db || !id) return false;
  try {
    const tx = db.transaction(MEDIA_STORE_NAME, "readwrite");
    tx.objectStore(MEDIA_STORE_NAME).delete(id);
    await txDone(tx);
    announce();
    return true;
  } catch {
    return false;
  }
}

export interface MediaStoreUsage {
  available: boolean;
  /** Whether the browser granted persistent storage; false is best-effort. */
  persisted: boolean;
  count: number;
  bytes: number;
  /** This store's budget on this device. */
  budgetBytes: number;
  quotaBytes: number;
  usageBytes: number;
  freeBytes: number;
}

/** What the store is holding, for a storage meter or a settings screen. */
export async function mediaStoreUsage(): Promise<MediaStoreUsage> {
  const est = await estimateStorage();
  const base: MediaStoreUsage = {
    available: blobStoreAvailable(),
    persisted,
    count: 0,
    bytes: 0,
    budgetBytes: 0,
    quotaBytes: est ? est.quota : 0,
    usageBytes: est ? est.usage : 0,
    freeBytes: est ? est.freeBytes : -1,
  };
  if (!base.available) return base;
  const db = await openMediaDb();
  if (!db) return base;
  // Awaited so the answer reported is the answer given, not the default.
  await requestPersistentStorage();
  base.persisted = persisted;
  try {
    const owned = await ownedBytes(db);
    base.count = owned.count;
    base.bytes = owned.bytes;
    base.budgetBytes = est ? Math.min(STORE_HARD_CAP_BYTES, est.quota * STORE_SHARE_OF_QUOTA) : STORE_HARD_CAP_BYTES;
    return base;
  } catch {
    return base;
  }
}

function announce(): void {
  try {
    if (typeof window !== "undefined" && typeof Event === "function") {
      window.dispatchEvent(new Event(MEDIA_STORE_EVENT));
    }
  } catch {
    /* a notification that cannot be sent changes nothing that was stored */
  }
}
