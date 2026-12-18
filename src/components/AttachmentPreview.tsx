// The thing a person sees between picking a file and committing to it.
//
// A phone reported the Create Post sheet as "not international level": pick a
// photo and the sheet answered with a sentence — "Attached image (image/jpeg)"
// — while the bytes had already uploaded out of sight. There was nothing to
// look at, nothing to play, nothing to weigh, and no way to catch picking the
// wrong file before paying for it.
//
// So this shows the bytes back: the image itself, the video's first frame with
// controls, a player for audio, an honest card for anything else — plus the
// file's name and true size, and a Remove that actually removes. It is
// deliberately presentational: WHO uploads, and when, belongs to the composer
// (the contract there is "never on pick"), and `busy` is how a composer says
// "your Post tap is pushing this up right now".
//
// Pinned by tests/composer-preview.mjs.

import React, { useEffect, useState } from "react";
import { FileText, ImageOff, Loader2, X } from "lucide-react";
import { formatBytes, kindNoun, kindOfMime, undecodableMessage } from "@/lib/media-format";
import { representativeVideoTime } from "./PostMedia";

/**
 * What replaces the picture when the browser cannot decode the bytes.
 *
 * Every markup test in the world passes on a torn-photo glyph, because the
 * image element is there with the right src — the pixels are what never arrive.
 * So the
 * failure gets words: the kind, the likely cause, and the fix. In a tile it has
 * to fit a tile, which is why the compact form is two short lines and the card
 * form carries the whole sentence.
 */
function Unavailable({ mime, noun, compact }: { mime: string; noun: string; compact: boolean }) {
  if (compact) {
    return (
      <div
        data-attach-unavailable
        className="w-full h-full flex flex-col items-center justify-center gap-0.5 px-1 text-center"
      >
        <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-200">{noun}</span>
        <span className="text-[9px] leading-tight text-rose-300">Can&apos;t open</span>
      </div>
    );
  }
  return (
    <div
      data-attach-unavailable
      className="w-full rounded-xl bg-black/40 px-4 py-6 flex flex-col items-center justify-center gap-1.5 text-center"
    >
      <ImageOff className="w-6 h-6 text-rose-300" aria-hidden="true" />
      <span className="text-xs font-bold text-rose-300">Can&apos;t preview this {noun.toLowerCase()}</span>
      <span className="text-[11px] text-zinc-300 max-w-sm">{undecodableMessage(mime)}</span>
    </div>
  );
}

export function AttachmentPreview({
  url,
  mime,
  name,
  size,
  onRemove,
  busy = false,
  compact = false,
}: {
  /** Where the bytes come from: an object URL before upload, an asset URL after. */
  url: string;
  mime: string;
  name: string;
  size: number;
  onRemove: () => void;
  /** True while a commit (Post / Send) is uploading this very file. */
  busy?: boolean;
  /** Tile form for a carousel strip: seven full cards would be a scroll of doom. */
  compact?: boolean;
}) {
  const kind = kindOfMime(mime);
  const noun = kindNoun(kind);
  // Raised by the media element's own error event: the browser tried the bytes
  // and could not open them. Reset when the url changes, because the single-item
  // card is reused across picks — without this, one photo the phone could not
  // read would condemn every photo picked after it.
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  // Until the person presses play, the paused element parks on the clip's face
  // (the middle frame); the first play rewinds to the top. A staged video
  // showing its intro card is a staged video showing the wrong picture.
  const startedRef = React.useRef(false);

  if (compact) {
    return (
      <div
        data-attach-preview
        data-attach-kind={kind}
        aria-busy={busy ? "true" : "false"}
        className="relative w-full h-full rounded-xl overflow-hidden bg-black/40 border border-zinc-700"
      >
        {kind === "image" ? (
          failed ? (
            <Unavailable mime={mime} noun={noun} compact />
          ) : (
            <img
              onError={() => setFailed(true)}
              src={url}
              alt={name}
              className="w-full h-full object-cover"
            />
          )
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[10px] font-bold uppercase tracking-wide text-zinc-300">
            {noun}
          </div>
        )}
        {busy && (
          <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          </div>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="absolute top-1 right-1 p-1 rounded-full bg-black/70 text-rose-300 hover:text-rose-200"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }
  // Bounded stage, whole file visible: object-contain on a capped height, the
  // same rule the photo viewer learned — a preview that crops is a preview
  // that can hide the mistake you were checking for.
  const stage = "w-full max-h-64 rounded-xl bg-black/40";

  return (
    <div
      data-attach-preview
      data-attach-kind={kind}
      aria-busy={busy ? "true" : "false"}
      className="relative rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 space-y-2"
    >
      {failed ? (
        <Unavailable mime={mime} noun={noun} compact={false} />
      ) : kind === "image" ? (
        <img
          onError={() => setFailed(true)}
          src={url}
          alt={name ? `Preview of ${name}` : "Preview of attached image"}
          decoding="async"
          className={`${stage} object-contain`}
        />
      ) : kind === "video" ? (
        // preload="metadata": enough for the middle frame and the duration,
        // not enough to pull a whole video across mobile data twice.
        <video
          onError={() => setFailed(true)}
          src={url}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            if (startedRef.current) return;
            try {
              e.currentTarget.currentTime = representativeVideoTime(e.currentTarget.duration);
            } catch {
              /* metadata-only: paint what arrived */
            }
          }}
          onPlay={(e) => {
            if (startedRef.current) return;
            startedRef.current = true;
            if (e.currentTarget.currentTime > 0) e.currentTarget.currentTime = 0;
          }}
          aria-label={name ? `Preview of ${name}` : "Preview of attached video"}
          className={stage}
        />
      ) : kind === "audio" ? (
        <audio
          onError={() => setFailed(true)}
          src={url}
          controls
          preload="metadata"
          aria-label={name ? `Preview of ${name}` : "Preview of attached audio"}
          className="w-full h-10"
        />
      ) : (
        <div className="flex items-center gap-2.5 rounded-xl bg-black/30 px-3 py-3">
          <FileText className="w-6 h-6 shrink-0 text-emerald-400" aria-hidden="true" />
          <span className="min-w-0 truncate text-xs">{name || "Attached file"}</span>
        </div>
      )}

      <div className="flex items-center gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
        <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">
          {noun}
        </span>
        {kind !== "file" && (
          <span className="min-w-0 truncate" title={name}>
            {name || "Unnamed file"}
          </span>
        )}
        <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">{formatBytes(size)}</span>
        <button
          type="button"
          data-attach-remove
          onClick={onRemove}
          disabled={busy}
          aria-label={`Remove attached ${noun.toLowerCase()}`}
          className="ml-auto shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg text-rose-500 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50 font-semibold"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" /> Remove
        </button>
      </div>

      {busy && (
        <span
          data-attach-busy
          className="absolute inset-0 rounded-2xl bg-black/45 flex items-center justify-center gap-2 text-xs font-semibold text-white"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Uploading…
        </span>
      )}
    </div>
  );
}

export default AttachmentPreview;
