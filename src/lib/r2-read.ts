/**
 * Reading one object out of R2, with the resilience the range contract needs.
 *
 * The inbox measured this in production (CPH2217, build `44c2fff`,
 * 2026-12-19 09:53:42):
 *
 *     ranges: head:500 cr=null ar=null, tail:500 cr=null ar=null,
 *             nocache:206 cr=bytes 0-99/1648543 ar=bytes
 *
 * Two ranged reads of the SAME clip answered 500 with no Content-Range and no
 * Accept-Ranges, while a cache-busted range of the same clip answered 206 —
 * and the very next report, thirty seconds later, measured 206/206/206. That
 * is a transient upstream read failure, and the route had no `try` anywhere
 * near it, so the exception escaped the handler and Next answered a bare 500:
 * the one status that tells a video player "do not ask again". The head and
 * tail ranges are exactly the two requests a player makes first, so on a worse
 * radio than this one, that 500 is a clip that never starts.
 *
 * The cure is deliberately small and boring:
 *   - one retry, after a short pause, because a transient R2/network blip is
 *     the textbook case for exactly one more ask (two more is a stall the
 *     person can feel);
 *   - never throw out of the read: the caller decides what the person sees;
 *   - report what happened — attempts and the error's own name — so the
 *     failure can be logged and, later, counted in the diary rather than
 *     guessed at from a status code.
 */

/** The shape of the R2 binding this repo uses: `get(key, {range})`. */
export type R2ishBucket = {
  get: (
    key: string,
    opts?: { range?: { offset: number; length: number } }
  ) => Promise<null | { arrayBuffer: () => Promise<ArrayBuffer> }>;
};

export type R2ReadResult =
  | { ok: true; data: ArrayBuffer; attempts: number }
  /** The object is not there. Not an error: the caller answers 404. */
  | { ok: false; missing: true; attempts: number }
  /** Every attempt threw. The caller answers "ask again", never a bare 500. */
  | { ok: false; missing?: false; error: string; attempts: number };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const nameOf = (err: unknown): string => {
  const e = err as { name?: string; message?: string } | null;
  const n = String(e?.name || "Error");
  const m = String(e?.message || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return m ? `${n}: ${m}` : n;
};

/**
 * Read one object (or one slice of it) out of R2.
 *
 * @param tries total attempts, including the first. 2 = one retry.
 * @param retryMs pause before the retry: long enough for a blip, short enough
 *                that a stalled player does not time out behind it.
 */
export async function readR2Object(
  bucket: R2ishBucket,
  key: string,
  range?: { start: number; end: number },
  opts?: { tries?: number; retryMs?: number }
): Promise<R2ReadResult> {
  const tries = Math.max(1, Math.min(4, opts?.tries ?? 2));
  const retryMs = Math.max(0, opts?.retryMs ?? 120);
  let lastError = "unknown";
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const obj = range
        ? await bucket.get(key, { range: { offset: range.start, length: range.end - range.start + 1 } })
        : await bucket.get(key);
      // A missing object is an answer, not a failure: retrying it would only
      // spend the person's radio on a thing that is not there.
      if (!obj) return { ok: false, missing: true, attempts: attempt };
      const data = await obj.arrayBuffer();
      return { ok: true, data, attempts: attempt };
    } catch (err) {
      lastError = nameOf(err);
      if (attempt < tries) await wait(retryMs);
    }
  }
  return { ok: false, error: lastError, attempts: tries };
}
