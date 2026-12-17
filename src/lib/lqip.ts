// The blur-up: a tiny thumbnail of a photo, stored beside its asset.
//
// A reserved box stops the page from jumping and a dominant colour stops it
// looking generic, but neither shows *this* photo. Medium, Gatsby and Next.js
// all do the same thing about that: ship a thumbnail so small it can ride along
// with the HTML, blurred up to fill the box, and cross-fade it out when the
// real image lands. At 24px on the long edge and JPEG quality 0.4 that is a few
// hundred bytes — under a kilobyte of base64 — against a photo that is a
// hundred times larger.
//
// It is made on the phone at pick time, from bytes the phone already holds, so
// nothing is decoded twice and the server never needs an image library. That
// also means the value arrives from a client, and it arrives destined for an
// `<img src>` on somebody else's screen — so this file is the gate.
//
// Pinned by tests/lqip-blurup.mjs.

/**
 * Hard budget for a stored thumbnail, in characters of data URL.
 *
 * A placeholder that costs as much as a photo defeats the purpose, and this one
 * is copied onto every post, message and status row that references the asset —
 * so the budget is a payload decision, not a tidy-up. 1600 characters of base64
 * is ~1.2 KB, comfortably above what a 24px JPEG needs and far below anything
 * worth abusing.
 */
export const LQIP_MAX_CHARS = 1600;

/** Long edge, in pixels, the client draws the thumbnail at. */
export const LQIP_EDGE = 24;

/**
 * Raster images only. Deliberately NOT a general data-URL check:
 * `data:image/svg+xml` is an image MIME that can carry `<script>`, and
 * `data:text/html` in an `<img>` is a probe, not a thumbnail.
 */
const LQIP_PATTERN = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Validate a thumbnail on its way into the ledger.
 *
 * Returns the data URL unchanged when it is a small base64 raster image, and
 * `""` for everything else — non-strings, other MIME types, remote URLs,
 * anything over the budget. Empty means "no thumbnail": the caller falls back
 * to the dominant-colour wash, then to the skeleton. Refusing quietly is the
 * point — a rejected placeholder must never cost a post its media.
 */
export function normalizeLqip(input: unknown): string {
  if (typeof input !== "string") return "";
  const value = input.trim();
  if (!value || value.length > LQIP_MAX_CHARS) return "";
  return LQIP_PATTERN.test(value) ? value : "";
}
