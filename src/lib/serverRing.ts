/**
 * The server's own short-term memory, independent of the database.
 *
 * WHY THIS EXISTS. Every stamped 500-cluster in the pulse diary arrived with
 * the same sentence: "the server logged nothing in this window … the failure
 * and the failure to record it are the same failure: logError writes through
 * getDb()." When the database is the thing that is failing, an error log that
 * lives in the database is a witness that dies with the victim — so the two
 * episodes that put two banners on the owner's phone left the server mute,
 * and mute reads as healthy (§0: silence is a finding; §28.5: an empty
 * section must say why it is empty).
 *
 * The ring is a bounded in-isolate array: push never touches the database,
 * never throws, and survives exactly as long as the isolate that saw the
 * failure — long enough for the keyed diagnostics door to carry it to the
 * courier on its next lift. It is not a ledger and does not pretend to be:
 * it is the last two hundred things the server would have said.
 */
export interface RingEntry {
  at: number;
  kind: string;
  detail: string;
}

const RING_CAP = 200;
const ring: RingEntry[] = [];

/** Record one line of the server's short-term memory. Never throws. */
export function ringPush(kind: string, detail: string): void {
  try {
    ring.push({ at: Date.now(), kind: String(kind || "note").slice(0, 40), detail: String(detail || "").slice(0, 300) });
    if (ring.length > RING_CAP) ring.splice(0, ring.length - RING_CAP);
  } catch {
    // A memory that can fail is the disease this file treats.
  }
}

/** A copy, oldest first, for the keyed door. */
export function ringSnapshot(): RingEntry[] {
  return ring.slice();
}
