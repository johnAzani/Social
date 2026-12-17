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

/** 4:5 portrait — the Instagram feed box; the tallest a reserved stage gets. */
export const MEDIA_RATIO_MIN = 0.8;
/** 1.91:1 — the landscape window Facebook clamps feed media to. */
export const MEDIA_RATIO_MAX = 1.91;

export function mediaAspectRatio(width?: number, height?: number): number {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return MEDIA_RATIO_MIN; // legacy rows: reserve anyway, never zero
  return Math.min(MEDIA_RATIO_MAX, Math.max(MEDIA_RATIO_MIN, w / h));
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

export type VideoStageProps = React.VideoHTMLAttributes<HTMLVideoElement>;

export function PostMedia({
  url,
  mime,
  alt,
  width,
  height,
  dataSaver = false,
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

  const ratio = mediaAspectRatio(width, height);
  const videoProps: VideoStageProps = {
    src: url,
    controls: true,
    playsInline: true,
    preload: dataSaver ? "none" : "metadata",
    onLoadedMetadata: () => setLoaded(true),
    className: `absolute inset-0 w-full h-full bg-black ${loaded ? "" : "opacity-0"}`,
  };

  return (
    <>
      <div
        data-post-media
        data-media-loaded={loaded ? "true" : "false"}
        style={{ aspectRatio: String(ratio) }}
        className="relative w-full overflow-hidden bg-zinc-900/70"
      >
        {!loaded && (
          // The promise that this post is not text-only: a pulsing box in the
          // exact shape the media will fill, so nothing moves when it lands.
          <div
            data-media-skeleton
            aria-hidden="true"
            className="absolute inset-0 animate-pulse bg-zinc-800/70 flex items-center justify-center"
          >
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              {isVideo ? "video" : "image"}
            </span>
          </div>
        )}
        {isImage ? (
          <img
            src={url}
            alt={alt || "Post media"}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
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
