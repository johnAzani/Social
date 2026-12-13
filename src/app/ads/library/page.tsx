"use client";

/**
 * Public ad transparency library (Meta Ad Library / EU DSA style): everyone can
 * see which ads are running on Elsku, who paid for them, which targeting they
 * use and roughly how many people they reached. No spend or viewer data.
 */
import React, { useEffect, useState } from "react";
import { Megaphone, Search } from "lucide-react";

type LibraryAd = {
  id: string;
  advertiser: string;
  sponsor: string;
  format: string;
  creativeType: string;
  creativeUrl: string;
  headline: string;
  brandLogoUrl: string;
  status: string;
  startedAt: number;
  targeting: { gender: string; ageMin: number; ageMax: number; locations: string; interests: string; audience: string };
  impressionsBand: string;
};

export default function AdLibraryPage() {
  const [ads, setAds] = useState<LibraryAd[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      fetch(`/api/public/ad-library?q=${encodeURIComponent(q)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { ads: [] }))
        .then((d) => {
          if (!cancelled) setAds(Array.isArray(d.ads) ? d.ads : []);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <div className="min-h-screen bg-[#0b141a] text-zinc-100">
      <div className="max-w-3xl mx-auto px-4 py-6 space-y-4">
        <div className="flex items-center gap-2">
          <Megaphone className="w-5 h-5 text-amber-400" />
          <h1 className="text-lg font-black">Elsku Ad Library</h1>
        </div>
        <p className="text-xs text-zinc-400">
          Transparency for every ad running on Elsku: who paid, what it says, which audience targeting it uses and how
          many people it roughly reached. Live campaigns plus those that ended in the last 30 days.
        </p>
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#111b21] px-3 py-2">
          <Search className="w-4 h-4 text-zinc-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search advertiser or headline…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-500"
          />
        </div>
        {loading ? (
          <p className="text-xs text-zinc-500">Loading…</p>
        ) : ads.length === 0 ? (
          <p className="text-xs text-zinc-500">No ads match right now.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {ads.map((a) => (
              <div key={a.id} className="rounded-2xl border border-zinc-800 bg-[#111b21] p-3 space-y-2">
                <div className="flex items-center gap-2">
                  {a.brandLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.brandLogoUrl} alt="" className="w-7 h-7 rounded object-contain bg-white/90 p-0.5" />
                  ) : (
                    <span className="w-7 h-7 rounded bg-amber-400 text-zinc-950 flex items-center justify-center text-sm font-black">
                      {a.advertiser.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{a.advertiser}</div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      Paid for by {a.sponsor || "a Elsku advertiser"} · {a.format.replace(/_/g, " ")}
                    </div>
                  </div>
                  <span
                    className={`ml-auto text-[9px] uppercase font-bold rounded px-1.5 py-0.5 shrink-0 ${
                      a.status === "active" ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-700/40 text-zinc-400"
                    }`}
                  >
                    {a.status === "active" ? "Live" : "Ended"}
                  </span>
                </div>
                {a.creativeUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.creativeUrl} alt="" className="w-full h-28 object-cover rounded-xl border border-zinc-800" />
                )}
                {a.headline && <p className="text-[11px] text-zinc-300 line-clamp-2">{a.headline}</p>}
                <div className="flex flex-wrap gap-1">
                  {a.targeting.gender && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">Gender: {a.targeting.gender}</span>
                  )}
                  {(a.targeting.ageMin > 0 || a.targeting.ageMax > 0) && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                      Ages {a.targeting.ageMin || "any"}–{a.targeting.ageMax || "any"}
                    </span>
                  )}
                  {a.targeting.locations && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 truncate max-w-full">
                      📍 {a.targeting.locations}
                    </span>
                  )}
                  {a.targeting.interests && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 truncate max-w-full">
                      ♥ {a.targeting.interests}
                    </span>
                  )}
                  {a.targeting.audience !== "all" && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                      Audience: {a.targeting.audience}
                    </span>
                  )}
                  {!a.targeting.gender &&
                    !a.targeting.ageMin &&
                    !a.targeting.ageMax &&
                    !a.targeting.locations &&
                    !a.targeting.interests &&
                    a.targeting.audience === "all" && (
                      <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">Untargeted — shown to everyone</span>
                    )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-zinc-500">
                  <span>Started {new Date(a.startedAt).toLocaleDateString()}</span>
                  <span title="Banded impression count">👁 {a.impressionsBand}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
