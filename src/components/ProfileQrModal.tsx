"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { X, Share2, Link2, Download, ScanLine } from "lucide-react";

const THEMES = [
  { bg: "from-sky-500 via-blue-600 to-violet-600", fg: "#1d4ed8", name: "Blue" },
  { bg: "from-fuchsia-500 via-pink-600 to-rose-500", fg: "#be185d", name: "Pink" },
  { bg: "from-emerald-500 via-teal-600 to-cyan-700", fg: "#0f766e", name: "Green" },
  { bg: "from-amber-400 via-orange-500 to-rose-500", fg: "#b45309", name: "Sunset" },
  { bg: "from-zinc-700 via-zinc-900 to-black", fg: "#111827", name: "Dark" },
];

/**
 * Instagram-style profile share screen: a scannable QR card for
 * <origin>/u/<username> on a colour-cycling gradient, with Share / Copy link /
 * Download actions.
 */
export default function ProfileQrModal({
  username,
  displayName,
  onClose,
  showToast,
  onScan,
}: {
  username: string;
  displayName: string;
  onClose: () => void;
  showToast: (msg: string) => void;
  onScan?: () => void;
}) {
  const [themeIdx, setThemeIdx] = useState(0);
  const [qrUrl, setQrUrl] = useState("");
  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/u/${encodeURIComponent(username)}` : "";
  const theme = THEMES[themeIdx % THEMES.length];

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(shareUrl, {
      margin: 1,
      width: 640,
      errorCorrectionLevel: "M",
      color: { dark: theme.fg, light: "#f8fafc" },
    })
      .then((url) => {
        if (!cancelled) setQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [shareUrl, theme.fg]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast("Profile link copied — paste it anywhere 🔗");
    } catch {
      showToast(shareUrl);
    }
  };

  const share = async () => {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${displayName} (@${username}) on Elsku`,
          text: `Follow @${username} on Elsku`,
          url: shareUrl,
        });
        return;
      } catch {
        return; // sheet dismissed
      }
    }
    await copyLink();
  };

  const download = () => {
    if (!qrUrl) return;
    const img = new Image();
    img.onload = () => {
      const W = 800;
      const H = 1000;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, 80, 70, 640, 640);
      ctx.fillStyle = theme.fg;
      ctx.font = "bold 62px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`@${username}`, W / 2, 830);
      ctx.fillStyle = "#64748b";
      ctx.font = "30px system-ui, sans-serif";
      ctx.fillText("Scan to view profile on Elsku", W / 2, 905);
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = `elsku-${username}-qr.png`;
      a.click();
      showToast("QR card saved to downloads 📥");
    };
    img.onerror = () => showToast("Could not build the QR card");
    img.src = qrUrl;
  };

  const action = (label: string, Icon: typeof Share2, onClick: () => void) => (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-2 flex-1 active:scale-95 transition">
      <span className="w-16 h-16 rounded-full border border-zinc-200 bg-white flex items-center justify-center shadow-sm">
        <Icon className="w-6 h-6 text-zinc-800" />
      </span>
      <span className="text-[11px] font-semibold text-zinc-700">{label}</span>
    </button>
  );

  return (
    <div className={`fixed inset-0 z-50 bg-gradient-to-br ${theme.bg} flex flex-col`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-4 pt-4">
        <button type="button" onClick={onClose} aria-label="Close QR code" className="p-2 text-white/90 hover:text-white">
          <X className="w-6 h-6" />
        </button>
        <button
          type="button"
          onClick={() => setThemeIdx((i) => (i + 1) % THEMES.length)}
          className="px-4 py-1.5 rounded-full border border-white/70 text-white text-[11px] font-extrabold uppercase tracking-widest hover:bg-white/10 active:scale-95 transition"
        >
          Color
        </button>
        {onScan ? (
          <button
            type="button"
            onClick={onScan}
            aria-label="Scan a QR code"
            title="Scan a QR code"
            className="p-2 text-white/80 hover:text-white active:scale-95 transition"
          >
            <ScanLine className="w-6 h-6" />
          </button>
        ) : (
          <span className="p-2 text-white/80" aria-hidden>
            <ScanLine className="w-6 h-6" />
          </span>
        )}
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-5 px-6 pb-10">
        <div className="w-full max-w-xs rounded-3xl bg-slate-50 p-6 shadow-2xl flex flex-col items-center gap-4">
          {qrUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qrUrl} alt={`QR code linking to @${username}'s Elsku profile`} className="w-56 h-56" />
          ) : (
            <div className="w-56 h-56 rounded-xl bg-zinc-200 animate-pulse" />
          )}
          <span className="text-xl font-black uppercase tracking-wide" style={{ color: theme.fg }}>
            @{username}
          </span>
        </div>

        <div className="w-full max-w-xs rounded-3xl bg-slate-50 p-4 shadow-2xl flex items-start gap-2">
          {action("Share profile", Share2, () => void share())}
          {action("Copy link", Link2, () => void copyLink())}
          {action("Download", Download, download)}
        </div>

        <p className="text-[11px] text-white/80 text-center">
          Scanning or opening the link shows {displayName}’s public Elsku profile.
        </p>
      </div>
    </div>
  );
}
