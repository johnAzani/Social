"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

/**
 * Clamp long rich text to N lines with a "See more / See less" toggle.
 * Works on any mixed inline children (links, hashtag buttons, plain text).
 * Toggle only renders when the content actually overflows.
 */
export default function SeeMoreText({
  children,
  lines = 4,
  className = "",
  buttonClassName = "",
}: {
  children: React.ReactNode;
  lines?: number;
  className?: string;
  buttonClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  const recalc = useCallback(() => {
    const el = ref.current;
    if (!el || expanded) return; // while expanded, keep the last known answer
    setOverflowing(el.scrollHeight > el.clientHeight + 2);
  }, [expanded]);

  useEffect(() => {
    recalc();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [recalc, children]);

  return (
    <div>
      <div
        ref={ref}
        className={className}
        style={
          expanded
            ? undefined
            : {
                display: "-webkit-box",
                WebkitLineClamp: lines,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }
        }
      >
        {children}
      </div>
      {(overflowing || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className={
            buttonClassName ||
            "mt-1 text-[11px] font-bold text-emerald-400 hover:text-emerald-300 transition"
          }
        >
          {expanded ? "See less" : "See more"}
        </button>
      )}
    </div>
  );
}
