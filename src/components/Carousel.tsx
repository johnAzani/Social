"use client";

import React, { useRef, useState } from "react";
import { PostMedia } from "./PostMedia";
import type { PostSlide } from "@/lib/post-media";

/**
 * A row of photos you move through with your thumb, the way every phone has
 * taught a thumb to move.
 *
 * Scroll-snap does the work: no library, no gesture maths, and it degrades to
 * a plain scrollable row on any browser that does not know snap (which is
 * none, but the point is that nothing here can break into a blank box). The
 * counter and the dots are the answer to "how many are there and where am I"
 * — a carousel without them is a pile of photos with no edges.
 *
 * Tapping a slide opens the full-screen viewer at that slide; the viewer and
 * the carousel share one index language, so what you tapped is what you get.
 */
export function Carousel({
  slides,
  dataSaver = false,
  onOpen,
}: {
  slides: PostSlide[];
  dataSaver?: boolean;
  /** Open the full-screen viewer at slide i. */
  onOpen: (index: number) => void;
}) {
  const [index, setIndex] = useState(0);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const handleScroll = () => {
    const el = trackRef.current;
    if (!el || el.clientWidth === 0) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    if (next !== index && next >= 0 && next < slides.length) setIndex(next);
  };

  return (
    <div className="relative" data-carousel data-slides={slides.length}>
      <div
        ref={trackRef}
        onScroll={handleScroll}
        className="flex overflow-x-auto snap-x snap-mandatory scroll-smooth rounded-xl overscroll-x-contain"
        aria-label={`Photo carousel, ${slides.length} photos`}
      >
        {slides.map((s, i) => (
          <div key={`${s.url}-${i}`} className="snap-center shrink-0 w-full">
            <PostMedia
              url={s.url}
              mime={s.mime}
              width={s.width}
              height={s.height}
              bgColor={s.bg_color}
              lqip={s.lqip}
              dataSaver={dataSaver}
              onOpen={() => onOpen(i)}
            />
          </div>
        ))}
      </div>

      {/* The counter sits where a thumb does not: top-right, out of the swipe. */}
      <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-bold tabular-nums pointer-events-none">
        {index + 1} / {slides.length}
      </div>

      {slides.length > 1 && (
        <div className="flex items-center justify-center gap-1 mt-1.5" aria-hidden="true">
          {slides.map((_, i) => (
            <span
              key={i}
              className={`rounded-full transition-all ${
                i === index ? "w-4 h-1.5 bg-emerald-400" : "w-1.5 h-1.5 bg-zinc-500/60"
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default Carousel;
