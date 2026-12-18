"use client";

/**
 * A field probe for the one question four rounds of reports could not answer:
 * what does THIS phone's picker actually do for each input shape?
 *
 * The composer's photo input is `accept="image/*"` + `multiple`; the video input
 * is a concrete accept, single. On the device that reported the bug, videos
 * stage and photos vanish without a single event — no change, no cancel, no
 * visibilitychange. Every fix so far has been a sentence about a failure nobody
 * could observe. This page observes: four inputs, the four shapes in question,
 * and every event each one emits, written to the screen in type large enough to
 * screenshot from arm's length.
 *
 * It is deliberately a bare route with no auth and no link from the app: it is a
 * stethoscope, not a feature. Nothing uploads; nothing leaves the device.
 */

import React, { useEffect, useRef, useState } from "react";

type Probe = {
  tag: string;
  label: string;
  accept: string;
  multiple?: boolean;
};

const PROBES: Probe[] = [
  { tag: "A", label: "image/* + multiple (the composer's photo input)", accept: "image/*", multiple: true },
  { tag: "B", label: "image/* single", accept: "image/*" },
  { tag: "C", label: "jpeg/png/webp/gif single (the fallback input)", accept: "image/jpeg,image/png,image/webp,image/gif" },
  { tag: "D", label: "video/mp4,webm single (the input that works)", accept: "video/mp4,video/webm" },
];

export default function PickProbePage() {
  const [lines, setLines] = useState<string[]>([]);
  const refs = {
    A: useRef<HTMLInputElement | null>(null),
    B: useRef<HTMLInputElement | null>(null),
    C: useRef<HTMLInputElement | null>(null),
    D: useRef<HTMLInputElement | null>(null),
  };

  const log = (s: string) =>
    setLines((l) => [...l, `${new Date().toLocaleTimeString()}  ${s}`]);

  // React's onCancel never fires on a file input — cancel is bound natively,
  // exactly as the composer binds it. A probe that missed cancels could not
  // tell "backed out" from "dropped", which is the whole distinction at stake.
  useEffect(() => {
    const handlers = PROBES.map((p) => {
      const input = refs[p.tag as "A" | "B" | "C" | "D"].current;
      if (!input) return null;
      const onCancel = () => log(`${p.tag} cancel (backed out — normal, silent in the app)`);
      input.addEventListener("cancel", onCancel);
      return () => input.removeEventListener("cancel", onCancel);
    });
    return () => {
      for (const off of handlers) off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const stamp = () => new Date().toLocaleTimeString();
    const onFocus = () => setLines((l) => [...l, `${stamp()}  window focus`]);
    const onBlur = () => setLines((l) => [...l, `${stamp()}  window blur`]);
    const onVis = () =>
      setLines((l) => [...l, `${stamp()}  visibilitychange → ${document.visibilityState}`]);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const onChange = (tag: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    log(`${tag} change: ${files.length} file(s)`);
    if (!files.length) log(`${tag} → the picker answered with ZERO files`);
    for (const f of files.slice(0, 4)) {
      log(`${tag} → ${f.name} | type="${f.type || "(empty)"}" | ${f.size} bytes`);
    }
    e.target.value = "";
  };

  return (
    <main className="min-h-screen bg-[#0b141a] p-4 text-zinc-100">
      <h1 className="text-lg font-bold">Photo picker probe</h1>
      <p className="mt-1 text-xs text-zinc-400">
        Tap a button, choose ONE photo (or a clip for D), then come back. Every event is
        written below. Nothing uploads; nothing leaves this phone. Screenshot the whole
        page when you are done.
      </p>
      <pre data-probe-ua className="mt-3 whitespace-pre-wrap rounded-lg bg-black/40 p-2 text-[10px] text-zinc-400">
        {typeof navigator !== "undefined" ? navigator.userAgent : ""}
      </pre>
      <pre data-probe-bridge className="mt-1 whitespace-pre-wrap rounded-lg bg-black/40 p-2 text-[10px] text-zinc-400">
        {(() => {
          if (typeof window === "undefined") return "";
          const b = (window as unknown as { ElskuBridge?: { filePickerVersion?: () => number } }).ElskuBridge;
          if (!b) return "no ElskuBridge — this APK predates the fixed file ferry; photos use the single-select door";
          try {
            return `ElskuBridge present, filePickerVersion ${b.filePickerVersion?.()}`;
          } catch {
            return "ElskuBridge present but unreadable";
          }
        })()}
      </pre>

      <div className="mt-4 space-y-3">
        {PROBES.map((p) => (
          <section key={p.tag} className="rounded-xl border border-zinc-700 p-3">
            <div className="text-xs font-semibold text-emerald-300">
              {p.tag}. {p.label}
            </div>
            <button
              type="button"
              data-probe-button={p.tag}
              onClick={() => {
                log(`${p.tag} tap → opening picker`);
                (refs[p.tag as "A" | "B" | "C" | "D"].current as HTMLInputElement | null)?.click();
              }}
              className="mt-2 w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white active:scale-[0.98]"
            >
              Open picker {p.tag}
            </button>
            <input
              ref={refs[p.tag as "A" | "B" | "C" | "D"]}
              data-probe-input={p.tag}
              type="file"
              accept={p.accept}
              multiple={p.multiple}
              onChange={onChange(p.tag)}
              className="hidden"
            />
          </section>
        ))}
      </div>

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          data-probe-clear
          onClick={() => setLines([])}
          className="rounded-lg bg-zinc-700 px-3 py-1.5 text-xs font-semibold"
        >
          Clear log
        </button>
        <span className="text-[10px] text-zinc-500">{lines.length} line(s)</span>
      </div>
      <ol data-probe-log className="mt-2 space-y-1 rounded-xl bg-black/40 p-3 text-sm leading-snug">
        {lines.length === 0 ? (
          <li className="text-zinc-500">— nothing yet —</li>
        ) : (
          lines.map((l, i) => <li key={i}>{l}</li>)
        )}
      </ol>
    </main>
  );
}
