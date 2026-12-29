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
import { LQIP_EDGE, normalizeLqip } from "@/lib/lqip";
import {
  autopsyNote,
  maybeAutopsy,
  noteNightProbe,
  probePaint,
  sniffCodec,
  type NightEvidence,
} from "@/lib/video-autopsy";
import { inAppShell, noteOnce, presenterPreference, rememberPresenter } from "@/lib/app-shell";
import { pulse } from "@/lib/pulse";

/** 1,234 people-days reads "1.2K": the feed wears numbers a thumb can read. */
export function formatViews(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/**
 * Codecs whose hardware paint path cannot be trusted in WebViews: they decode
 * for the canvas and for the ears, and composite as a black sheet. H.264 is
 * the codec every paint path trusts; these are presented through a canvas
 * until the server-side conversion retires them.
 */
const UNTRUSTED_PAINT_CODECS = ["hvc1", "hev1", "av01", "vp09"];

/**
 * How much of the stage must be on screen to count as "being watched": the
 * same 60% the big apps use to decide which card owns the screen. Below it the
 * person has scrolled away, and a scrolled-away clip stops on its own.
 */
export const VIEW_RESUME_RATIO = 0.6;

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
 * Dimensions *and* the dominant colour *and* a blurred thumbnail, measured from
 * bytes the browser already holds — for photos AND videos. Feed videos keep
 * using their representative middle frame; a status upload can explicitly
 * request the first decoded frame for its home-rail preview. The colour is a
 * placeholder palette, so it is allowed to come from the client (a wrong hue
 * costs nothing but a slightly off wash) — the server still validates it as a
 * hex before storing, because it ends up in a style attribute.
 *
 * Anything that fails — a tainted canvas, a clip that never seeks, a browser
 * with no 2D context — resolves to an empty colour, and the neutral skeleton
 * takes over.
 */
export async function readMediaGeometry(
  url: string,
  mime: string,
  opts?: { timeoutMs?: number; videoFrame?: "first" | "representative" }
): Promise<{ w: number; h: number; bg: string; lqip: string }> {
  if (mime.startsWith("video/")) {
    return readVideoGeometry(
      url,
      opts?.timeoutMs ?? VIDEO_FRAME_TIMEOUT_MS,
      opts?.videoFrame ?? "representative"
    );
  }
  const { w, h } = await readMediaDimensions(url, mime);
  if (!mime.startsWith("image/") || !w || !h) return { w, h, bg: "", lqip: "" };
  try {
    if (typeof document === "undefined") return { w, h, bg: "", lqip: "" };
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image did not load"));
      img.src = url;
    });
    return { w, h, ...measureCanvas(img, w, h) };
  } catch {
    return { w, h, bg: "", lqip: "" };
  }
}

/**
 * One draw serves both measurements, for ANY drawable — a decoded photo, or a
 * video element parked on a decoded frame: the pixels name the media's colour,
 * and the same canvas exports the thumbnail. The general blur-up stays 24px;
 * the home Stories rail can request a clearer, still byte-capped first frame.
 */
function measureCanvas(
  source: CanvasImageSource,
  w: number,
  h: number,
  thumbnailEdge = LQIP_EDGE
): { bg: string; lqip: string } {
  const attempt = (edge: number, quality: number) => {
    const scale = Math.min(edge / w, edge / h, 1);
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { bg: "", lqip: "" };
    ctx.drawImage(source, 0, 0, cw, ch);
    let bg = "";
    let lqip = "";
    try {
      // A cross-origin source gives up its pixels to nobody (tainted canvas):
      // no colour, and no thumbnail either — the skeleton takes over.
      const shot = ctx.getImageData(0, 0, cw, ch);
      bg = normalizeHexColor(dominantColorHex(shot.data, cw, ch));
    } catch {
      /* no pixels, no wash */
    }
    try {
      lqip = normalizeLqip(canvas.toDataURL("image/jpeg", quality));
    } catch {
      /* no encoder — jsdom, or a WebView without canvas export */
    }
    return { bg, lqip };
  };

  let { bg, lqip } = attempt(thumbnailEdge, 0.4);
  if (!lqip && thumbnailEdge > 16) {
    // A busy frame can overshoot the byte budget. Status cards have room for
    // a clearer 64px preview; halve it first, then fall back to the usual
    // tiny blur-up rather than letting the thumbnail exceed its hard budget.
    const halfEdge = Math.max(16, Math.round(thumbnailEdge / 2));
    const retry = attempt(halfEdge, 0.3);
    lqip = retry.lqip;
    bg = bg || retry.bg;
  }
  if (!lqip && thumbnailEdge > 24) {
    const retry = attempt(16, 0.3);
    lqip = retry.lqip;
    bg = bg || retry.bg;
  }
  return { bg, lqip };
}

/** How long a video measurement may chase a frame before it gives up. */
export const VIDEO_FRAME_TIMEOUT_MS = 8000;

/**
 * How long a feed stage may sit without metadata before it says so. A stall
 * that is not (yet) an error is still silence: twenty seconds of blur with
 * nothing to tap reads as a broken app, and in a WebView shell with no address
 * bar the person has no way to reach the instrument that would tell us which
 * hop is lying. The stall line speaks, and hands over the probe.
 */
export const VIDEO_STALL_MS = 20000;

/**
 * The frame a video should show its face with: the MIDDLE of the clip.
 *
 * Starting frames are where intros live — logo cards, title slabs, black
 * fades. A phone staged a 1:04 clip whose 0:00 was a grey logo card and said,
 * correctly, "the starting frame is not looking good": a title page is not a
 * face. Halfway in is almost always the thing the clip is actually about, on a
 * drum line as on a ten-minute lesson. The tenth-of-a-second floor keeps a
 * sub-second clip from seeking past its own end; a clip too short to have a
 * middle (≤0.2s) keeps frame zero, because it has nothing else.
 */
export function representativeVideoTime(duration: number): number {
  const dur = Number(duration) || 0;
  if (dur <= 0.2) return 0;
  return Math.max(0.1, dur * 0.5);
}

/**
 * Measure staged video from local bytes. The default preserves the established
 * representative middle-frame behavior used by feeds; status uploads request
 * the first decoded frame instead, without seeking or playing the clip. If
 * metadata or the requested frame never arrives, the guard still resolves
 * dimensions when it has them — a missing preview costs the wash, never a post.
 */
const STORY_VIDEO_PREVIEW_EDGE = 64;

