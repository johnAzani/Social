"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Smartphone, ShieldCheck, WifiOff, MessageCircle, ArrowLeft, CheckCircle2 } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const APK_DOWNLOAD_URL =
  "https://github.com/johnAzani/Social/releases/download/android-latest/Elsku-Android.apk";

export default function DownloadPage() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [apkStatus, setApkStatus] = useState<"checking" | "available" | "pwa_only">("checking");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    // Check if a signed /elsku.apk binary has been uploaded to public/elsku.apk
    fetch("/elsku.apk", { method: "HEAD" })
      .then((res) => setApkStatus(res.ok ? "available" : "pwa_only"))
      .catch(() => setApkStatus("pwa_only"));

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstalled(true);
        setDeferredPrompt(null);
      }
    } else {
      setNotice("Tap the Chrome menu (⋮) in the top right → tap 'Install app' or 'Add to Home screen'.");
    }
  };

  return (
    <div className="min-h-screen bg-[#0b141a] text-[#e9edef] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-[#111b21] border-b border-[#222e35]">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold text-emerald-400 hover:text-emerald-300">
            <ArrowLeft className="w-4 h-4" /> Back to Elsku
          </Link>
          <div className="flex items-center gap-2 font-black">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#00a884] to-[#25d366] flex items-center justify-center text-white text-xs">
              K
            </span>
            <span>Elsku for Android</span>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto w-full px-4 py-8 space-y-6 flex-1">
        {/* Hero Card */}
        <section className="rounded-3xl bg-[#111b21] border border-[#222e35] p-6 text-center space-y-4">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-[#00a884] to-[#25d366] flex items-center justify-center shadow-lg">
            <Smartphone className="w-9 h-9 text-white" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-black tracking-tight">Install Elsku on Android</h1>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">
              Fast, lightweight, offline-first social app built for Android. Zero bloat, works on 3G, and stays signed in even with 0MB data.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
            <a
              href={APK_DOWNLOAD_URL}
              download="Elsku-Android.apk"
              className="flex-1 py-3.5 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg"
            >
              <Download className="w-4 h-4" /> Download Elsku APK (Android)
            </a>
            <button
              type="button"
              onClick={handleInstallPwa}
              className="flex-1 py-3.5 px-5 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 font-bold text-sm flex items-center justify-center gap-2"
            >
              {installed ? (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Elsku Installed!
                </>
              ) : (
                <>
                  <Smartphone className="w-4 h-4" /> Instant Web App Install
                </>
              )}
            </button>
          </div>

          {notice && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300">
              {notice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Verified &amp; Safe</span>
            <span className="flex items-center gap-1"><WifiOff className="w-3.5 h-3.5 text-emerald-400" /> Offline-First</span>
            <span className="flex items-center gap-1"><MessageCircle className="w-3.5 h-3.5 text-emerald-400" /> WhatsApp-Style Chat</span>
          </div>
        </section>

        {/* How to Install Steps */}
        <section className="rounded-2xl bg-[#111b21] border border-[#222e35] p-5 space-y-3">
          <h2 className="text-sm font-bold text-emerald-400 uppercase tracking-wider">How to Install on Your Phone</h2>
          <ol className="space-y-2.5 text-xs text-zinc-300 list-decimal list-inside">
            <li>
              <strong className="text-white">Android (Chrome):</strong> Tap the green{" "}
              <strong className="text-emerald-400">Install Android App</strong> button above — or tap Chrome&apos;s{" "}
              <strong>⋮ menu → Install app</strong>. Elsku installs directly onto your home screen like a native app.
            </li>
            <li>
              <strong className="text-white">Direct APK File:</strong> If you download the <code>.apk</code> file, tap it in your Downloads folder and allow{" "}
              <em>&ldquo;Install from this source&rdquo;</em> when Android asks.
            </li>
            <li>
              <strong className="text-white">iPhone (Safari):</strong> Tap the <strong>Share</strong> icon at the bottom →{" "}
              <strong>Add to Home Screen</strong>.
            </li>
          </ol>
        </section>
      </main>
    </div>
  );
}
