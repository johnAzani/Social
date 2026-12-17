// The dominant colour of a photo, measured from its own pixels.
//
// A reserved media box stops the page from jumping, but a grey slab where a
// sunset is about to appear still reads as "something generic is loading".
// Instagram and Facebook paint the placeholder in the photo's own palette; this
// is the measurement behind that. It runs on the phone at pick time (bytes we
// already hold), travels with the upload as a plain hex string, and is stored
// on the asset so every future feed can wear it without decoding anything.
//
// Two rules make it safe to trust:
//   • it is a *hint*: a wrong colour costs a slightly off placeholder, never a
//     broken layout — so unlike duration it may come from the client;
//   • it is *validated on the way in*: the value ends up in a `style`
//     attribute, so anything that is not a hex colour is dropped rather than
//     stored. `normalizeHexColor` is that gate, and it is the server's, not the
//     browser's.
//
// Pure on purpose — no canvas, no DOM — so the judgement it makes (which of
// these pixels is *the* colour?) is testable as a unit.
// Pinned by tests/media-polish.mjs.

/** Bucket edge: 4 bits per channel → 16×16×16 = 4096 buckets. */
const QUANT_SHIFT = 4;
const QUANT_MASK = 0x0f;

/**
 * Validate and canonicalise a colour the client measured.
 *
 * Returns `"#rrggbb"` for a real hex colour (`#abc`, `#A1B2C3`, `ff8800`) and
 * `""` for everything else — including anything that would be meaningful in a
 * `style` attribute or a URL. Empty means "no wash": the caller falls back to
 * the neutral skeleton, which is the honest answer when we do not know.
 */
export function normalizeHexColor(input: unknown): string {
  if (typeof input !== "string") return "";
  const raw = input.trim().replace(/^#/, "");
  if (!/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) return "";
  const hex = raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw;
  return `#${hex.toLowerCase()}`;
}

const toHex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** How much colour a colour has: saturation × value, both 0…1. */
function chromaScore(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max <= 0) return 0;
  return ((max - min) / max) * (max / 255);
}

/**
 * The dominant colour of an RGBA buffer, as `"#rrggbb"` — or `""` when there is
 * nothing to measure (no pixels, or every pixel transparent).
 *
 * Not the average: averaging a blue sky with a brown roof gives mud. Pixels are
 * quantised into 4096 buckets, the busiest bucket wins, and the reported colour
 * is the average *inside* that bucket, so a bucket of near-identical blues
 * returns the blue that was actually there. Ties go to the bucket with more
 * chroma — when a photo is half grey card and half red shirt, the shirt is the
 * colour a person would name.
 *
 * @param data   RGBA bytes, 4 per pixel
 * @param width  pixel width (used for the default `count`)
 * @param height pixel height (used for the default `count`)
 * @param count  pixels to read; defaults to `width * height`
 */
export function dominantColorHex(
  data: ArrayLike<number>,
  width: number,
  height: number,
  count: number = (Number(width) || 0) * (Number(height) || 0)
): string {
  const n = Math.max(0, Math.min(Number(count) || 0, Math.floor((data?.length || 0) / 4)));
  if (!n) return "";

  const bucketN = new Int32Array(4096);
  const bucketR = new Float64Array(4096);
  const bucketG = new Float64Array(4096);
  const bucketB = new Float64Array(4096);
  let seen = 0;

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    // A transparent pixel has no colour to contribute; counting it would drag
    // the wash toward whatever sat behind it.
    if ((data[o + 3] ?? 255) < 128) continue;
    const r = data[o] ?? 0;
    const g = data[o + 1] ?? 0;
    const b = data[o + 2] ?? 0;
    const key = (((r >> QUANT_SHIFT) & QUANT_MASK) << 8) | (((g >> QUANT_SHIFT) & QUANT_MASK) << 4) | ((b >> QUANT_SHIFT) & QUANT_MASK);
    bucketN[key] += 1;
    bucketR[key] += r;
    bucketG[key] += g;
    bucketB[key] += b;
    seen += 1;
  }

  if (!seen) return "";

  let best = -1;
  let bestCount = 0;
  let bestChroma = -1;
  for (let key = 0; key < 4096; key++) {
    const c = bucketN[key];
    if (!c) continue;
    const r = bucketR[key] / c;
    const g = bucketG[key] / c;
    const b = bucketB[key] / c;
    const chroma = chromaScore(r, g, b);
    if (c > bestCount || (c === bestCount && chroma > bestChroma)) {
      best = key;
      bestCount = c;
      bestChroma = chroma;
    }
  }
  if (best < 0) return "";

  const c = bucketN[best];
  return `#${toHex2(bucketR[best] / c)}${toHex2(bucketG[best] / c)}${toHex2(bucketB[best] / c)}`;
}