function readVideoGeometry(
  url: string,
  timeoutMs: number,
  frame: "first" | "representative" = "representative"
): Promise<{ w: number; h: number; bg: string; lqip: string }> {
  if (typeof document === "undefined") return Promise.resolve({ w: 0, h: 0, bg: "", lqip: "" });
  return new Promise((resolve) => {
    const v = document.createElement("video");
    let done = false;
    function finish(w: number, h: number, bg: string, lqip: string) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ w, h, bg, lqip });
    }
    const timer = setTimeout(() => finish(v.videoWidth || 0, v.videoHeight || 0, "", ""), timeoutMs);
    v.preload = frame === "first" ? "auto" : "metadata";
    v.muted = true;

    const capture = () => {
      if (done) return;
      const w = v.videoWidth || 0;
      const h = v.videoHeight || 0;
      if (!w || !h) return finish(0, 0, "", "");
      const m = measureCanvas(v, w, h, frame === "first" ? STORY_VIDEO_PREVIEW_EDGE : LQIP_EDGE);
      finish(w, h, m.bg, m.lqip);
    };

    if (frame === "first") {
      // This is a local-file thumbnail for a status card, so let the browser
      // decode its initial frame without seeking or starting playback. The
      // 64px preview stays under the shared LQIP byte cap (with smaller retries)
      // and is much clearer in a 104px rail tile than the general 24px blur-up.
      v.addEventListener("loadeddata", capture, { once: true });
    } else {
      v.onloadedmetadata = () => {
        const dur = Number(v.duration) || 0;
        const at = representativeVideoTime(dur);
        v.addEventListener("seeked", capture, { once: true });
        try {
          v.currentTime = at;
        } catch {
          // A browser that refuses the seek still owes us the box's shape.
          finish(v.videoWidth || 0, v.videoHeight || 0, "", "");
        }
      };
    }
    v.onerror = () => finish(0, 0, "", "");
    v.src = url;
  });
}

export type VideoStageProps = React.VideoHTMLAttributes<HTMLVideoElement> & {
  ref?: React.Ref<HTMLVideoElement>;
};

