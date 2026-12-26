"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

/**
 * Crop and rotate, in-app, for avatar and cover uploads — the step Android
 * users expect from the system picker ("Crop and rotate" with a round frame
 * and a rotate button) and which this app never had: a photo went straight
 * from the file picker to the upload, so people could not centre a face or
 * keep a horizon level.
 *
 * One finger pans, two fingers pinch, the slider and buttons cover the same
 * ground for mouse and keyboard users, rotate turns 90° a step. The frame is
 * the contract: a circle for the avatar (1:1), a banner rectangle for the
 * cover (3:1, the ratio the profile banner actually displays), and the image
 * can never be moved or zoomed out far enough to leave the frame showing
 * background — the clamp is the feature.
 *
 * Saving re-draws exactly what the frame shows onto an export canvas
 * (512×512 avatar, 1280×427 cover) and hands back a JPEG blob, already at
 * upload size, so the upload path needs no second compression pass.
 */
export default function ImageCropModal({
  file,
  shape,
  aspect,
  outWidth,
  title,
  error,
  zIndexClass = "z-[60]",
  onCancel,
  onSave,
}: {
  file: File | Blob;
  /** circle = avatar, rect = cover. */
  shape: "circle" | "rect";
  /** crop window width / height. */
  aspect: number;
  /** export width in px; height follows the aspect. */
  outWidth: number;
  title: string;
  /** Why the last Save was refused, shown above the button: the editor
      covers the sheet, so the sheet's alert banner alone would be invisible
      to the person staring at the crop. */
  error?: string;
  /** Optional stacking layer when the editor is opened from another modal. */
  zIndexClass?: string;
  onCancel: () => void;
  onSave: (blob: Blob) => void | Promise<void>;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [rot, setRot] = useState(0);
  const [scale, setScale] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  // Failures the EDITOR itself causes (as opposed to `error`, which is the
  // app telling the editor why an upload was refused). Both render in the
  // same alert above Save.
  const [localError, setLocalError] = useState("");
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number; mid: { x: number; y: number }; off: { x: number; y: number } } | null>(null);

  // Load the picked file; a format this browser cannot decode must say so
  // instead of showing an empty stage.
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => setImg(image);
    image.onerror = () => setLoadFailed(true);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Measure the stage: the crop window and every clamp derive from it.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setStage({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The crop window: the largest rect of `aspect` inside the stage, padded.
  const win = useMemo(() => {
    if (!stage.w || !stage.h) return { w: 0, h: 0 };
    const pad = 16;
    let w = stage.w - pad * 2;
    let h = w / aspect;
    if (h > stage.h - pad * 2) {
      h = stage.h - pad * 2;
      w = h * aspect;
    }
    return { w, h };
  }, [stage, aspect]);

  // Base fit (scale 1, no rotation): the image contained in the stage.
  const base = useMemo(() => {
    if (!img || !stage.w || !stage.h) return { w: 0, h: 0, f: 0 };
    const f = Math.min(stage.w / img.width, stage.h / img.height);
    return { w: img.width * f, h: img.height * f, f };
  }, [img, stage]);

  // Visual footprint of the laid-out box after rotation, at scale 1.
  const footprint = useCallback(
    (rotation: number) => (rotation % 180 === 0 ? { w: base.w, h: base.h } : { w: base.h, h: base.w }),
    [base]
  );

  // The image must always COVER the window: that floor is the minimum zoom.
  const minScale = useMemo(() => {
    const fp = footprint(rot);
    if (!fp.w || !fp.h || !win.w || !win.h) return 1;
    return Math.max(win.w / fp.w, win.h / fp.h, 0.0001);
  }, [footprint, rot, win]);
  const maxScale = minScale * 6;

  const clamp = useCallback(
    (rotation: number, s: number, o: { x: number; y: number }) => {
      const fp = footprint(rotation);
      const vw = fp.w * s;
      const vh = fp.h * s;
      return {
        x: Math.max(-(vw - win.w) / 2, Math.min((vw - win.w) / 2, o.x)),
        y: Math.max(-(vh - win.h) / 2, Math.min((vh - win.h) / 2, o.y)),
      };
    },
    [footprint, win]
  );

  // Re-clamp whenever rotation, zoom or the window moves under the image.
  // A plain effect (not a setState updater — updaters must stay pure): the
  // clamp is idempotent, so running it on every scale change costs nothing.
  useEffect(() => {
    const s = Math.max(minScale, Math.min(maxScale, scale));
    if (s !== scale) setScale(s);
    setOff((o) => clamp(rot, s, o));
  }, [minScale, maxScale, rot, clamp, scale]);

  // Land covering the window, once, when the image and the stage are both
  // known: a portrait photo in a banner frame starts zoomed to the floor
  // instead of showing gaps. Rotation keeps the chosen zoom — the clamp
  // above is what keeps it legal.
  const landedRef = useRef(false);
  useEffect(() => {
    if (!img || !win.w || !base.w || landedRef.current) return;
    landedRef.current = true;
    setScale(Math.max(win.w / base.w, win.h / base.h));
    setOff({ x: 0, y: 0 });
  }, [img, win, base]);

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        scale,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        off,
      };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const prev = pointers.current.get(e.pointerId)!;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const p = pinch.current;
      const s = Math.max(minScale, Math.min(maxScale, (p.scale * dist) / (p.dist || 1)));
      const o = clamp(rot, s, { x: p.off.x + (mid.x - p.mid.x), y: p.off.y + (mid.y - p.mid.y) });
      setScale(s);
      setOff(o);
    } else if (pointers.current.size === 1) {
      setOff((o) => clamp(rot, scale, { x: o.x + (e.clientX - prev.x), y: o.y + (e.clientY - prev.y) }));
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const zoomBy = (factor: number) => {
    const s = Math.max(minScale, Math.min(maxScale, scale * factor));
    setScale(s);
    setOff((o) => clamp(rot, s, o));
  };

  const rotate = () => {
    setRot((r) => (r + 270) % 360);
  };

  // Export exactly what the frame shows: replay the transform onto a canvas
  // sized to the output, window-centred, then hand back the JPEG.
  const save = () => {
    if (saving) return;
    // Every way out of this handler must SAY something. A click that dies
    // quietly (unmeasured window, no canvas context, toBlob handing back null
    // on a low-memory phone) looks exactly like the server refusing without a
    // reason — the user taps Save, the spinner stops, nothing happens, and the
    // app gets blamed for silence it never explained.
    if (!img || !win.w) {
      setLocalError("The editor is still measuring your screen — try Save again.");
      return;
    }
    setSaving(true);
    setLocalError("");
    const outH = Math.round(outWidth / aspect);
    const k = outWidth / win.w;
    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setSaving(false);
      setLocalError("This device could not open a canvas to prepare the image. Close other apps and try again.");
      return;
    }
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, outWidth, outH);
    ctx.save();
    ctx.translate(outWidth / 2 + off.x * k, outH / 2 + off.y * k);
    ctx.rotate((rot * Math.PI) / 180);
    const s2 = base.f * scale * k;
    ctx.scale(s2, s2);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();
    canvas.toBlob(
      (blob) => {
        setSaving(false);
        if (!blob) {
          // toBlob returns null when the device cannot encode the canvas
          // (memory pressure, tainted canvas). Previously the Save click just
          // stopped here with no word at all.
          setLocalError("This device could not prepare the image file. Try again, or pick a different photo.");
          return;
        }
        try {
          const result = onSave(blob);
          if (result && typeof (result as Promise<void>).catch === "function") {
            (result as Promise<void>).catch(() =>
              setLocalError("Something interrupted the upload before it could report back — try again.")
            );
          }
        } catch {
          setLocalError("Something interrupted the upload before it could report back — try again.");
        }
      },
      "image/jpeg",
      0.86
    );
  };

  return (
    // stopPropagation is not decoration: this overlay is a full-screen dialog
    // that hosts sometimes nest BESIDE their own click-stopping panel (the
    // profile sheet did). Without containment, every tap in here — Save
    // included — bubbles to a click-to-dismiss backdrop and unmounts the
    // editor, and any explanation it was showing, in the same tick.
    <div
      className={`fixed inset-0 ${zIndexClass} bg-black flex flex-col`}
      role="dialog"
      aria-label={title}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-4 py-3 shrink-0">
        <button type="button" onClick={onCancel} aria-label="Cancel crop" className="p-1 text-zinc-200">
          <X className="w-5 h-5" />
        </button>
        <h3 className="font-bold text-zinc-100">{title}</h3>
        <button
          type="button"
          onClick={rotate}
          aria-label="Rotate 90 degrees"
          title="Rotate"
          className="p-1 text-zinc-200 active:scale-95 transition"
        >
          <RotateCcw className="w-5 h-5" />
        </button>
      </div>

      <div
        ref={stageRef}
        className="relative flex-1 min-h-0 overflow-hidden touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.08 : 0.92)}
      >
        {loadFailed ? (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-zinc-300">
            This device could not open that image. Try a JPG or PNG.
          </div>
        ) : img && base.w ? (
          <>
            <img
              src={img.src}
              alt=""
              draggable={false}
              className="absolute left-1/2 top-1/2 max-w-none"
              style={{
                width: base.w,
                height: base.h,
                marginLeft: -base.w / 2,
                marginTop: -base.h / 2,
                transform: `translate(${off.x}px, ${off.y}px) rotate(${rot}deg) scale(${scale})`,
              }}
            />
            <div
              className="absolute left-1/2 top-1/2 pointer-events-none"
              style={{
                width: win.w,
                height: win.h,
                marginLeft: -win.w / 2,
                marginTop: -win.h / 2,
                borderRadius: shape === "circle" ? "50%" : 12,
                boxShadow: "0 0 0 9999px rgba(0,0,0,0.65)",
                border: "1px solid rgba(255,255,255,0.85)",
              }}
            />
          </>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-400">Opening…</div>
        )}
      </div>

      <div className="shrink-0 px-5 pb-5 pt-4 space-y-4 bg-zinc-900/95">
        <div className="flex items-center gap-3">
          <ZoomOut className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
          <input
            type="range"
            min={minScale}
            max={maxScale}
            step={0.01}
            value={scale}
            onChange={(e) => {
              const s = Number(e.target.value);
              setScale(s);
              setOff((o) => clamp(rot, s, o));
            }}
            aria-label="Zoom"
            className="w-full accent-emerald-500"
          />
          <ZoomIn className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
        </div>
        {(error || localError) && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-400"
          >
            {error || localError}
          </div>
        )}
        <button
          type="button"
          onClick={save}
          disabled={!img || saving}
          className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold"
        >
          {saving ? "Preparing…" : shape === "circle" ? "Save as profile picture" : "Save as cover"}
        </button>
      </div>
    </div>
  );
}
