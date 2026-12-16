"use client";

import React, { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { X, Upload, ScanLine } from "lucide-react";

type BarcodeDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
};

/**
 * Full-screen QR scanner: live camera decoding (native BarcodeDetector when
 * the browser has it, jsQR otherwise) plus an upload-an-image fallback for
 * devices without a camera or when permission is denied.
 */
export default function QrScannerModal({
  onResult,
  onClose,
  showToast,
}: {
  onResult: (value: string) => void;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const doneRef = useRef(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState("");

  const stop = () => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const handleValue = (value: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    stop();
    onResult(value);
  };

  const tick = async () => {
    if (doneRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video && canvas && video.readyState >= video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        let code: string | null = null;
        if (detectorRef.current) {
          try {
            const codes = await detectorRef.current.detect(video);
            if (codes && codes.length > 0) code = codes[0].rawValue;
          } catch {
            // fall through to jsQR
          }
        }
        if (!code) {
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const res = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
          if (res && res.data) code = res.data;
        }
        if (code) {
          handleValue(code);
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const BD = (window as unknown as {
        BarcodeDetector?: {
          new (opts: { formats: string[] }): BarcodeDetectorLike;
          getSupportedFormats(): Promise<string[]>;
        };
      }).BarcodeDetector;
      if (BD) {
        try {
          const supported = await BD.getSupportedFormats();
          if (supported.includes("qr_code")) detectorRef.current = new BD({ formats: ["qr_code"] });
        } catch {
          // no native detector — jsQR covers us
        }
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser has no camera access — upload a QR image instead.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        setError("Camera permission denied — upload a QR image instead.");
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      URL.revokeObjectURL(url);
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const res = jsQR(data.data, data.width, data.height);
      if (res && res.data) handleValue(res.data);
      else showToast("No QR code found in that image");
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast("Could not read that image");
    };
    img.src = url;
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black flex flex-col"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-4 py-3">
        <button type="button" onClick={onClose} aria-label="Close scanner" className="p-2 text-zinc-300 hover:text-white">
          <X className="w-6 h-6" />
        </button>
        <span className="text-[11px] font-extrabold uppercase tracking-widest text-zinc-300 flex items-center gap-1.5">
          <ScanLine className="w-4 h-4" /> Scan QR code
        </span>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          aria-label="Upload a QR image"
          title="Upload a QR image"
          className="p-2 text-zinc-300 hover:text-white"
        >
          <Upload className="w-5 h-5" />
        </button>
        <input ref={fileRef} type="file" accept="image/*" onChange={onFile} className="hidden" />
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <video ref={videoRef} playsInline muted className="absolute inset-0 w-full h-full object-cover" />
        <canvas ref={canvasRef} className="hidden" />
        {/* Viewfinder */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="relative w-64 h-64">
            <span className="absolute -top-1 -left-1 w-10 h-10 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
            <span className="absolute -top-1 -right-1 w-10 h-10 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
            <span className="absolute -bottom-1 -left-1 w-10 h-10 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
            <span className="absolute -bottom-1 -right-1 w-10 h-10 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
          </div>
        </div>
        {error && (
          <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-2xl bg-zinc-900/95 border border-zinc-700 p-4 text-center space-y-3">
            <p className="text-xs text-zinc-300">{error}</p>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold uppercase tracking-wide"
            >
              Upload QR image
            </button>
          </div>
        )}
      </div>

      <p className="px-6 py-4 text-center text-[11px] text-zinc-400">
        Point the camera at a Elsku QR code — profiles, polls, quizzes, events and group invites open automatically.
      </p>
    </div>
  );
}
