"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { BadgeCheck, Link2, Lock } from "lucide-react";
import SocialLinkRows from "@/components/SocialLinkRows";
import { LoadFailed, Skeleton } from "@/components/LoadStates";
import { failureOf, fetchWithTimeout, httpFailure, isAbort, type NetFailure } from "@/lib/net";
import { effectiveLinks } from "@/lib/social-links";

type PublicProfile = {
  username: string;
  display_name: string;
  bio: string;
  location: string;
  website: string;
  social_links?: { url: string; label: string }[];
  avatar_url: string;
  is_verified: number;
  is_private: number;
  followers_count: number;
  following_count: number;
  posts_count: number;
};

/** Public landing page behind a shared profile link / QR code (/u/<username>). */
export default function ProfileSharePage() {
  const params = useParams<{ username: string }>();
  const router = useRouter();
  const username = params?.username || "";
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  /** A real answer: there is no such profile. Rendered as text, not as a fault. */
  const [error, setError] = useState("");
  /** A load that did not produce an answer, classified so the copy can be honest. */
  const [failure, setFailure] = useState<NetFailure | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!username) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setFailure(null);
    // Timed, because this page is reached from a shared link or a QR code — often on
    // a phone that is mid-handover between networks. A bare fetch that hangs left
    // "Loading profile…" on screen forever with nothing to tap.
    fetchWithTimeout(`/api/users/${encodeURIComponent(username)}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.status === 404) {
          setError(typeof d.error === "string" && d.error ? d.error : "This profile doesn't exist.");
          return;
        }
        if (!r.ok) {
          // A 500 is not "profile not found". Every non-ok status used to be thrown
          // into the same message, which told the reader the person did not exist
          // when what had actually happened was that our server dropped the request.
          const f = httpFailure(r.status);
          if (f) setFailure(f);
          else setError(typeof d.error === "string" && d.error ? d.error : "This profile isn't available.");
          return;
        }
        setProfile(d.profile as PublicProfile);
      })
      .catch((err: unknown) => {
        if (cancelled || isAbort(err)) return;
        setFailure(failureOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [username, attempt]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // ignore
    }
  };

  return (
    <main className="min-h-screen bg-[#0b141a] text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900 p-5 space-y-4 shadow-2xl text-center">
        <span className="text-sm font-black tracking-tight block text-left">
          Elsku<span className="text-emerald-400">.</span>
        </span>

        {/* This card is dark by design on every device, while the shared load-state
            primitives follow the document's theme. Scoping them to a dark subtree is
            what keeps their text and placeholders legible on it. */}
        <div data-elsku-theme="dark">
          {loading && (
            <div className="py-6 space-y-3">
              {/* Centred by a wrapper: the skeleton's own row is a full-width flex
                  box, so a justify class on the status element would do nothing. */}
              <div className="flex justify-center">
                <Skeleton rows={1} shape="avatar" label="Loading this profile" />
              </div>
              <Skeleton rows={2} shape="line" label="Loading profile details" />
            </div>
          )}
          {failure && !loading && (
            <LoadFailed
              reason={failure}
              onRetry={() => setAttempt((n) => n + 1)}
              title="This profile didn't load"
            />
          )}
        </div>
        {error && !failure && <div className="py-10 text-xs text-rose-400 font-semibold">{error}</div>}

        {profile && (
          <>
            <div className="flex flex-col items-center gap-2">
              {profile.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={profile.avatar_url} alt="" className="w-20 h-20 rounded-full object-cover ring-2 ring-emerald-500/60" />
              ) : (
                <span className="w-20 h-20 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-xl font-black text-white">
                  {(profile.display_name || profile.username).slice(0, 2).toUpperCase()}
                </span>
              )}
              <h1 className="text-lg font-bold flex items-center gap-1.5">
                {profile.display_name}
                {Number(profile.is_verified) === 1 && <BadgeCheck className="w-4 h-4 text-sky-400" />}
              </h1>
              <p className="text-[11px] text-zinc-400">@{profile.username}</p>
            </div>

            {Number(profile.is_private) === 1 ? (
              <p className="text-[11px] text-zinc-400 flex items-center justify-center gap-1.5">
                <Lock className="w-3.5 h-3.5" /> This account is private — follow to see posts.
              </p>
            ) : (
              profile.bio && <p className="text-[12px] text-zinc-300 whitespace-pre-wrap break-words">{profile.bio}</p>
            )}
            <SocialLinkRows links={effectiveLinks(profile)} className="mt-2 w-full" />

            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                { n: profile.followers_count, l: "Followers" },
                { n: profile.following_count, l: "Following" },
                { n: Number(profile.is_private) === 1 ? 0 : profile.posts_count, l: "Posts" },
              ].map((s) => (
                <div key={s.l} className="rounded-xl border border-zinc-800 bg-zinc-950/50 py-2">
                  <div className="text-sm font-black">{s.n}</div>
                  <div className="text-[9px] uppercase tracking-wide text-zinc-500">{s.l}</div>
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => router.push(`/?u=${encodeURIComponent(profile.username)}`)}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold uppercase tracking-wide"
              >
                Open in Elsku
              </button>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="w-full py-2.5 rounded-xl border border-zinc-700 text-[11px] font-bold text-zinc-300 flex items-center justify-center gap-1.5"
              >
                <Link2 className="w-3.5 h-3.5" /> Copy profile link
              </button>
              <p className="text-[10px] text-zinc-500">Shared from Elsku — sign in to follow and chat.</p>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
