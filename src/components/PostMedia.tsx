// The reserved media stage: the fix for "the feed loads as text, then the
// image arrives and everything jumps".
//
// An <img> with no intrinsic size yet is ZERO pixels tall, so a card whose
// media has not decoded renders as text-only and then grows under the
// reader's thumb — layout shift landing exactly where the finger was about
// to tap. Facebook, Instagram and X all reserve the media's box before a byte
// arrives: exact aspect ratio when the dimensions are known, a sane fallback
// when they are not, a skeleton inside so nobody mistakes the post for
// text-only, and the media fading in without moving a pixel around it.
//
// Dimensions come from the ledger (media_assets.width/height, stored at
// upload and copied onto the post server-side), clamped to the 4:5…1.91:1
// window so an extreme panorama or a sliver cannot own the whole screen.
// Tapping still opens the full viewer, where nothing is cropped.
//
// Pinned by tests/feed-media-reserve.mjs.

import React, { useState } from "react";
import { dominantColorHex, normalizeHexColor } from "@/lib/dominant-color";

/** 4:5 portrait — the Instagram feed box; the tallest a reserved stage gets. */
export const MEDIA_RATIO_MIN = 0.8;
/** 1.91:1 — the landscape window Facebook clamps feed media to. */
export const MEDIA_RATIO_MAX = 1.91;
/**
 * 9:16 — a full-screen status. A *contained* stage (the status viewer, where
 * cropping is not an option) may reserve a box this tall; a covering feed card
 * still clamps at 4:5 so one panorama cannot own the screen.
 */
export const STORY_RATIO_FALLBACK = 9 / 16;

/**
 * The ratio a stage should reserve.
 *
 * Known dimensions are clamped into `[min, MEDIA_RATIO_MAX]`; unknown ones fall
 * back to `fallback`, because a legacy row with no dimensions must still
 * reserve *something* — a wrong-but-stable box beats a zero-height one.
 */
export function mediaAspectRatio(
  width?: number,
  height?: number,
  fallback: number = MEDIA_RATIO_MIN,
  min: number = MEDIA_RATIO_MIN
): number {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return fallback; // legacy rows: reserve anyway, never zero
  return Math.min(MEDIA_RATIO_MAX, Math.max(min, w / h));
}

/**
 * Read an image or video's pixel dimensions from bytes the browser already
 * holds (the staged object URL), so the upload can carry them into the ledger
 * and every future feed can reserve the exact box. Failures resolve to 0×0 —
 * a missing dimension costs a fallback ratio, never a broken post.
 */
export function readMediaDimensions(url: string, mime: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve({ w: 0, h: 0 });
    if (mime.startsWith("image/")) {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
      img.onerror = () => resolve({ w: 0, h: 0 });
      img.src = url;
      return;
    }
    if (mime.startsWith("video/")) {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => resolve({ w: v.videoWidth || 0, h: v.videoHeight || 0 });
      v.onerror = () => resolve({ w: 0, h: 0 });
      v.src = url;
      return;
    }
    resolve({ w: 0, h: 0 });
  });
}

/**
 * Dimensions *and* the dominant colour, measured from bytes the browser already
 * holds. The colour is a placeholder palette, so it is allowed to come from the
 * client (a wrong hue costs nothing but a slightly off wash) — the server still
 * validates it as a hex before storing, because it ends up in a style attribute.
 *
 * Anything that fails — a tainted canvas, a video, a browser with no 2D context
 * — resolves to an empty colour, and the neutral skeleton takes over.
 */
export async function readMediaGeometry(
  url: string,
  mime: string
): Promise<{ w: number; h: number; bg: string }> {
  const { w, h } = await readMediaDimensions(url, mime);
  if (!mime.startsWith("image/") || !w || !h) return { w, h, bg: "" };
  try {
    if (typeof document === "undefined") return { w, h, bg: "" };
    // 24px on the long edge is plenty to name a photo's colour and cheap enough
    // to draw on a phone mid-scroll.
    const SAMPLE = 24;
    const scale = Math.min(SAMPLE / w, SAMPLE / h, 1);
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { w, h, bg: "" };
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image did not load"));
      img.src = url;
    });
    ctx.drawImage(img, 0, 0, cw, ch);
    const shot = ctx.getImageData(0, 0, cw, ch);
    return { w, h, bg: normalizeHexColor(dominantColorHex(shot.data, cw, ch)) };
  } catch {
    return { w, h, bg: "" };
  }
}