export function PostMedia({
  url,
  mime,
  alt,
  width,
  height,
  dataSaver = false,
  bgColor = "",
  lqip = "",
  fit = "cover",
  fallbackRatio,
  stageClassName,
  imageAddon = null,
  onOpen,
  videoFrame = null,
  audioFrame = null,
  heal = false,
  stallMs = VIDEO_STALL_MS,
  playWindowMs = 15000,
  frameGraceMs = 5000,
  paintProbeMs = 700,
  views = 0,
  viewPostId = "",
  codec = "",
}: {
  url: string;
  mime: string;
  alt?: string;
  width?: number;
  height?: number;
  /**
   * Kept in the signature because callers pass it, and because the megabytes
   * still honour it elsewhere (upload compression). It no longer gates the
   * video's preload: metadata is kilobytes that buy the frame, the duration
   * and visible controls; "manual play" is guaranteed by tap-to-play, not by
   * starving the stage. A data-saver phone sat a blind blur for thirty-two
   * minutes while the probe's unstarved element readied in 47ms.
   */
  dataSaver?: boolean;
  /**
   * The photo's own dominant colour, measured at upload and stored on the
   * asset. Painted behind the skeleton so the placeholder wears the palette of
   * what is about to appear instead of a grey slab. Validated again here: this
   * lands in a style attribute, so anything that is not a hex is dropped.
   */
  bgColor?: string;
  /**
   * A tiny blurred thumbnail of this very photo, measured at pick time and
   * stored on the asset. Shown inside the reserved box until the real image
   * decodes, so the placeholder is a preview OF the photo rather than a
   * description of it. Validated here as well as at the door: it ends up in an
   * `<img src>` on somebody else's screen.
   */
  lqip?: string;
  /** "cover" fills the reserved box (feed, chat); "contain" never crops (viewer). */
  fit?: "cover" | "contain";
  /** Reserve this ratio when the ledger has no dimensions (9:16 for statuses). */
  fallbackRatio?: number;
  /** Overrides the stage's classes — the viewer needs max-height, not w-full. */
  stageClassName?: string;
  /** Rendered after the stage for images (e.g. the in-feed banner slot). */
  imageAddon?: React.ReactNode;
  /**
   * A photo is not a wall: tapping it must open the whole image. When provided
   * for an image, the stage becomes a button — keyboard included, because a
   * tap-only photo is a tap-only promise.
   */
  onOpen?: () => void;
  /** Ads wrap the video element; pass a frame that receives the video props. */
  videoFrame?: ((props: VideoStageProps) => React.ReactNode) | null;
  /** Audio has no geometry to reserve — the player row is stable by itself. */
  audioFrame?: React.ReactNode;
  /**
   * A video posted before frames were measured has nothing to wear until the
   * radio delivers bytes. The OWNER's device can heal that: the first time a
   * bare stage decodes a frame, measure it and post it to
   * /api/media/placeholder, which fills every empty copy in the ledger.
   * Owner-only (the feed passes it for your own posts), empty-only, once per
   * stage — a heal is a kindness, not a rewrite.
   */
  heal?: boolean;
  /** How long the stage sits silent before the stall line speaks. Tests shorten it. */
  stallMs?: number;
  /**
   * After a tap on a video stage, how long playback may take to start before
   * the stage performs its own autopsy and reports the silent tap. Tests
   * shorten it.
   */
  playWindowMs?: number;
  /**
   * How long "playing" may run without a single painted frame before the
   * stage reports the black box (sound maybe, picture never). Tests shorten
   * it.
   */
  frameGraceMs?: number;
  /** How often the presenter asks the pixels whether they are really there. */
  paintProbeMs?: number;
  /** How many people-days have watched this clip, for the pill on the stage. */
  views?: number;
  /** The post this stage lives in, so a view is counted against it too. */
  viewPostId?: string;
  /**
   * The video codec FourCC, when the ledger knows it (media_assets.codec).
   * Empty means "sniff once per session": the stage reads both ends of the
   * file itself and caches the answer, because the radio is not a perfume.
   */
  codec?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  // A thumbnail that cannot decode must step down quietly, not sit there
  // broken: the skeleton takes back over and nothing else changes.
  const [lqipFailed, setLqipFailed] = useState(false);
  // A video the radio cannot deliver must not sit a blur for ever: the stage
  // says so in words and offers a tap that tries again. Silence plus a dead
  // tap is the exact disease this app has spent six rounds curing.
  const [videoFailed, setVideoFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [stalled, setStalled] = useState(false);
  // The feed starts silent, like every big feed: muted playback is the one
  // flavour no WebView may refuse, so the clip moves without waiting for a
  // finger. The speaker glyph — and a tap on a paused stage — lift the mute.
  const [muted, setMuted] = useState(true);
  // "I hear the video playing but the black is covering it": the stage knows
  // when its own picture never arrives, and says so in words with doors out.
  const [blind, setBlind] = useState(false);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const playingRef = React.useRef(false);
  const frameSeenRef = React.useRef(false);
  const blindCheckedRef = React.useRef(false);
  // A heal is once per stage, even if the same frame decodes again (a looped
  // seek, a retry): the ledger asks once, not per heartbeat.
  const healedRef = React.useRef(false);
  // Whether the person has pressed play on this stage. Until they do, the
  // paused element parks on the clip's face (the middle frame); the first play
  // rewinds to the top so a parked still never becomes a surprise start.
  const startedRef = React.useRef(false);
  const isImage = mime.startsWith("image/");
  const isVideo = mime.startsWith("video/");
  const isAudio = mime.startsWith("audio/");

  // A stall that is not (yet) an error is still silence: twenty seconds of blur
  // with nothing to tap reads as a broken app, and in a WebView shell with no
  // address bar the person has no other door to the instrument that would tell
  // us which hop is lying. The line speaks, and hands over the probe.
  React.useEffect(() => {
    if (!isVideo || loaded || videoFailed) {
      setStalled(false);
      return;
    }
    const t = setTimeout(() => {
      setStalled(true);
      // The stall line speaks to the person; the autopsy speaks to the repo.
      void maybeAutopsy("stall", { url, dataSaver, stage: stageRef.current });
    }, stallMs);
    return () => clearTimeout(t);
  }, [isVideo, loaded, videoFailed, stallMs, url, dataSaver]);

  // The canvas painter: when the clip's format is one whose hardware paint
  // path refuses (HEVC and friends — sound yes, picture no, five rounds
  // running), the stage presents the decoder's frames through a canvas, the
  // one surface that composites honestly everywhere. The video element keeps
  // decoding, heard but not seen; the canvas wears the picture.
  const [canvasMode, setCanvasMode] = useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  React.useEffect(() => {
    if (!isVideo) return;
    if (UNTRUSTED_PAINT_CODECS.includes(codec)) {
      setCanvasMode(true);
      return;
    }
    if (codec) return; // the ledger names a trusted codec: native layer stands
    let live = true;
    let cached = "";
    try {
      cached = sessionStorage.getItem(`elsku.codec:${url}`) || "";
    } catch {
      /* a session store that refuses is a session store that misses the cache */
    }
    if (cached) {
      if (UNTRUSTED_PAINT_CODECS.includes(cached)) setCanvasMode(true);
      return;
    }
    void sniffCodec(url).then((c) => {
      try {
        sessionStorage.setItem(`elsku.codec:${url}`, c);
      } catch {
        /* the cache is a kindness, not a promise */
      }
      if (live && UNTRUSTED_PAINT_CODECS.includes(c)) setCanvasMode(true);
    });
    return () => {
      live = false;
    };
  }, [isVideo, codec, url]);
  React.useEffect(() => {
    if (!canvasMode) return;
    let stop = false;
    let handle = 0;
    // A frame callback that answers *before* the request returns — a stub, or a
    // WebView in a mood — would recurse until the stack dies, taking the page
    // with it. So the loop watches for it: if the callback fires while the arm
    // is still on the stack, the painter distrusts requestVideoFrameCallback
    // from then on and drives itself from a timer, which is always async.
    let armed = false;
    let syncSuspect = false;
    const paint = () => {
      const v = videoRef.current;
      const c = canvasRef.current;
      if (!v || !c || !v.videoWidth) return;
      if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
        c.width = v.videoWidth;
        c.height = v.videoHeight;
      }
      const ctx = c.getContext("2d");
      if (ctx) ctx.drawImage(v, 0, 0, c.width, c.height);
    };
    const arm = () => {
      if (stop) return;
      const v = videoRef.current;
      const rvfc = (
        v as (HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }) | null
      )?.requestVideoFrameCallback;
      const tick = () => {
        if (stop) return;
        armed = false;
        paint();
        arm();
      };
      if (v && typeof rvfc === "function" && !syncSuspect) {
        armed = false;
        handle = rvfc.call(v, () => {
          if (stop) return;
          // Answered while the request was still on the stack: this callback
          // never yields, so the timer takes over the driving.
          if (!armed) syncSuspect = true;
          tick();
        }) as unknown as number;
        armed = true;
        return;
      }
      if (typeof requestAnimationFrame === "function") handle = requestAnimationFrame(tick);
      else handle = setTimeout(tick, 16) as unknown as number;
    };
    arm();
    return () => {
      stop = true;
      const v = videoRef.current;
      try {
        (
          v as (HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void }) | null
        )?.cancelVideoFrameCallback?.(handle);
      } catch {
        /* the loop is already stopped; the handle is a formality */
      }
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle);
      clearTimeout(handle);
    };
  }, [canvasMode]);

  // ── The stage believes its own element, not one event ────────────────────
  // "I hear the video playing but the black is covering it." The clip turned
  // out to be H.264 — the converter's own ffprobe named it avc1 on the runner —
  // so no picture format explains a black sheet. What does: `loaded` used to be
  // the child of loadedmetadata alone, and a WebView that drops that event
  // leaves the picture at opacity-0 under its own placeholder while the audio
  // runs and the speaker glyph sits on top of the dark. Readiness is therefore
  // proved from the element's own state, on every media event and on a short
  // poll while the proof is still missing: a stage that never stops asking its
  // element cannot sit a cover over a picture that is ready.
  // The cure's own screenshot: the picture painted at last, and around it two
  // black bands as tall as the picture. That clip's ledger row predates
  // dimension measurement, so the stage reserved a portrait-ish box for a
  // landscape clip and letterboxed the truth inside it. The stage therefore
  // adopts the clip's own ratio the moment it learns one — this scroll, every
  // surface — while the owner's device heals the ledger for every next paint.
  const [liveRatio, setLiveRatio] = useState<number | null>(null);
  const adoptRatio = React.useCallback((w: number, h: number) => {
    if (!w || !h) return;
    const r = mediaAspectRatio(w, h);
    setLiveRatio((prev) => (prev && Math.abs(prev - r) < 0.01 ? prev : r));
  }, []);
  // A video view means two seconds of forward media time while playback is
  // genuinely running. The poster-frame seek, a paused scrub, and a jump in
  // currentTime are not watches. The client and server both dedupe by clip,
  // viewer, and UTC day.
  const viewedRef = React.useRef(false);
  const playedSecondsRef = React.useRef(0);
  const playbackSampleRef = React.useRef<{ currentTime: number; at: number } | null>(null);
  React.useEffect(() => {
    viewedRef.current = false;
    playedSecondsRef.current = 0;
    playbackSampleRef.current = null;
    playingRef.current = false;
    startedRef.current = false;
  }, [url]);
  const countView = React.useCallback(
    (v: HTMLVideoElement) => {
      if (viewedRef.current || !v) return;
      if (v.paused || v.seeking || !playingRef.current) {
        playbackSampleRef.current = null;
        return;
      }
      const now = performance.now();
      const previous = playbackSampleRef.current;
      playbackSampleRef.current = { currentTime: v.currentTime, at: now };
      if (!previous) return;
      const mediaProgress = v.currentTime - previous.currentTime;
      const elapsedSeconds = Math.max(0, now - previous.at) / 1000;
      const rate = Number.isFinite(v.playbackRate) && v.playbackRate > 0 ? v.playbackRate : 1;
      // Reject progress that cannot plausibly have happened during monotonic
      // elapsed time (for example, a seek that missed its seeking event). The
      // small tolerance accounts for scheduling on slower mobile WebViews.
      if (
        !Number.isFinite(mediaProgress) ||
        mediaProgress <= 0 ||
        mediaProgress > elapsedSeconds * rate + 0.25
      ) return;
      playedSecondsRef.current += mediaProgress;
      if (playedSecondsRef.current < 2) return;
      const id = url.replace(/^\/api\/media\//, "");
      let already = false;
      const day = Math.floor(Date.now() / 86_400_000);
      try {
        already = !!sessionStorage.getItem(`elsku.view:${url}:${day}`);
        if (!already) sessionStorage.setItem(`elsku.view:${url}:${day}`, "1");
      } catch {
        /* no store: this mount's word is enough */
      }
      viewedRef.current = true;
      if (already) return;
      pulse("view", id);
      void fetch(`/api/media/${encodeURIComponent(id)}/view`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ post: viewPostId }),
        keepalive: true,
      }).catch(() => {
        /* a view that cannot be counted today is still a view someone had */
      });
    },
    [url, viewPostId]
  );
  const provedRef = React.useRef(false);
  const proveLoaded = React.useCallback(() => {
    if (provedRef.current) return;
    const v = videoRef.current;
    if (!v) return;
    // HAVE_FUTURE_DATA, or HAVE_CURRENT_DATA with a frame size, or playback
    // already running: each means there is a picture to show, so showing it can
    // never trade the placeholder for a black box.
    const proven = v.readyState >= 3 || (v.readyState >= 2 && v.videoWidth > 0) || !v.paused;
    if (!proven) return;
    adoptRatio(v.videoWidth, v.videoHeight);
    provedRef.current = true;
    autopsyNote(url, `load proved rs=${v.readyState} vw=${v.videoWidth} paused=${v.paused}`);
    setLoaded(true);
  }, [url]);
  React.useEffect(() => {
    if (!isVideo || loaded || videoFailed) return;
    proveLoaded();
    const poll = setInterval(proveLoaded, 250);
    return () => clearInterval(poll);
  }, [isVideo, loaded, videoFailed, proveLoaded]);
  // The canvas painter's own mirror, so the blindness check that runs seconds
  // later reads today's answer rather than the one captured at mount.
  const canvasModeRef = React.useRef(false);
  React.useEffect(() => {
    canvasModeRef.current = canvasMode;
  }, [canvasMode]);

  // ── The tap is a promise ─────────────────────────────────────────────────
  // Build f43c249 on a CPH2217 measured itself: `tap: play with sound`,
  // `waiting`, `tap: pause`, then `play REFUSED AbortError: interrupted by a
  // call to pause()` — three taps from a person watching a black rectangle,
  // each one toggling, the last aborted by our own pause, and the stage ending
  // paused at currentTime 0 with frames total=0. So: a tap means "play" until
  // playback has actually been proved; an interruption we caused is our own
  // bookkeeping rather than an accusation against the phone; autoplay that is
  // refused twice stops spending the radio and asks for a finger instead; and
  // once the person takes control the automatic manager stops treating the clip
  // as its own — it never restarts it silent behind their back, and (r224) it
  // only ever resumes a playback it was itself the one to stop.
  const manualRef = React.useRef(false);
  // r224, the person's own words: "When I scroll away from a video that is
  // playing it is supposed to stop on its own." r221 made the manager step out
  // of a hand-started clip entirely, and that cured a real fight — the manager
  // pausing a clip the person was WATCHING and restarting it silent. But
  // scrolling away is not watching: an off-screen card playing sound to nobody
  // is the radio being spent behind the person's back, which is the one thing
  // every round has agreed on. So leaving the view pauses even a hand-started
  // clip, and this ref records that WE did it — because the only playback the
  // manager may resume is the playback the manager stopped. A clip the person
  // paused with their own finger stays paused when they scroll back.
  const leftPausedRef = React.useRef(false);
  const provedPlayRef = React.useRef(false);
  const intentRef = React.useRef<"play" | "pause" | "">("");
  const autoplayRefusalsRef = React.useRef(0);
  const needsTapRef = React.useRef(false);
  const [needsTap, setNeedsTap] = useState(false);
  // A source error LATCHES: once the element's resource selection has failed
  // (one dropped 4G fetch mid-preload is enough), play() refuses with
  // NotSupportedError "no supported sources" until the media load algorithm
  // runs again — readyState 0, networkState 3, and every later tap refused in
  // turn. rep__c5239978 carried three refusals, one per finger fall, on a clip
  // whose own byte-range probes answered 206 in the same report: the server
  // was fine; the element was stuck on the one bad moment. load() is the run
  // that clears it (§36).
  const reloadSource = React.useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    autopsyNote(url, "source error latched: reloading the element");
    v.load();
  }, [url]);

  const askPlay = React.useCallback(
    (withSound: boolean, who: "tap" | "view") => {
      const v = videoRef.current;
      if (!v) return;
      intentRef.current = "play";
      v.muted = !withSound;
      // A tap on a dead clip is a retry in the person's own words; answering
      // it with a fourth refusal is answering a question nobody asked.
      if (v.error) reloadSource();
      const retry = (el: HTMLVideoElement) => {
        const q = el.play() as unknown as Promise<void> | undefined;
        if (q && typeof q.catch === "function") {
          q.catch(() => {
            /* one retry is a promise; two is a fight with the person's own phone */
          });
        }
      };
      const p = v.play() as unknown as Promise<void> | undefined;
      if (!p || typeof p.catch !== "function") return;
      p.catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        const name = e?.name || "unknown";
        const message = e?.message || "";
        if (name === "AbortError" || /interrupted by a call to pause/i.test(message)) {
          // Our own pause landed inside our own play. Not the phone's refusal,
          // so it is not reported as one — and the intent still stands.
          autopsyNote(url, `${who}: play interrupted by our own pause, asking again`);
          if (intentRef.current !== "play") return;
          setTimeout(() => {
            const el = videoRef.current;
            if (!el || !el.paused || intentRef.current !== "play") return;
            retry(el);
          }, 120);
          return;
        }
        autopsyNote(url, `${who} play REFUSED ${name}: ${message}`);
        if (who === "view") {
          autoplayRefusalsRef.current += 1;
          if (autoplayRefusalsRef.current >= 2 && !needsTapRef.current) {
            needsTapRef.current = true;
            setNeedsTap(true);
            autopsyNote(url, "autoplay backed off: the stage asks for a tap now");
          }
        }
        void maybeAutopsy(who === "tap" ? "tapped-no-play" : "autoplay-refused", {
          url,
          dataSaver,
          stage: stageRef.current,
          refusal: `play() REFUSED ${name}: ${message}`,
        });
      });
    },
    [url, dataSaver, reloadSource]
  );

  // ── The shell presenter ──────────────────────────────────────────────────
  // Two phones, both wearing ElskuApp/1.5.0, measured the same thing in their
  // own words: the video element visible (opacity 1), ready (readyState 4),
  // playing, audible, frames presented — and the rectangle black. The clip was
  // H.264 (ffprobe on a runner: codec=h264 tag=avc1, 1,648,543 bytes), so no
  // format explains it, and no page can see a hardware overlay lie. So inside
  // the shell the stage stops depending on that overlay: a canvas wears the
  // picture, and the canvas is asked to prove its pixels. Where the pixels are
  // SUSTAINED night (noteNightProbe: black samples at advancing playback
  // times, never one), the canvas steps down rather than becoming a second
  // black sheet, and the person is told. A door hands the picture back to the
  // phone's own player, because a cure the person cannot refuse is not a cure.
  const [shell, setShell] = useState(false);
  const [paintVerdict, setPaintVerdict] = useState("");
  const [optOut, setOptOut] = useState(false);
  const nightRef = React.useRef(false);
  // The sustained-night evidence for THIS canvas session: one black sample
  // is a frame, three at advancing playback times are a verdict.
  const nightEvRef = React.useRef<NightEvidence>({ strikes: 0, firstTime: null, lastTime: null });
  React.useEffect(() => {
    setShell(inAppShell());
    const pref = presenterPreference();
    if (pref === "native") setOptOut(true);
    else if (pref === "canvas") {
      canvasModeRef.current = true;
      setCanvasMode(true);
    }
  }, []);
  React.useEffect(() => {
    if (!isVideo || !shell || optOut || videoFailed || nightRef.current) return;
    if (!loaded || canvasModeRef.current) return;
    canvasModeRef.current = true;
    setCanvasMode(true);
  }, [isVideo, shell, optOut, videoFailed, loaded]);
  React.useEffect(() => {
    if (!isVideo || !canvasMode) return;
    // A fresh canvas session judges from zero: strikes against the previous
    // clip, or against the phone's own player before the person handed the
    // picture back, are not evidence against this one.
    nightEvRef.current = { strikes: 0, firstTime: null, lastTime: null };
    const probe = () => {
      const v = videoRef.current;
      if (!v) return;
      // A paused element that has not started has no frame to judge: a canvas
      // read-back of "black" there measures nothing at all, and both device
      // confessions were taken in exactly that state (currentTime 0, frames
      // total=0). Judge only a clip that is actually running.
      if (v.paused || v.readyState < 2) return;
      const paint = probePaint(v);
      setPaintVerdict(paint);
      // One black sample is a frame, not a verdict (rep__aaf0c3fff96c2c07db63:
      // sixty seconds played, then a single black read-back stepped the
      // canvas down for good). Sustained black at advancing playback times
      // is the accusation; any painted sample in between clears it.
      if (noteNightProbe(nightEvRef.current, paint, v.currentTime)) {
        const ev = nightEvRef.current;
        nightRef.current = true;
        canvasModeRef.current = false;
        setCanvasMode(false);
        autopsyNote(
          url,
          `presenter: pixels are night, canvas stepped down (${ev.strikes} samples, ${ev.firstTime?.toFixed(1) ?? "?"}s-${ev.lastTime?.toFixed(1) ?? "?"}s)`
        );
        pulse("media", "presenter stepped down: pixels are night");
        if (playingRef.current) {
          setBlind(true);
          void maybeAutopsy("playing-blind", { url, dataSaver, stage: stageRef.current });
        }
        nightEvRef.current = { strikes: 0, firstTime: null, lastTime: null };
        return;
      }
      // Speak only when the pixels can be proved. An unmeasurable canvas
      // ("none", "tainted") is not evidence, and a clip already accused of
      // blindness does not need a second opinion crowding the six-an-hour
      // rate limit out of the inbox. One note a session, not one a clip.
      if (paint !== "painted" && paint !== "dark-varied") return;
      if (!noteOnce("elsku.presenter-noted")) return;
      autopsyNote(url, `presenter: canvas wearing the picture, paint=${paint}`);
      pulse("media", `presenter canvas paint=${paint}`);
      void maybeAutopsy("canvas-presenting", { url, dataSaver, stage: stageRef.current });
    };
    probe();
    const poll = setInterval(probe, paintProbeMs);
    return () => clearInterval(poll);
  }, [isVideo, canvasMode, paintProbeMs, url, dataSaver]);

  // The feed plays like the big apps: a video that enters the view starts
  // muted, by itself, no tap asked — muted playback needs no permission
  // anywhere Chrome runs, which is exactly the gate a gestured play() kept
  // hitting in the shell's WebView. Scrolling past pauses it, so the radio is
  // never spent behind the person's back.
  //
  // r226, read out of the inbox: "It is not pausing on its own as I scroll away
  // from the video." Every report from the CPH2217 carries `dataSaver: True`,
  // and its event trails run `tap: play with sound` → `playing` → `presenter:
  // canvas wearing the picture` with NO `left view:` entry at all — because
  // this whole effect used to `return` on dataSaver, so a data-saver phone had
  // no view manager whatsoever. Data saver's promise is about STARTING
  // playback (its own words in Settings are "Data Saver: Manual Play"); it was
  // never a promise to keep playing to nobody. Stopping is the half that SAVES
  // the radio, so the pause runs for everybody and only the start is gated.
  React.useEffect(() => {
    if (!isVideo || videoFailed) return;
    if (typeof window === "undefined" || typeof window.IntersectionObserver === "undefined") return;
    const el = stageRef.current;
    if (!el) return;
    const io = new window.IntersectionObserver(
      (entries) => {
        const v = videoRef.current;
        if (!v) return;
        for (const en of entries) {
          // One line decides both directions: 60% of the stage on screen is
          // "watching it", and less than that is "scrolled away". The same
          // gate that starts a clip is the gate that stops it.
          const here = en.isIntersecting && en.intersectionRatio >= VIEW_RESUME_RATIO;
          if (here) {
            if (!v.paused) {
              leftPausedRef.current = false;
              continue;
            }
            // Manual Play is a promise the setting makes in words: a data-saver
            // phone is never auto-started, and never auto-resumed either. What
            // it DOES get is the pause on the way out, below — a clip that
            // stops costs nothing, and sound from an off-screen card is the
            // radio spent for nobody.
            if (dataSaver) continue;
            // Backed off: this WebView has already refused twice, and asking a
            // third time spends the radio for nothing. The stage says so and
            // waits for a finger.
            if (needsTapRef.current) continue;
            // A hand-started clip comes back only if WE paused it on the way
            // out — and it comes back WITH SOUND, never restarted silent,
            // which is the other half of what the two phones measured.
            if (manualRef.current && !leftPausedRef.current) continue;
            leftPausedRef.current = false;
            autopsyNote(url, manualRef.current ? "in view: resuming the person's own clip" : "in view: muted autoplay attempt");
            askPlay(manualRef.current, "view");
          } else if (!v.paused) {
            leftPausedRef.current = true;
            autopsyNote(url, manualRef.current ? "left view: paused the person's own clip" : "left view: paused");
            pulse("media", `left view: paused ${url.replace(/^\/api\/media\//, "")}`);
            intentRef.current = "pause";
            v.pause();
          }
        }
      },
      { threshold: [0, 0.6] }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [isVideo, dataSaver, videoFailed, url]);

  if (isAudio) {
    return <>{audioFrame ?? <audio src={url} controls className="w-full h-9" />}</>;
  }

  const wash = normalizeHexColor(bgColor);
  const blur = lqipFailed ? "" : normalizeLqip(lqip);
  const contained = fit === "contain";
  const ratio = mediaAspectRatio(
    width,
    height,
    fallbackRatio ?? (contained ? STORY_RATIO_FALLBACK : MEDIA_RATIO_MIN),
    contained ? STORY_RATIO_FALLBACK : MEDIA_RATIO_MIN
  );
  const fitClass = contained ? "object-contain" : "object-cover";
  // The heal: a video whose ledger row predates frame measurement wears the
  // skeleton until bytes arrive. The owner's device, the first time it decodes
  // a frame on a bare stage, measures that frame and offers it to the ledger —
  // every future feed, every device, offline included, then paints a preview
  // OF the video in its first render. Viewers offer nothing; the endpoint
  // refuses them, and a stage already clothed never asks.
  const healOnFirstFrame = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!heal || healedRef.current) return;
    // Clothed AND shaped: nothing is missing, so nothing travels — a heal is a
    // kindness, not a rewrite, and a viewer's radio is not a migration tool.
    const ledgerSized = (Math.round(Number(width)) || 0) > 0 && (Math.round(Number(height)) || 0) > 0;
    if (blur && ledgerSized) return;
    const v = e.currentTarget;
    const w = v.videoWidth || 0;
    const h = v.videoHeight || 0;
    if (!w || !h || typeof document === "undefined") return;
    healedRef.current = true;
    adoptRatio(w, h);
    // Pixels only when the stage is bare; the SHAPE travels either way, because
    // a stage that is already clothed can still be the wrong shape — the
    // black bands around the cured picture were exactly that.
    const m = blur ? null : measureCanvas(v, w, h);
    void fetch("/api/media/placeholder", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, bg: m?.bg || "", lqip: m?.lqip || "", width: w, height: h }),
    }).catch(() => {
      // A heal that cannot land today is not a loss: the next view retries.
    });
  };
  // A finger on a paused stage is a request for sound: play unmuted, because
  // a person who taps wants to hear what they tapped. A finger on a playing
  // stage is a request for quiet: pause. Either way, a play() the WebView
  // refuses now names itself in the ledger instead of sitting black.
  const onTapVideo = () => {
    const v = videoRef.current;
    if (!v) return;
    // Pause only a playback that was actually seen. Three taps on a black
    // rectangle are three requests for the picture, and answering the second
    // one with pause() is how a person ends up at currentTime 0 with an
    // AbortError in the ledger and nothing on the glass.
    if (provedPlayRef.current && !v.paused) {
      autopsyNote(url, "tap: pause");
      intentRef.current = "pause";
      v.pause();
      return;
    }
    manualRef.current = true;
    leftPausedRef.current = false;
    setMuted(false);
    autopsyNote(url, "tap: play with sound");
    askPlay(true, "tap");
    // The backstop: even a play() that "succeeds" but never fires playing
    // is the old silence, and it still reports.
    setTimeout(() => {
      if (!playingRef.current) {
        void maybeAutopsy("tapped-no-play", { url, dataSaver, stage: stageRef.current });
      }
    }, playWindowMs);
  };
  const videoProps: VideoStageProps = {
    src: url,
    controls: true,
    playsInline: true,
    muted,
    // The layer nudge: a composite layer of its own, the path that skips the
    // WebView bug where a video inside a rounded, overflow-hidden ancestor
    // composites as a black sheet while its audio plays happily.
    style: { transform: "translateZ(0)" },
    ref: (el) => {
      videoRef.current = el;
    },
    // Always metadata, even in data saver. The metadata is a few kilobytes
    // that buy the frame, the duration, the loaded flag and — decisively —
    // VISIBLE controls; the megabytes still wait for the person's tap, which
    // is what "manual play" always meant. A data-saver phone sat a blur for
    // thirty-two minutes with invisible controls while the probe's unstarved
    // element readied in 47ms: starvation was never part of the promise.
    preload: "metadata",
    onLoadedMetadata: (e) => {
      autopsyNote(url, `loadedmetadata rs=${e.currentTarget.readyState}`);
      provedRef.current = true;
      adoptRatio(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
      setLoaded(true);
      // Park the paused still on the clip's face, not its title page: the
      // middle frame. A video element left at zero paints the intro card —
      // the grey logo slab a phone called out — and reads as "this video is
      // a logo".
      if (startedRef.current) return;
      try {
        e.currentTarget.currentTime = representativeVideoTime(e.currentTarget.duration);
      } catch {
        // A browser that refuses the seek paints what it has; nothing else changes.
      }
    },
    // Every one of these is a chance to ask the element what it already knows:
    // whichever of them a given WebView bothers to deliver, the picture shows.
    onCanPlay: () => proveLoaded(),
    onCanPlayThrough: () => proveLoaded(),
    onDurationChange: () => proveLoaded(),
    onProgress: () => proveLoaded(),
    onTimeUpdate: (e) => {
      proveLoaded();
      countView(e.currentTarget);
    },
    onPlay: (e) => {
      proveLoaded();
      playbackSampleRef.current = null;
      if (startedRef.current) return;
      startedRef.current = true;
      // The first play rewinds to the top: playback begins where the person
      // expects a video to begin. Every play after this is their own business.
      if (e.currentTarget.currentTime > 0) e.currentTarget.currentTime = 0;
    },
    onLoadedData: (e) => {
      autopsyNote(url, `loadeddata rs=${e.currentTarget.readyState}`);
      proveLoaded();
      healOnFirstFrame(e);
    },
    onPlaying: (e) => {
      proveLoaded();
      // Playback that actually started contradicts any earlier failure note:
      // a clip recovered by a tap-reload must not keep wearing the panel that
      // says it could not load.
      setVideoFailed(false);
      playingRef.current = true;
      playbackSampleRef.current = { currentTime: e.currentTarget.currentTime, at: performance.now() };
      pulse("media", `playing ${url.replace(/^\/api\/media\//, "")}`);
      // Playback has now been seen: from here a tap may pause it. Before this
      // point a tap can only mean "give me the picture".
      provedPlayRef.current = true;
      if (needsTapRef.current) {
        needsTapRef.current = false;
        setNeedsTap(false);
      }
      autopsyNote(url, "playing");
      // "I hear the video playing but the black is covering it." Audio runs,
      // the element says playing, and a black sheet sits over the picture.
      // Two flavours are observable from inside the page: no frame ever
      // presented (the decoder stays silent), and frames presented whose
      // canvas read-back is uniform black (the decoder yields night). The
      // third — canvas painted, screen black, a compositor lie — no page can
      // see; the layer nudge on the element is the standing apology for it.
      const v = e.currentTarget;
      if (blindCheckedRef.current) return;
      blindCheckedRef.current = true;
      const rvfc = (
        v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }
      ).requestVideoFrameCallback;
      if (typeof rvfc === "function" && !frameSeenRef.current) {
        rvfc.call(v, () => {
          frameSeenRef.current = true;
          autopsyNote(url, "frame presented");
        });
      }
      const stillBlind = () => !frameSeenRef.current || probePaint(v) === "black";
      setTimeout(() => {
        if (!playingRef.current || v.paused) return;
        if (!stillBlind()) return;
        autopsyNote(url, "blind: sound without picture");
        if (!canvasModeRef.current) {
          // The remedy before the words. A codec gate would have skipped this
          // clip — the ledger and the runner's ffprobe both call it avc1 — so
          // what the stage can SEE decides: repaint through the canvas, the one
          // surface that composites honestly, and give it a grace of its own.
          canvasModeRef.current = true;
          setCanvasMode(true);
          setTimeout(() => {
            if (!playingRef.current) return;
            if (!stillBlind()) {
              autopsyNote(url, "canvas remedy painted");
              return;
            }
            // The canvas cannot prove pixels either: now the person is told, in
            // their own language, with three doors out.
            autopsyNote(url, "blind after the canvas remedy");
            setBlind(true);
            void maybeAutopsy("playing-blind", { url, dataSaver, stage: stageRef.current });
          }, frameGraceMs);
          return;
        }
        setBlind(true);
        void maybeAutopsy("playing-blind", { url, dataSaver, stage: stageRef.current });
      }, frameGraceMs);
    },
    onVolumeChange: (e) => setMuted(e.currentTarget.muted),
    onPause: () => {
      playingRef.current = false;
      playbackSampleRef.current = null;
    },
    onSeeking: () => {
      // A seek changes currentTime without watching the intervening frames.
      playbackSampleRef.current = null;
    },
    onSeeked: (e) => {
      const v = e.currentTarget;
      playbackSampleRef.current =
        !v.paused && !v.seeking && playingRef.current
          ? { currentTime: v.currentTime, at: performance.now() }
          : null;
    },
    onEnded: () => {
      playingRef.current = false;
      playbackSampleRef.current = null;
    },
    onWaiting: () => {
      playingRef.current = false;
      playbackSampleRef.current = null;
      autopsyNote(url, "waiting");
    },
    onError: () => {
      setVideoFailed(true);
      pulse("media", `error ${url.replace(/^\/api\/media\//, "")}`);
      autopsyNote(url, "error");
      void maybeAutopsy("error", { url, dataSaver, stage: stageRef.current });
    },
    className: `absolute inset-0 w-full h-full ${fitClass} bg-black ${
      loaded && !canvasMode ? "" : "opacity-0"
    }`,
  };

  return (
    <>
      <div
        ref={stageRef}
        data-post-media
        data-media-loaded={loaded ? "true" : "false"}
        data-media-shell={shell ? "true" : "false"}
        data-media-presenter={canvasMode ? "canvas" : "native"}
        data-media-paint={paintVerdict}
        data-media-wash={wash ? "true" : "false"}
        data-media-lqip={blur ? "true" : "false"}
        style={{
          aspectRatio: String(liveRatio ?? ratio),
          ...(wash ? { backgroundColor: wash } : null),
        }}
        className={`${stageClassName ?? "relative w-full overflow-hidden bg-zinc-900/70"} ${
          isImage && onOpen ? "cursor-zoom-in" : ""
        }`}
        {...(isImage && onOpen
          ? {
              role: "button" as const,
              tabIndex: 0,
              "aria-label": "View photo full screen",
              onClick: onOpen,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpen();
                }
              },
            }
          : isVideo
            ? { onClick: onTapVideo }
            : null)}
      >
        {!loaded &&
          !videoFailed &&
          (blur ? (
            // The photo itself, at 24 pixels and blurred past its own detail:
            // the shape, the palette AND the subject, arriving in the first
            // paint instead of after a hundred-kilobyte download. Scaled up a
            // touch so the blur has no transparent edge to show.
            <img
              data-lqip-layer
              src={blur}
              alt=""
              aria-hidden="true"
              onError={() => setLqipFailed(true)}
              className={`absolute inset-0 h-full w-full ${fitClass}`}
              style={{ filter: "blur(12px)", transform: "scale(1.08)" }}
            />
          ) : (
            // The promise that this post is not text-only: a box in the exact
            // shape the media will fill, so nothing moves when it lands. When
            // we measured the photo's colour it wears that instead of slate.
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
          ))}
        {videoFailed && (
          <div
            data-media-error
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-900/90 px-4 text-center"
          >
            <span className="text-xs font-semibold text-rose-300">
              This video could not load. Check your connection and try again.
            </span>
            <button
              type="button"
              data-media-retry
              onClick={() => {
                setVideoFailed(false);
                setRetryKey((k) => k + 1);
                // The key remount only reaches the plain <video> branch. In
                // the APK shell the presenter owns the element and a key
                // change never touches it — without this load() the shell's
                // "Try again" cleared the panel and left the dead element
                // exactly as dead (§36, rep__c5239978).
                reloadSource();
              }}
              className="rounded-full border border-rose-400/50 px-3 py-1 text-[11px] font-semibold text-rose-200"
            >
              Try again
            </button>
          </div>
        )}
        {stalled && (
          <div
            data-media-stall
            className="absolute inset-x-2 bottom-2 flex items-center justify-center gap-2 rounded-full bg-zinc-950/85 px-3 py-1.5 text-[11px] text-zinc-300"
          >
            <span>Still loading…</span>
            <a href="/diagnostics/video" className="font-semibold text-emerald-300 underline">
              Run the video probe
            </a>
          </div>
        )}
        {isImage ? (
          <img
            src={url}
            alt={alt || "Post media"}
            loading="lazy"
            decoding="async"
            onLoad={(e) => {
              adoptRatio(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
              setLoaded(true);
            }}
            className={`absolute inset-0 w-full h-full ${fitClass} transition-opacity duration-300 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : videoFrame ? (
          videoFrame(videoProps)
        ) : videoFailed ? null : (
          <video key={retryKey} {...videoProps} />
        )}
        {isVideo && canvasMode && !videoFailed && (
          <canvas
            ref={canvasRef}
            data-media-canvas
            aria-label={alt || "Video"}
            className={`pointer-events-none absolute inset-0 h-full w-full ${fitClass}`}
          />
        )}
        {isVideo && !videoFailed && views > 0 && (
          <span
            data-media-views
            aria-label={`${views} views`}
            className="pointer-events-none absolute left-2 top-2 z-10 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5 fill-none stroke-current stroke-2">
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
              <circle cx="12" cy="12" r="2.5" />
            </svg>
            {formatViews(views)}
          </span>
        )}
        {isVideo && shell && !videoFailed && (
          <button
            type="button"
            data-media-presenter-door
            aria-label={
              canvasMode ? "Use my phone's own player for videos" : "Present videos through the app's canvas"
            }
            onClick={(e) => {
              e.stopPropagation();
              if (canvasMode) {
                rememberPresenter("native");
                canvasModeRef.current = false;
                setCanvasMode(false);
                setOptOut(true);
                autopsyNote(url, "presenter: handed back to the phone's player");
              } else {
                rememberPresenter("canvas");
                nightRef.current = false;
                nightEvRef.current = { strikes: 0, firstTime: null, lastTime: null };
                setOptOut(false);
                canvasModeRef.current = true;
                setCanvasMode(true);
                autopsyNote(url, "presenter: canvas asked back");
              }
            }}
            className="absolute bottom-2 left-2 z-10 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white"
          >
            {canvasMode ? "Use my phone's player" : "Repaint in the app"}
          </button>
        )}
        {isVideo && !videoFailed && (
          // The speaker: a muted feed is every big feed's default, but silence
          // you cannot lift is the old disease wearing a new shirt. One tap,
          // no pause, no menu.
          <button
            type="button"
            data-media-sound
            aria-label={muted ? "Unmute the video" : "Mute the video"}
            onClick={(e) => {
              e.stopPropagation();
              const v = videoRef.current;
              if (!v) return;
              v.muted = !v.muted;
              setMuted(v.muted);
            }}
            className="absolute bottom-2 right-2 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/60 text-sm text-white"
          >
            {muted ? "🔇" : "🔊"}
          </button>
        )}
        {isVideo && needsTap && !blind && !videoFailed && (
          <div
            data-media-tap-to-play
            className="absolute inset-x-2 bottom-12 z-10 flex items-center justify-center rounded-full bg-zinc-950/85 px-3 py-1.5 text-center text-[11px] font-semibold text-zinc-100"
          >
            This phone refused to start it by itself — tap the picture to play
          </div>
        )}
        {isVideo && blind && (
          // Sound without picture is not a spinner's job: the stage says what
          // happened in the person's language and hands over three doors —
          // another player that can paint this format, the file itself, and a
          // repaint that re-hangs the video layer from scratch.
          <div
            data-media-blind
            className="absolute inset-x-2 bottom-12 z-10 flex flex-col items-center gap-2 rounded-xl bg-zinc-950/90 px-3 py-2 text-center"
          >
            <span className="text-[11px] font-semibold text-amber-200">
              Sound yes, picture no: this phone cannot paint this clip's picture format.
            </span>
            <span className="flex flex-wrap items-center justify-center gap-2">
              <a
                href={url}
                target="_blank"
                rel="noopener"
                className="rounded-full border border-amber-300/50 px-3 py-1 text-[11px] font-semibold text-amber-200"
              >
                Open in another player
              </a>
              <a
                href={url}
                download
                className="rounded-full border border-amber-300/50 px-3 py-1 text-[11px] font-semibold text-amber-200"
              >
                Save the file
              </a>
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setBlind(false);
                  frameSeenRef.current = false;
                  blindCheckedRef.current = false;
                  setRetryKey((k) => k + 1);
                }}
                className="rounded-full border border-amber-300/50 px-3 py-1 text-[11px] font-semibold text-amber-200"
              >
                Try repaint
              </button>
            </span>
          </div>
        )}
      </div>
      {isImage ? imageAddon : null}
    </>
  );
}

export default PostMedia;
