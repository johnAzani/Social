"use client";

/**
 * Elsku Ads — native house-ad surfaces (no external ad network).
 * Every surface is labeled "Ad". Impressions are monetized server-side:
 * the advertiser budget is charged per view and the creator earns a share
 * into their Elsku wallet (see src/lib/ads.ts).
 */
import React, { useEffect, useRef, useState } from "react";
import { ExternalLink, Gift, Megaphone, Mic, Triangle, X as XIcon } from "lucide-react";

export interface AdCreative {
  /** Reserved impression id — charged only when the viewability beacon fires. */
  serveId?: string;
  /** Transparency: why this viewer matched the campaign. */
  whyReasons?: string[];
  /** Whether personalisation was active for this viewer at serve time. */
  personalized?: boolean;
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

/**
 * MRC-style viewability: calls onFire once the element has been ≥50% in viewport
 * for `needMs` (1s display, 2s video/audio). No observer support = no fire = no charge.
 */
function useViewableTimer<T extends HTMLElement>(active: boolean, needMs: number, onFire: () => void) {
  const ref = useRef<T | null>(null);
  const firedRef = useRef(false);
  const fireRef = useRef(onFire);
  fireRef.current = onFire;
  useEffect(() => {
    if (!active || firedRef.current) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let timer: number | null = null;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          const visible = en.isIntersecting && en.intersectionRatio >= 0.5;
          if (visible && timer === null && !firedRef.current) {
            timer = window.setTimeout(() => {
              firedRef.current = true;
              fireRef.current();
            }, needMs);
          } else if (!visible && timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
        }
      },
      { threshold: [0, 0.5, 1] }
    );
    obs.observe(el);
    return () => {
      if (timer !== null) clearTimeout(timer);
      obs.disconnect();
    };
  }, [active, needMs]);
  return ref;
}

/** Viewability beacon for a reserved serve token. */
function useViewBeacon<T extends HTMLElement = HTMLDivElement>(ad: AdCreative | null, active: boolean) {
  const needMs = ad && (ad.creativeType === "video" || ad.creativeType === "audio") ? 2000 : 1000;
  return useViewableTimer<T>(active, needMs, () => {
    if (!ad?.serveId) return;
    fetch("/api/ads/view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serveId: ad.serveId }),
    }).catch(() => {});
  });
}

