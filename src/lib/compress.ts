/**
 * Client-side image compression using HTMLCanvasElement.
 * Reduces 5MB+ phone camera photos to ~150-300KB before upload,
 * saving user mobile data and Cloudflare R2 free-tier storage.
 *
 * THE RULE THIS MODULE LIVES BY: compression is an optimisation, and an
 * optimisation must never be able to lose the person's photo. It used to be
 * awaited in front of the composer's staging loop, so every way this function
 * had of not returning was also a way of showing no preview at all — on a phone,
 * where the decoder and the canvas are the least reliable parts of the platform.
 * It now always settles, always with a real File, and the preview no longer
 * waits for it (see makeCompressTracker below).
 */

/** How long a decode + draw + encode may take before we stop waiting on it and
 *  upload the original instead. Generous: a 12 MP photo on a mid-range phone
 *  really can take a couple of seconds. */
export const COMPRESS_TIMEOUT_MS = 8_000;

/** Longest side this module will ask a canvas to draw FROM. Above it, mobile
 *  browsers do not fail loudly — `drawImage` quietly paints nothing and
 *  `toBlob` hands back a valid JPEG of a blank canvas, which is smaller than the
 *  original and so used to "win" the size comparison and become the preview.
 *  A 50 MP sensor delivers 8160×6120 straight out of the camera app. */
export const MAX_DRAWABLE_SIDE = 4_096;

/** Largest source area, for the phone that reports a tall thin image. iOS caps a
 *  canvas at 16.7 Mpx; stay under it. */
export const MAX_DRAWABLE_AREA = 16_000_000;

/** Below this, an "encoded JPEG" is not a photograph at 1280px on its long side
 *  — it is what a blank canvas encodes to. */
const MIN_PLAUSIBLE_JPEG_BYTES = 1_024;

/**
 * Shrink a picked image, or hand back the original. Never throws, never hangs:
 * `timeoutMs` bounds it and every failure path resolves with `file`.
 */
export async function compressImageFile(
  file: File,
  maxDim = 1280,
  quality = 0.8,
  timeoutMs = COMPRESS_TIMEOUT_MS
): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") {
    return file;
  }

  return new Promise<File>((resolve) => {
    const url = URL.createObjectURL(file);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    // One exit. Whichever platform behaviour got us here — a decoder that
    // answers neither load nor error, a canvas that throws, an encode that comes
    // back empty — the caller leaves with bytes it can show and upload.
    const done = (out: File) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      // Revoked HERE, not in onload: a mobile browser decodes an <img> lazily,
      // and pulling the object URL out from under it can leave drawImage with
      // nothing to read — a blank canvas and no error to catch.
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* nothing to give back */
      }
      resolve(out);
    };

    timer = setTimeout(() => done(file), timeoutMs);

    let img: HTMLImageElement;
    try {
      img = new Image();
    } catch {
      done(file);
      return;
    }

    img.onload = () => {
      // A throw inside an event handler never rejects the promise waiting on it:
      // the browser reports it and carries on. Without this catch, iOS handing
      // back a canvas it cannot draw into stalled the composer for ever.
      try {
        let { width, height } = img;
        if (!width || !height) {
          done(file);
          return;
        }
        // Too big for a mobile canvas to draw from: don't draw. The original
        // uploads instead, and if it is over the server's cap the size refusal
        // says so out loud — which beats a blank preview and a mystery.
        if (
          width > MAX_DRAWABLE_SIDE ||
          height > MAX_DRAWABLE_SIDE ||
          width * height > MAX_DRAWABLE_AREA
        ) {
          done(file);
          return;
        }
        if (width <= maxDim && height <= maxDim && file.size < 400 * 1024) {
          done(file);
          return;
        }

        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          done(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            try {
              if (!blob || blob.size < MIN_PLAUSIBLE_JPEG_BYTES || blob.size >= file.size) {
                done(file);
                return;
              }
              const base = file.name.replace(/\.\w+$/, "") || "photo";
              done(new File([blob], `${base}.jpg`, { type: "image/jpeg" }));
            } catch {
              done(file);
            }
          },
          "image/jpeg",
          quality
        );
      } catch {
        done(file);
      }
    };

    img.onerror = () => done(file);
    img.src = url;
  });
}

/**
 * Background compression of already-staged picks.
 *
 * The preview is staged from the original bytes the instant they are picked, so
 * it can never be held hostage by a decoder; the compression runs afterwards and
 * swaps the smaller bytes in. But the person may tap Post before it lands, and
 * uploading a 5 MB original because the preview was impatient would cost them
 * real mobile data. So the in-flight jobs are tracked by preview URL and the
 * COMMIT — publish, send — is where they are awaited. `settle()` never rejects:
 * a compression that failed simply is not in the map, and the original goes up.
 */
export type CompressTracker = {
  /** Register a compression for a staged pick, keyed by its preview URL. */
  start(url: string, task: Promise<File | null>): void;
  /** Await everything in flight; report which URLs have smaller bytes ready. */
  settle(): Promise<Map<string, File>>;
  /** How many compressions are still running. */
  readonly size: number;
};

export function makeCompressTracker(): CompressTracker {
  const pending = new Map<string, Promise<File | null>>();
  return {
    start(url, task) {
      // Caught at the door: one broken canvas must not be able to fail a send.
      pending.set(url, Promise.resolve(task).catch(() => null));
    },
    get size() {
      return pending.size;
    },
    async settle() {
      const jobs = [...pending.entries()];
      pending.clear();
      const ready = new Map<string, File>();
      if (!jobs.length) return ready;
      const settled = await Promise.all(jobs.map(async ([url, job]) => [url, await job] as const));
      for (const [url, file] of settled) if (file) ready.set(url, file);
      return ready;
    },
  };
}
