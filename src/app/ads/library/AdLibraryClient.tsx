"use client";

import React, { useEffect, useState } from "react";
import { Megaphone, Search } from "lucide-react";
import type { PublicAdLibraryAd } from "@/lib/public-ad-library";

type Props = {
  initialAds: PublicAdLibraryAd[];
  dataAvailable: boolean;
};

export default function AdLibraryClient({ initialAds, dataAvailable }: Props) {
  const [ads, setAds] = useState(initialAds);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const query = q.trim();

    if (!query) {
      setAds(initialAds);
      setLoading(false);
      setSearchFailed(false);
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    setSearchFailed(false);
    const timer = setTimeout(() => {
      fetch(`/api/public/ad-library?q=${encodeURIComponent(query)}`, { cache: "no-store" })
        .then((response) => {
          if (!response.ok) throw new Error(`Ad library search returned ${response.status}`);
          return response.json();
        })
        .then((data) => {
          if (!cancelled) setAds(Array.isArray(data.ads) ? data.ads : []);
        })
        .catch(() => {
          if (!cancelled) {
            setAds(initialAds);
            setSearchFailed(true);
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [initialAds, q]);

  const dateLabel = (timestamp: number) => {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return "date unavailable";
    return new Date(timestamp).toISOString().slice(0, 10);
  };

  return (
    <main className="min-h-screen bg-[#0b141a] text-zinc-100">
      <div className="max-w-3xl mx-auto px-4 py-6 space-y-4">
        <div className="flex items-center gap-2">
          <Megaphone className="w-5 h-5 text-amber-400" aria-hidden="true" />
          <h1 className="text-lg font-black">Elsku Ad Library</h1>
        </div>
        <p className="text-xs leading-relaxed text-zinc-400">
          Transparency for every ad running on Elsku: who paid, what it says, which audience targeting it uses and how
          many people it roughly reached. This library lists active campaigns and campaigns that ended in the last 30
          days. Exact spend and individual viewer data are not published.
        </p>
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#111b21] px-3 py-2">
          <Search className="w-4 h-4 text-zinc-500" aria-hidden="true" />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search advertiser or headline…"
            aria-label="Search advertisers or campaign headlines"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-500"
          />
        </div>
        {loading && <p className="text-xs text-zinc-500" role="status">Searching campaigns…</p>}
        {searchFailed && (
          <p className="text-xs text-amber-300" role="status">
            Search is temporarily unavailable. The campaigns loaded for this page are still shown below.
          </p>
        )}
        {!dataAvailable ? (
          <section className="rounded-xl border border-zinc-800 bg-[#111b21] p-4 space-y-2" aria-live="polite">
            <h2 className="text-sm font-bold">Campaign data is temporarily unavailable</h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Please try again later. The library publishes active campaigns and campaigns that ended in the last 30 days,
              including advertiser, sponsor, creative, audience targeting and an approximate impressions band.
            </p>
          </section>
        ) : loading ? null : ads.length === 0 ? (
          <section className="rounded-xl border border-zinc-800 bg-[#111b21] p-4 space-y-2" aria-live="polite">
            <h2 className="text-sm font-bold">
              {q.trim() ? "No campaigns match your search" : "No active or recently ended campaigns right now"}
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              {q.trim()
                ? "Try another advertiser name or campaign headline."
                : "Every eligible campaign is listed here with its advertiser, sponsor, creative, audience targeting and an approximate impressions band. A campaign remains listed for 30 days after it ends."}
            </p>
          </section>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3" aria-live="polite">
            {ads.map((ad) => (
              <article key={ad.id} className="rounded-2xl border border-zinc-800 bg-[#111b21] p-3 space-y-2">
                <div className="flex items-center gap-2">
                  {ad.brandLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ad.brandLogoUrl} alt="" className="w-7 h-7 rounded object-contain bg-white/90 p-0.5" />
                  ) : (
                    <span className="w-7 h-7 rounded bg-amber-400 text-zinc-950 flex items-center justify-center text-sm font-black">
                      {ad.advertiser.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{ad.advertiser}</div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      Paid for by {ad.sponsor || "a Elsku advertiser"} · {ad.format.replace(/_/g, " ")}
                    </div>
                  </div>
                  <span
                    className={`ml-auto text-[9px] uppercase font-bold rounded px-1.5 py-0.5 shrink-0 ${
                      ad.status === "active" ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-700/40 text-zinc-400"
                    }`}
                  >
                    {ad.status === "active" ? "Live" : "Ended"}
                  </span>
                </div>
                {ad.creativeUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={ad.creativeUrl} alt="" className="w-full h-28 object-cover rounded-xl border border-zinc-800" />
                )}
                {ad.headline && <p className="text-[11px] text-zinc-300 line-clamp-2">{ad.headline}</p>}
                <div className="flex flex-wrap gap-1">
                  {ad.targeting.gender && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">Gender: {ad.targeting.gender}</span>
                  )}
                  {(ad.targeting.ageMin > 0 || ad.targeting.ageMax > 0) && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                      Ages {ad.targeting.ageMin || "any"}–{ad.targeting.ageMax || "any"}
                    </span>
                  )}
                  {ad.targeting.locations && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 truncate max-w-full">
                      📍 {ad.targeting.locations}
                    </span>
                  )}
                  {ad.targeting.interests && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 truncate max-w-full">
                      ♥ {ad.targeting.interests}
                    </span>
                  )}
                  {ad.targeting.audience !== "all" && (
                    <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                      Audience: {ad.targeting.audience}
                    </span>
                  )}
                  {!ad.targeting.gender &&
                    !ad.targeting.ageMin &&
                    !ad.targeting.ageMax &&
                    !ad.targeting.locations &&
                    !ad.targeting.interests &&
                    ad.targeting.audience === "all" && (
                      <span className="text-[9px] rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">
                        Untargeted — shown to everyone
                      </span>
                    )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-zinc-500">
                  <span>Started {dateLabel(ad.startedAt)}</span>
                  <span title="Banded impression count">👁 {ad.impressionsBand}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
