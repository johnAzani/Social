"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { PostMedia } from "./PostMedia";
import type { PostSlide } from "@/lib/post-media";

/**
 * The whole photo, on a black stage, one tap from anywhere a photo appears.
 *
 * The avatar lightbox learned the rules this component obeys: a stage bounded
 * in height (flex-1 min-h-0) with the image contained inside it. `max-*` alone
 * caps an image but never scales one up, and an unbounded stage letterboxes
 * nothing — together they are the difference between "fills the phone" and
 * "postage stamp in a void".
 *
 * A carousel opens here at the slide you tapped, and the swipe that moves you
 * through slides is the same swipe you already know: a horizontal thumb move
 * past a modest threshold. Escape closes; the backdrop closes; the cross
 * closes. Three doors out, because one door is a trap when the first one
 * fails under a thumb.
 */
export function PhotoViewer({
  slides,
  index,
  onClose,
}: {
  slides: PostSlide[];
  index: number;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState(Math.min(Math.max(index, 0), Math.max(slides.length - 1, 0)));
  const touchX = useRef<number | null>(null);
  /** A swipe must never double as a tap: stepping a slide and closing on the
   *  same gesture would make the viewer feel booby-trapped. */
  const swiped = useRef(false);

  const step = (delta: number) => {
    setCurrent((c) => Math.min(Math.max(c + delta, 0), slides.length - 1));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose]);

  // Lock the page behind: a viewer that scrolls the feed underneath is a
  // viewer fighting the thumb that opened it.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const slide = slides[current];
  if (!slide) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Photo ${current + 1} of ${slides.length}`}
      className="fixed inset-0 z-[90] bg-black flex flex-col"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => {
        touchX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const startX = touchX.current;
        touchX.current = null;
        if (startX === null) return;
        const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
        if (Math.abs(dx) > 48) {
          swiped.current = true;
          step(dx < 0 ? 1 : -1);
        }
      }}
    >
      <div
        className="flex items-center justify-between px-3 py-2 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-xs font-bold tabular-nums text-zinc-300">
          {current + 1} / {slides.length}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo"
          className="p-2 rounded-xl hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Bounded stage: flex-1 gives it the leftover height, min-h-0 lets it
          shrink; contain inside that is what makes the photo fill the phone
          instead of stamping it. */}
      {/* The stage IS the backdrop: the contained photo letterboxes inside it,
          so the black around the photo is exactly the tap-to-close surface —
          and on a photo this size, the photo itself too. */}
      <div
        className="flex-1 min-h-0 px-1 pb-2"
        onClick={() => {
          if (swiped.current) {
            swiped.current = false;
            return;
          }
          onClose();
        }}
      >
        <PostMedia
          url={slide.url}
          mime={slide.mime}
          width={slide.width}
          height={slide.height}
          bgColor={slide.bg_color}
          lqip={slide.lqip}
          fit="contain"
          stageClassName="relative w-full h-full overflow-hidden bg-black"
        />
      </div>

      {slides.length > 1 && (
        <div
          className="flex items-center justify-center gap-3 pb-4 text-white"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={current === 0}
            aria-label="Previous photo"
            className="p-2 rounded-xl hover:bg-white/10 disabled:opacity-30"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-1" aria-hidden="true">
            {slides.map((_, i) => (
              <span
                key={i}
                className={`rounded-full transition-all ${
                  i === current ? "w-4 h-1.5 bg-emerald-400" : "w-1.5 h-1.5 bg-zinc-500/60"
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={current === slides.length - 1}
            aria-label="Next photo"
            className="p-2 rounded-xl hover:bg-white/10 disabled:opacity-30"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default PhotoViewer;
