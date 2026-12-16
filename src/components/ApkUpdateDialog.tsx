"use client";

import React, { useEffect, useState } from "react";
import { Download, X, Smartphone, ShieldCheck, Loader2 } from "lucide-react";

/**
 * "Update available" dialog — shown ONLY to the Android APK (WebView wrapper).
 *
 * Rules (all must hold):
 *   1. window.AndroidPush bridge exists (we're inside the Elsku APK, not a browser)
 *   2. /api/app/config says the latest APK asset is actually downloadable (apk ready)
 *   3. the running APK's versionCode is lower than the published one
 *   4. the user hasn't tapped "Later" this session
 *
 * Old APKs (≤ 1.1.0) have no version bridge — they're treated as versionCode 2.
 * Tapping "Update" opens the release asset in the system browser, which
 * downloads the APK for sideloading (Android shows the install prompt).
 */
export default function ApkUpdateDialog() {
  const [update, setUpdate] = useState<{
    versionCode: number;
    versionName: string;
    downloadUrl: string;
    notes: string[];
  } | null>(null);
  const [runningName, setRunningName] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (sessionStorage.getItem("elsku.apkUpdate.later") === "1") return;
    } catch {
      // storage unavailable — proceed
    }

    const bridge = (
      window as unknown as {
        AndroidPush?: { getAppVersionCode?: () => number; getAppVersionName?: () => string };
      }
    ).AndroidPush;
    if (!bridge) return; // regular browser / PWA — never show

    // Old APKs have no version methods; 1.1.0 = versionCode 2
    let running = 2;
    try {
      const v = bridge.getAppVersionCode?.();
      if (typeof v === "number" && Number.isFinite(v) && v > 0) running = v;
      setRunningName(String(bridge.getAppVersionName?.() || ""));
    } catch {
      running = 2;
    }

    let cancelled = false;
    fetch("/api/app/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.update) return;
        const u = d.update as {
          versionCode: number;
          versionName: string;
          downloadUrl: string;
          available: boolean;
          notes?: string[];
        };
        if (u.available && running < Number(u.versionCode || 0)) {
          setUpdate({
            versionCode: u.versionCode,
            versionName: String(u.versionName || ""),
            downloadUrl: String(u.downloadUrl || ""),
            notes: Array.isArray(u.notes) ? u.notes.slice(0, 4) : [],
          });
        }
      })
      .catch(() => {
        // config unreachable — never block or nag blindly
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!update) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem("elsku.apkUpdate.later", "1");
    } catch {
      // ignore
    }
    setUpdate(null);
  };

  const startUpdate = () => {
    setLoading(true);
    // Navigate in-app to the designed update page (elsku.com/update): the
    // WebView keeps elsku.com hosts in-app, so the user stays inside Elsku,
    // sees what's new and the install steps, and downloads the signed APK
    // from there — never a raw GitHub release page.
    window.location.href = "/update";
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-3 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Update available"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div
        className="w-full max-w-sm rounded-3xl border border-emerald-500/30 bg-gradient-to-b from-[#10241d] to-[#071410] text-white shadow-[0_24px_80px_-20px_rgba(16,185,129,0.45)] overflow-hidden animate-[apkUpdateIn_220ms_ease-out]"
        onClick={(e) => e.stopPropagation()}
      >
        <style>{`@keyframes apkUpdateIn { from { opacity: 0; transform: translateY(18px) scale(0.97); } to { opacity: 1; transform: none; } }`}</style>
        <div className="relative p-5 pb-4">
          <button
            onClick={dismiss}
            aria-label="Not now"
            className="absolute right-4 top-4 p-1.5 rounded-full text-emerald-100/50 hover:text-white hover:bg-white/5 transition"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center shadow-lg shadow-emerald-500/30">
            <Smartphone className="w-6 h-6 text-emerald-950" />
          </div>
          <h2 className="mt-3 text-lg font-black tracking-tight">Update Elsku</h2>
          <p className="mt-0.5 text-xs text-emerald-100/70">
            {runningName ? `You're on v${runningName}. ` : "You're on an older version. "}
            <span className="text-emerald-300 font-semibold">v{update.versionName}</span> is ready to install.
          </p>

          {update.notes.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {update.notes.map((note) => (
                <li key={note} className="flex items-start gap-1.5 text-[11px] text-emerald-100/80">
                  <span className="text-emerald-400 mt-0.5">✦</span>
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 flex items-center gap-1.5 text-[10px] text-emerald-100/50">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            Official APK from johnAzani/Social GitHub Releases · verified on every check
          </div>
        </div>

        <div className="px-5 pb-5 flex gap-2">
          <button
            onClick={dismiss}
            className="flex-1 py-3 rounded-2xl border border-white/10 text-xs font-bold text-emerald-100/70 hover:bg-white/5 transition"
          >
            Later
          </button>
          <button
            onClick={startUpdate}
            disabled={loading}
            className="flex-[1.4] py-3 rounded-2xl bg-gradient-to-r from-emerald-400 to-teal-300 text-emerald-950 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 disabled:opacity-70 active:scale-[0.98] transition"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {loading ? "Opening…" : "Update now"}
          </button>
        </div>
      </div>
    </div>
  );
}