export type VideoStageProps = React.VideoHTMLAttributes<HTMLVideoElement>;

export function PostMedia({
  url,
  mime,
  alt,
  width,
  height,
  dataSaver = false,
  bgColor = "",
  fit = "cover",
  fallbackRatio,
  stageClassName,
  imageAddon = null,
  videoFrame = null,
  audioFrame = null,
}: {
  url: string;
  mime: string;
  alt?: string;
  width?: number;
  height?: number;
  dataSaver?: boolean;
  /**
   * The photo's own dominant colour, measured at upload and stored on the
   * asset. Painted behind the skeleton so the placeholder wears the palette of
   * what is about to appear instead of a grey slab. Validated again here: this
   * lands in a style attribute, so anything that is not a hex is dropped.
   */
  bgColor?: string;
  /** "cover" fills the reserved box (feed, chat); "contain" never crops (viewer). */
  fit?: "cover" | "contain";
  /** Reserve this ratio when the ledger has no dimensions (9:16 for statuses). */
  fallbackRatio?: number;
  /** Overrides the stage's classes — the viewer needs max-height, not w-full. */
  stageClassName?: string;
  /** Rendered after the stage for images (e.g. the in-feed banner slot). */
  imageAddon?: React.ReactNode;
  /** Ads wrap the video element; pass a frame that receives the video props. */
  videoFrame?: ((props: VideoStageProps) => React.ReactNode) | null;
  /** Audio has no geometry to reserve — the player row is stable by itself. */
  audioFrame?: React.ReactNode;
}) {
  const [loaded, setLoaded] = useState(false);
  const isImage = mime.startsWith("image/");
  const isVideo = mime.startsWith("video/");
  const isAudio = mime.startsWith("audio/");

  if (isAudio) {
    return <>{audioFrame ?? <audio src={url} controls className="w-full h-9" />}</>;
  }

  const wash = normalizeHexColor(bgColor);
  const contained = fit === "contain";
  const ratio = mediaAspectRatio(
    width,
    height,
    fallbackRatio ?? (contained ? STORY_RATIO_FALLBACK : MEDIA_RATIO_MIN),
    contained ? STORY_RATIO_FALLBACK : MEDIA_RATIO_MIN
  );
  const fitClass = contained ? "object-contain" : "object-cover";
  const videoProps: VideoStageProps = {
    src: url,
    controls: true,
    playsInline: true,
    preload: dataSaver ? "none" : "metadata",
    onLoadedMetadata: () => setLoaded(true),
    className: `absolute inset-0 w-full h-full ${fitClass} bg-black ${loaded ? "" : "opacity-0"}`,
  };

  return (
    <>
      <div
        data-post-media
        data-media-loaded={loaded ? "true" : "false"}
        data-media-wash={wash ? "true" : "false"}
        style={{ aspectRatio: String(ratio), ...(wash ? { backgroundColor: wash } : null) }}
        className={stageClassName ?? "relative w-full overflow-hidden bg-zinc-900/70"}
      >
        {!loaded && (
          // The promise that this post is not text-only: a box in the exact
          // shape the media will fill, so nothing moves when it lands. When we
          // measured the photo's colour it wears that instead of slate — the
          // placeholder is the palette of what is coming, not a generic grey.
          <div
            data-media-skeleton
            aria-hidden="true"
            className={`absolute inset-0 animate-pulse flex items-center justify-center ${
              wash ? "bg-black/10" : "bg-zinc-800/70"
            }`}
          >
            {!wash && (
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                {isVideo ? "video" : "image"}
              </span>
            )}
          </div>
        )}
        {isImage ? (
          <img
            src={url}
            alt={alt || "Post media"}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            className={`absolute inset-0 w-full h-full ${fitClass} transition-opacity duration-300 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : videoFrame ? (
          videoFrame(videoProps)
        ) : (
          <video {...videoProps} />
        )}
      </div>
      {isImage ? imageAddon : null}
    </>
  );
}

export default PostMedia;
