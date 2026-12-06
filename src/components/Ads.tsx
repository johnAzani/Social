"use client";

/**
 * Kora Ads — native house-ad surfaces (no external ad network).
 * Every surface is labeled "Ad". Impressions are monetized server-side:
 * the advertiser budget is charged per view and the creator earns a share
 * into their Kora wallet (see src/lib/ads.ts).
 */
import React, { useEffect, useRef, useState } from "react";
import { ExternalLink, Megaphone, Mic } from "lucide-react";

export interface AdCreative {
  campaignId: string;
  advertiser: string;
  format: string;
  creativeType: "image" | "video" | "audio";
  creativeUrl: string;
  headline: string;
  brandLogoUrl: string;
  ctaText: string;
  ctaUrl: string;
}

/** Fetch + monetize one ad for this format/post — fires exactly once per mount. */
function useServedAd(format: string, postId: string | null) {
  const [ad, setAd] = useState<AdCreative | null>(null);
  const firedRef = useRef(false);
  useEffect(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    let cancelled = false;
    const q = `format=${encodeURIComponent(format)}${postId ? `&postId=${encodeURIComponent(postId)}` : ""}`;
    fetch(`/api/ads/serve?${q}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { ad: null }))
      .then((d) => {
        if (!cancelled) setAd((d as { ad: AdCreative | null }).ad || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [format, postId]);
  return ad;
}

/** Fire-and-forget ad click logging. */
async function logClick(campaignId: string, postId: string | null) {
  try {
    await fetch("/api/ads/click", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId, postId }),
    });
  } catch {
    // best effort
  }
}

function useCountdown(active: boolean, seconds: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (!active) return;
    setLeft(seconds);
    const t = setInterval(() => setLeft((s) => (s <= 1 ? 0 : s - 1)), 1000);
    return () => clearInterval(t);
  }, [active, seconds]);
  return left;
}

function BrandMark({ ad }: { ad: AdCreative }) {
  return ad.brandLogoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={ad.brandLogoUrl} alt="" className="w-6 h-6 rounded object-contain bg-white/90 p-0.5 shrink-0" />
  ) : (
    <div className="w-6 h-6 rounded bg-amber-400 text-zinc-900 flex items-center justify-center text-[12px] font-black shrink-0">
      {(ad.advertiser || "A").charAt(0).toUpperCase()}
    </div>
  );
}

function AdLabel() {
  return (
    <span className="text-[9px] leading-none font-black uppercase tracking-wider bg-yellow-400 text-zinc-900 rounded px-1.5 py-0.5">
      Ad
    </span>
  );
}

function AdCta({ ad, postId, className = "" }: { ad: AdCreative; postId: string | null; className?: string }) {
  return (
    <a
      href={ad.ctaUrl}
      target="_blank"
      rel="noopener noreferrer sponsored"
      onClick={() => void logClick(ad.campaignId, postId)}
      className={`inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold px-2.5 py-1.5 transition ${className}`}
    >
      {ad.ctaText || "Visit"}
      <ExternalLink className="w-3 h-3" />
    </a>
  );
}

/* ---------- Video pre-roll (YouTube-style) ---------- */

export function VideoAdFrame({
  postId,
  videoProps,
}: {
  postId: string;
  videoProps: React.VideoHTMLAttributes<HTMLVideoElement>;
}) {
  const ad = useServedAd("video_preroll", postId);
  const [adDone, setAdDone] = useState(false);
  const showAd = Boolean(ad) && !adDone;
  const left = useCountdown(showAd, 5);

  return (
    <div className="relative">
      <video {...videoProps} />
      {showAd && ad && (
        <div className="absolute inset-0 z-10 flex flex-col bg-black text-white select-none">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <BrandMark ad={ad} />
              <span className="text-[11px] font-semibold text-zinc-200 truncate max-w-[45%]">{ad.advertiser}</span>
              <AdLabel />
            </div>
            <span className="text-[10px] text-zinc-400 shrink-0">
              {left > 0 ? `Video in ${left}` : "Sponsored"}
            </span>
          </div>
          <div className="flex-1 flex items-center justify-center overflow-hidden">
            {ad.creativeType === "video" ? (
              <video src={ad.creativeUrl} autoPlay muted playsInline className="max-h-full w-full object-contain" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ad.creativeUrl} alt={ad.headline || ad.advertiser} className="max-h-full w-full object-contain" />
            )}
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-zinc-950/80">
            <div className="min-w-0">
              <div className="text-[11px] font-bold leading-tight line-clamp-1">{ad.headline || ad.advertiser}</div>
              <div className="text-[9px] text-zinc-400 uppercase tracking-wide">Sponsored</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <AdCta ad={ad} postId={postId} />
              {left <= 0 ? (
                <button
                  onClick={() => setAdDone(true)}
                  className="text-[11px] font-bold text-white/90 border border-white/30 rounded-lg px-2.5 py-1.5 hover:bg-white/10"
                >
                  Skip ▸
                </button>
              ) : (
                <span className="text-[10px] tabular-nums text-zinc-400 min-w-10 text-center">0:{String(left).padStart(2, "0")}</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Audio pre-roll (voice notes) ---------- */

export function AudioAdFrame({ postId, url }: { postId: string; url: string }) {
  const ad = useServedAd("audio_preroll", postId);
  const [adDone, setAdDone] = useState(false);
  const showAd = Boolean(ad) && !adDone;
  const left = useCountdown(showAd, 5);
  const sponsorAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    // Once the sponsor audio (if any) ends, the ad is complete
    const el = sponsorAudioRef.current;
    if (!el) return;
    const onEnded = () => setAdDone(true);
    el.addEventListener("ended", onEnded);
    return () => el.removeEventListener("ended", onEnded);
  }, [showAd]);

  if (!showAd || !ad) {
    return (
      <div className="p-3 bg-emerald-500/10 flex items-center gap-3">
        <Mic className="w-5 h-5 text-emerald-400 shrink-0" />
        <audio src={url} controls className="w-full h-9" />
      </div>
    );
  }

  return (
    <div className="p-3 bg-amber-500/10 border border-amber-500/30">
      <div className="flex items-center gap-2">
        <BrandMark ad={ad} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <AdLabel />
            <span className="text-[9px] uppercase tracking-wide text-amber-300/80 font-bold">Sponsored</span>
          </div>
          <div className="text-[11px] font-semibold truncate mt-0.5">{ad.headline || ad.advertiser}</div>
        </div>
        <AdCta ad={ad} postId={postId} className="shrink-0" />
      </div>
      <div className="flex items-center gap-2 mt-2">
        {ad.creativeType === "audio" ? (
          <audio ref={sponsorAudioRef} src={ad.creativeUrl} controls autoPlay className="h-8 flex-1" />
        ) : (
          <span className="text-[10px] text-amber-200/70">Bringing you this voice note…</span>
        )}
        <button
          onClick={() => setAdDone(true)}
          className="text-[10px] font-bold text-amber-200/90 border border-amber-400/40 rounded-lg px-2.5 py-1.5 shrink-0"
        >
          {left > 0 ? `Skip in ${left}` : "Skip ▸"}
        </button>
      </div>
    </div>
  );
}

/* ---------- Image post banner ad ---------- */

export function ImageBannerAd({ postId }: { postId: string }) {
  const ad = useServedAd("image_banner", postId);
  if (!ad) return null;
  return (
    <a
      href={ad.ctaUrl}
      target="_blank"
      rel="noopener noreferrer sponsored"
      onClick={() => void logClick(ad.campaignId, postId)}
      className="mt-2 flex items-center gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 hover:bg-amber-500/10 px-2.5 py-2 transition"
    >
      <BrandMark ad={ad} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <AdLabel />
          <span className="text-[9px] uppercase tracking-wide text-zinc-500">Sponsored</span>
        </div>
        <div className="text-[11px] font-semibold truncate mt-0.5">{ad.headline || ad.advertiser}</div>
      </div>
      <span className="text-[10px] font-bold text-emerald-400 shrink-0">{ad.ctaText || "Visit"} ↗</span>
    </a>
  );
}

/* ---------- Sponsored poll / sponsored post chrome ---------- */

/** Small "Ad · Sponsored" strip rendered above a sponsored post's content. */
export function SponsoredPostStrip({ postId, campaignId }: { postId: string; campaignId: string }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5">
      <div className="flex items-center gap-2 min-w-0">
        <Megaphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="text-[10px] font-bold uppercase tracking-wide text-amber-300/90">Sponsored</span>
        <AdLabel />
      </div>
      <span className="text-[9px] text-zinc-500 shrink-0">Paid partnership</span>
    </div>
  );
}

/** Monetized impression ping for ad posts rendered in the feed. Renders nothing. */
export function AdImpressionPing({ campaignId, postId }: { campaignId: string; postId: string }) {
  const firedRef = useRef(false);
  useEffect(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    fetch("/api/ads/impression", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId, postId }),
    }).catch(() => {});
  }, [campaignId, postId]);
  return null;
}
