# The Elsku Mark

One glyph, one idea: **a heart whose lower-left point extends into a speech-bubble tail** —
"dear" and "say it" in a single stroke. Flat white geometry on the brand gradient.

## Construction
- Container: full-bleed square, diagonal gradient `#34d399` (top-left) → `#059669` (bottom-right).
- Glyph: solid pure white, no outline/shadow/glow/texture. Bounding box ≈ 60% of canvas width,
  optically centered. Source master: `mark-master.png` (glyph trim 494×434 @1024).
- Silhouette rule: the glyph alone on transparency is the notification badge and any
  monochrome use. Never place the gradient square where a silhouette is required
  (Android status bars render non-white pixels black).
- Maskable-safe: glyph sits inside the central 80% safe zone, so `purpose: "any maskable"` is valid.

## Derivatives (regenerate from master, never re-render)
    convert mark-master.png -colorspace Gray -threshold 90% -blur 0x0.6 mask.png   # glyph alpha
    convert mask.png -trim +repage glyph.png
    convert -size 1024x1024 -define gradient:angle=135 gradient:#34d399-#059669 grad.png
    convert glyph.png -resize 614x614 g.png
    convert -size 614x614 xc:white g.png -compose CopyOpacity -composite gA.png
    convert gA.png -background none -gravity center -extent 1024x1024 gC.png
    convert grad.png gC.png -compose over -composite icon-1024.png
| asset | how |
|---|---|
| `public/icons/icon-192.png`, `icon-512.png` | resize icon-1024 |
| `public/icons/badge-96.png` | `gA.png -resize 70x62 -gravity center -extent 96x96` (PNG32) |
| `src/app/icon.png` (favicon), `src/app/apple-icon.png` | resize icon-1024 to 96 / 180 |
| `public/icons/notif-hero.jpg` | generated art + hand-set `Elsku` wordmark (DejaVu Sans Bold 168pt, tagline 38pt `#6ee7b7`) |

## Rules
- Changing any icon above requires bumping `CACHE_NAME` in `public/sw.js`
  (installed PWA shells only refetch the precache on cache-name change).
- The threshold floor must sit above the gradient+sheen luminance (~70%) and the
  glyph is pure white: 90% is the verified clean separation. Lower floors leak a
  "squircle ghost" from the master's baked sheen.