/** AdChoices-style triangle + "Why am I seeing this ad?" transparency sheet. */
function AdInfoMenu({ ad }: { ad: AdCreative }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<"" | "off" | "on">("");
  const setPersonalized = async (on: boolean) => {
    try {
      const res = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(on ? { personalized_ads: true, ad_consent: true } : { personalized_ads: false }),
      });
      if (res.ok) setSaved(on ? "on" : "off");
    } catch {
      // best effort
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Why am I seeing this ad?"
        title="Why am I seeing this ad?"
        className="inline-flex items-center justify-center w-4 h-4 rounded-sm border border-current/40 text-[9px] leading-none opacity-80 hover:opacity-100 shrink-0"
      >
        <Triangle className="w-2.5 h-2.5" />
      </button>
      {open && (
        <div className="fixed inset-0 z-[70] bg-black/70 flex items-end sm:items-center justify-center" onClick={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) setOpen(false);
        }}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border border-zinc-200 dark:border-[#222e35] bg-white dark:bg-[#111b21] text-zinc-900 dark:text-zinc-100 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold">Why you're seeing this ad</h4>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-1 text-zinc-400 hover:text-zinc-200">
                <XIcon className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-1.5 text-xs text-zinc-600 dark:text-zinc-300 list-disc pl-4">
              {(ad.whyReasons && ad.whyReasons.length ? ad.whyReasons : ["Untargeted campaign — shown to everyone"]).map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Ads on Elsku are always labelled. Your gender and date of birth are private settings used only for ad matching — never shown on your profile.
            </p>
            <a
              href="/ads/library"
              target="_blank"
              rel="noopener noreferrer"
              className="block text-[11px] font-bold text-emerald-400 hover:underline"
            >
              View this ad in the public Ad Library ↗
            </a>
            {saved === "off" ? (
              <p className="text-[11px] font-semibold text-emerald-400">Personalised ads are off. Future ads will be untargeted.</p>
            ) : saved === "on" ? (
              <p className="text-[11px] font-semibold text-emerald-400">Personalised ads are on.</p>
            ) : ad.personalized ? (
              <button
                type="button"
                onClick={() => void setPersonalized(false)}
                className="w-full py-2 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                Turn off personalised ads
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void setPersonalized(true)}
                className="w-full py-2 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                Turn on personalised ads (consents to targeting)
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Click-tracker URL: the server mints a click id linked to the served impression
 * and 302s to the campaign's own CTA with ?elskucid=<clickId> appended, so the
 * advertiser's conversion pixel (/api/ads/convert) can attribute outcomes.
 */
function clickTrackUrl(ad: AdCreative): string {
  if (!ad.serveId) return ad.ctaUrl;
  return `/api/ads/go?serve=${encodeURIComponent(ad.serveId)}&url=${encodeURIComponent(ad.ctaUrl)}`;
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
      href={clickTrackUrl(ad)}
      target="_blank"
      rel="noopener noreferrer sponsored"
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
  const viewRef = useViewBeacon(ad, showAd);

  return (
    <div className="relative">
      <video {...videoProps} />
      {showAd && ad && (
        <div ref={viewRef} className="absolute inset-0 z-10 flex flex-col bg-black text-white select-none">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <BrandMark ad={ad} />
              <span className="text-[11px] font-semibold text-zinc-200 truncate max-w-[45%]">{ad.advertiser}</span>
              <AdLabel />
              <AdInfoMenu ad={ad} />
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
  const viewRef = useViewBeacon(ad, showAd);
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
    <div ref={viewRef} className="p-3 bg-amber-500/10 border border-amber-500/30">
      <div className="flex items-center gap-2">
        <BrandMark ad={ad} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <AdLabel />
            <span className="text-[9px] uppercase tracking-wide text-amber-300/80 font-bold">Sponsored</span>
            <AdInfoMenu ad={ad} />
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
  const viewRef = useViewBeacon<HTMLAnchorElement>(ad, Boolean(ad));
  if (!ad) return null;
  return (
    <a
      ref={viewRef}
      href={clickTrackUrl(ad)}
      target="_blank"
      rel="noopener noreferrer sponsored"
      className="mt-2 flex items-center gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 hover:bg-amber-500/10 px-2.5 py-2 transition"
    >
      <BrandMark ad={ad} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <AdLabel />
          <span className="text-[9px] uppercase tracking-wide text-zinc-500">Sponsored</span>
          <AdInfoMenu ad={ad} />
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

/**
 * Paid-boost chrome for a user-boosted post.
 *
 * Distinct from `SponsoredPostStrip` on purpose: that one is a house ad campaign
 * (a brand's creative, served by the ad engine's auction), this one is an
 * ordinary creator's own post that they paid to promote. Same disclosure duty,
 * different product — and a reader who cannot tell a promoted post from an
 * organic one is being shown an ad that claims to be a recommendation.
 */
export function PromotedPostStrip() {
  return (
    <div className="flex items-center justify-between gap-2 mb-2 rounded-lg border border-sky-500/25 bg-sky-500/5 px-2.5 py-1.5">
      <div className="flex items-center gap-2 min-w-0">
        <Megaphone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="text-[10px] font-bold uppercase tracking-wide text-sky-300/90">Promoted</span>
        <AdLabel />
      </div>
      <span className="text-[9px] text-zinc-500 shrink-0">Paid boost</span>
    </div>
  );
}

/** Monetized impression ping for ad posts rendered in the feed. Renders nothing. */
export function AdImpressionPing({ campaignId, postId }: { campaignId: string; postId: string }) {
  // Fires only once the sponsored post is actually in view (≥50% for 1s).
  const ref = useViewableTimer<HTMLDivElement>(true, 1000, () => {
    fetch("/api/ads/impression", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId, postId }),
    }).catch(() => {});
  });
  return <div ref={ref} aria-hidden className="h-px w-full" />;
}

/* ---------- Rewarded ads (watch-to-earn) ---------- */

/**
 * Full-screen rewarded ad. The viewer opted in from the wallet, watches to the end,
 * and earns a share of what the advertiser paid — but only for a verified completion:
 * the viewability beacon charges the serve first, then /api/ads/reward pays out once
 * per serve (server enforces ownership, minimum watch time and a daily cap).
 */
export function RewardedAdPlayer({ onClose, onReward }: { onClose: () => void; onReward: (cents: number) => void }) {
  const [ad, setAd] = useState<AdCreative | null>(null);
  const [state, setState] = useState<"loading" | "watching" | "claiming" | "paid" | "denied" | "none">("loading");
  const [earned, setEarned] = useState(0);
  const [msg, setMsg] = useState("");
  const needSec = ad && ad.creativeType === "video" ? 16 : 12;
  const left = useCountdown(state === "watching", needSec);
  const viewRef = useViewBeacon<HTMLDivElement>(ad, state === "watching");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ads/serve?format=rewarded_video", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { ad: null }))
      .then((d) => {
        if (cancelled) return;
        const served = (d as { ad: AdCreative | null }).ad;
        if (served) setAd(served);
        else setState("none");
      })
      .catch(() => {
        if (!cancelled) setState("none");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Watching starts as soon as a creative lands — that is what the viewer opted into.
  useEffect(() => {
    if (ad && state === "loading") setState("watching");
  }, [ad, state]);

  const claim = async (attempt: number) => {
    if (!ad?.serveId) return;
    setState("claiming");
    const res = await fetch("/api/ads/reward", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serveId: ad.serveId }),
    }).catch(() => null);
    const d = (res ? await res.json().catch(() => ({})) : {}) as { rewarded?: boolean; reward_cents?: number; error?: string };
    if (res?.ok && d.rewarded) {
      const cents = Number(d.reward_cents || 0);
      setEarned(cents);
      setState("paid");
      onReward(cents);
      return;
    }
    const reason = String(d.error || "");
    if (attempt < 2 && reason.includes("not verified")) {
      window.setTimeout(() => void claim(attempt + 1), 1500);
      return;
    }
    setMsg(reason || "Reward unavailable");
    setState("denied");
  };

  useEffect(() => {
    if (state === "watching" && left === 0) void claim(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, left]);

  const pct = state === "watching" ? Math.round(((needSec - left) / needSec) * 100) : state === "paid" ? 100 : 0;

  return (
    <div className="fixed inset-0 z-[70] bg-black text-white flex flex-col select-none"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {ad ? <BrandMark ad={ad} /> : null}
          <span className="text-[11px] font-semibold truncate max-w-[45vw]">{ad?.advertiser || "Elsku Ads"}</span>
          <AdLabel />
          {ad ? <AdInfoMenu ad={ad} /> : null}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[10px] text-amber-300 font-bold">
            {state === "watching" ? `Reward in ${left}s` : state === "paid" ? "Reward paid" : "Rewarded ad"}
          </span>
          <button onClick={onClose} aria-label="Close rewarded ad" className="p-1.5 rounded-lg hover:bg-white/10">
            <XIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="h-1 mx-3 rounded-full bg-white/15 overflow-hidden">
        <div className="h-full bg-amber-400 transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>

      <div ref={viewRef} className="flex-1 flex items-center justify-center overflow-hidden px-3 py-4">
        {state === "loading" ? (
          <p className="text-xs text-zinc-400">Loading your rewarded ad…</p>
        ) : state === "none" ? (
          <div className="text-center space-y-2">
            <p className="text-sm font-bold">No rewarded ads right now</p>
            <p className="text-[11px] text-zinc-400">Come back later — advertisers fill this slot by the hour.</p>
          </div>
        ) : state === "paid" ? (
          <div className="text-center space-y-2">
            <Gift className="w-10 h-10 text-emerald-400 mx-auto" />
            <p className="text-lg font-black text-emerald-400">+${(earned / 100).toFixed(2)}</p>
            <p className="text-[11px] text-zinc-300">Added to your Elsku Wallet. Thanks for watching!</p>
          </div>
        ) : state === "denied" ? (
          <div className="text-center space-y-2">
            <p className="text-sm font-bold text-rose-300">No reward this time</p>
            <p className="text-[11px] text-zinc-400">{msg}</p>
          </div>
        ) : ad && (ad.creativeType === "video" ? (
          <video src={ad.creativeUrl} autoPlay muted playsInline className="max-h-full w-full object-contain" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ad.creativeUrl} alt={ad.headline || ad.advertiser} className="max-h-full w-full object-contain" />
        ))}
      </div>

      <div className="px-3 pb-4 space-y-2 bg-zinc-950/80 pt-3">
        {ad && (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-bold leading-tight line-clamp-1">{ad.headline || ad.advertiser}</div>
              <div className="text-[9px] text-zinc-400 uppercase tracking-wide">
                {state === "watching" ? "Stay on this screen to earn" : "Sponsored"}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <AdCta ad={ad} postId={null} />
              {state === "paid" || state === "denied" || state === "none" ? (
                <button
                  onClick={onClose}
                  className="text-[11px] font-bold text-white/90 border border-white/30 rounded-lg px-2.5 py-1.5 hover:bg-white/10"
                >
                  Done
                </button>
              ) : (
                <span className="text-[10px] tabular-nums text-zinc-400 min-w-10 text-center">
                  {state === "claiming" ? "…" : `0:${String(left).padStart(2, "0")}`}
                </span>
              )}
            </div>
          </div>
        )}
        {state === "none" && (
          <button
            onClick={onClose}
            className="w-full text-[11px] font-bold text-white/90 border border-white/30 rounded-lg px-2.5 py-1.5 hover:bg-white/10"
          >
            Close
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Story interstitial ---------- */

/**
 * Full-screen ad between status/story slides: same transparency chrome as every other
 * surface, charged by the viewability beacon (2s in view), auto-advances after 5s.
 */
export function StoryAdSlide({ onDone }: { onDone: () => void }) {
  const ad = useServedAd("story_interstitial", null);
  const [loaded, setLoaded] = useState(false);
  const [gone, setGone] = useState(false);
  const left = useCountdown(Boolean(ad) && !gone, 5);
  const viewRef = useViewBeacon<HTMLDivElement>(ad, Boolean(ad) && !gone);

  useEffect(() => {
    const t = window.setTimeout(() => setLoaded(true), 2500);
    return () => clearTimeout(t);
  }, []);

  // No inventory: don't hold the viewer in an empty slide.
  useEffect(() => {
    if (loaded && !ad) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, ad]);

  useEffect(() => {
    if (ad && left === 0) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ad, left]);

  if (!ad) return null;
  return (
    <div ref={viewRef} className="fixed inset-0 z-[65] bg-black text-white flex flex-col select-none"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="h-0.5 mx-3 mt-2 rounded-full bg-white/25 overflow-hidden">
        <div className="h-full bg-white transition-all duration-1000" style={{ width: `${((5 - left) / 5) * 100}%` }} />
      </div>
      <div className="flex items-center justify-between gap-2 px-4 pt-2">
        <div className="flex items-center gap-2 min-w-0">
          <BrandMark ad={ad} />
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">{ad.advertiser}</div>
            <div className="text-[10px] opacity-80 flex items-center gap-1.5">
              Sponsored <AdLabel /> <AdInfoMenu ad={ad} />
            </div>
          </div>
        </div>
        <button onClick={onDone} aria-label="Skip ad" className="p-1.5 rounded-lg hover:bg-white/10 shrink-0">
          <XIcon className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 flex items-center justify-center overflow-hidden px-3 py-4">
        {ad.creativeType === "video" ? (
          <video src={ad.creativeUrl} autoPlay muted playsInline className="max-h-full w-full object-contain" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ad.creativeUrl} alt={ad.headline || ad.advertiser} className="max-h-full w-full object-contain" />
        )}
      </div>
      <div className="px-4 pb-6 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-bold leading-tight line-clamp-2">{ad.headline || ad.advertiser}</div>
          <div className="text-[10px] opacity-70">{left > 0 ? `Next in ${left}s` : "Swipe to continue"}</div>
        </div>
        <AdCta ad={ad} postId={null} className="shrink-0" />
      </div>
    </div>
  );
}
