import type { Metadata } from "next";
import Link from "next/link";
import { APK_UPDATE } from "@/lib/appConfig";
import { BRAND_NAME, FROZEN_IDENTIFIERS } from "@/lib/brand";
import canary from "@/generated/app-update.json";

export const metadata: Metadata = {
  title: `Update ${BRAND_NAME} for Android`,
  description: `Get the latest ${BRAND_NAME} APK — signed release build, what's new, and how to install.`,
  alternates: { canonical: "/update" },
};

const steps = [
  {
    n: "1",
    t: "Download the file",
    d: "Tap the button below. The APK downloads from the official Elsku release on GitHub — the same artifact every check verifies.",
  },
  {
    n: "2",
    t: "Allow this source once",
    d: "Android will ask once to allow installs from your browser. That is normal for apps installed outside the Play Store.",
  },
  {
    n: "3",
    t: "Install over the old app",
    d: "Open the downloaded file and tap Update. Same signature, same package — your account, chats and data stay exactly where they are.",
  },
];

export default function UpdatePage() {
  const ready = canary.available === true;
  return (
    <main className="min-h-screen bg-[#0b141a] text-zinc-100">
      <div className="max-w-md mx-auto px-5 py-10">
        {/* Mark */}
        <div className="relative flex justify-center">
          <div
            aria-hidden="true"
            className="absolute top-3 w-28 h-28 rounded-full bg-emerald-500/25 blur-2xl"
          />
          <img
            src="/icons/icon-192.png"
            alt={`${BRAND_NAME} app icon`}
            className="relative w-24 h-24 rounded-[22px] shadow-[0_16px_48px_-12px_rgba(16,185,129,0.55)]"
          />
        </div>

        <h1 className="mt-5 text-center text-3xl font-black tracking-tight text-white">
          Update {BRAND_NAME}
        </h1>
        <p className="mt-1 text-center text-sm text-zinc-400">
          Android · version{" "}
          <span className="text-emerald-300 font-semibold">v{APK_UPDATE.versionName}</span>
        </p>

        <div className="mt-4 flex justify-center">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              ready
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-amber-500/40 bg-amber-500/10 text-amber-300"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${ready ? "bg-emerald-400" : "bg-amber-400"}`}
            />
            {ready ? "Signed build ready to download" : "New build still publishing — check back in a few minutes"}
          </span>
        </div>

        {/* What's new */}
        <section className="mt-8 rounded-3xl border border-[#222e35] bg-[#111b21] p-5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-300">
            What&apos;s new
          </h2>
          <ul className="mt-3 space-y-3">
            {APK_UPDATE.notes.map((note) => (
              <li key={note} className="flex gap-2.5 text-sm text-zinc-300 leading-relaxed">
                <span aria-hidden="true" className="text-emerald-400 mt-0.5">
                  ✦
                </span>
                {note}
              </li>
            ))}
          </ul>
        </section>

        {/* Download */}
        {ready ? (
          <a
            href={APK_UPDATE.downloadUrl}
            download={FROZEN_IDENTIFIERS.apkArtifact}
            className="mt-6 flex items-center justify-center gap-2 w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-400 to-teal-400 text-emerald-950 font-black text-base tracking-tight shadow-[0_12px_40px_-12px_rgba(16,185,129,0.7)] active:scale-[0.99] transition"
          >
            Download v{APK_UPDATE.versionName} APK
          </a>
        ) : (
          <span className="mt-6 flex items-center justify-center w-full py-4 rounded-2xl bg-zinc-800/60 text-zinc-500 font-bold text-base">
            Download unavailable right now
          </span>
        )}
        <p className="mt-3 text-center text-[11px] leading-relaxed text-zinc-500">
          Official release build · signed with the Elsku release key ·
          hosted on GitHub Releases ({FROZEN_IDENTIFIERS.apkArtifact})
        </p>

        {/* How to install */}
        <section className="mt-8 rounded-3xl border border-[#222e35] bg-[#111b21] p-5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
            How to install
          </h2>
          <ol className="mt-4 space-y-4">
            {steps.map((s) => (
              <li key={s.n} className="flex gap-3">
                <span className="shrink-0 w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-black flex items-center justify-center">
                  {s.n}
                </span>
                <div>
                  <p className="text-sm font-semibold text-zinc-200">{s.t}</p>
                  <p className="mt-0.5 text-xs text-zinc-500 leading-relaxed">{s.d}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-[11px] text-zinc-500 leading-relaxed">
            First time installing Elsku? Same three steps — Android simply
            treats it as a new app instead of an update.
          </p>
        </section>

        <div className="mt-8 text-center">
          <Link href="/" className="text-sm font-semibold text-emerald-300 hover:text-emerald-200">
            ← Back to {BRAND_NAME}
          </Link>
        </div>
      </div>
    </main>
  );
}
