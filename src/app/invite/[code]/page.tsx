"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Users, Loader2, AlertCircle, ArrowRight } from "lucide-react";

type InviteInfo = {
  id: string;
  title: string;
  description: string;
  member_count: number;
  is_member: boolean;
  signed_in: boolean;
};

export default function GroupInvitePage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = params?.code || "";

  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!code) return;
    setLoading(true);
    fetch(`/api/conversations/invite/${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "Invite link is invalid or expired");
        setInfo(d);
      })
      .catch((err: Error) => {
        setError(err.message || "Invite link is invalid or expired");
      })
      .finally(() => setLoading(false));
  }, [code]);

  const handleJoin = async () => {
    if (!info || joining) return;
    if (!info.signed_in) {
      router.push(`/?invite=${encodeURIComponent(code)}`);
      return;
    }
    setJoining(true);
    try {
      const res = await fetch("/api/conversations/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite_code: code }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.status === 401) {
        router.push(`/?invite=${encodeURIComponent(code)}`);
        return;
      }
      if (!res.ok) {
        setError(d.error || "Could not join group");
        return;
      }
      router.push(`/?invite=${encodeURIComponent(code)}`);
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0b141a] text-zinc-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl bg-[#111b21] border border-[#222e35] p-6 text-center shadow-2xl space-y-5">
        <div className="flex items-center justify-center gap-2 text-xs font-bold tracking-wide text-[#00a884] uppercase">
          <span>Elsku Group Invite</span>
        </div>

        {loading ? (
          <div className="py-10 flex flex-col items-center gap-3 text-zinc-400 text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-[#00a884]" />
            <span>Loading group invite…</span>
          </div>
        ) : error ? (
          <div className="py-6 space-y-4">
            <div className="w-14 h-14 rounded-full bg-rose-500/15 text-rose-400 flex items-center justify-center mx-auto">
              <AlertCircle className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h1 className="text-base font-bold">Invite Unavailable</h1>
              <p className="text-xs text-zinc-400">{error}</p>
            </div>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="w-full py-2.5 rounded-full bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold transition"
            >
              Go to Elsku
            </button>
          </div>
        ) : info ? (
          <>
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-[#00a884] to-[#25d366] text-white flex items-center justify-center mx-auto shadow-lg">
              <Users className="w-10 h-10" />
            </div>

            <div className="space-y-1.5">
              <h1 className="text-xl font-bold">{info.title}</h1>
              <p className="text-xs text-zinc-400">
                Group · {info.member_count} {info.member_count === 1 ? "participant" : "participants"}
              </p>
              {info.description && (
                <p className="text-xs text-zinc-300 pt-1 max-w-xs mx-auto whitespace-pre-wrap">
                  {info.description}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={joining}
              onClick={() => void handleJoin()}
              className="w-full py-3 rounded-full bg-[#00a884] hover:bg-[#029676] text-white text-sm font-bold flex items-center justify-center gap-2 transition disabled:opacity-60"
            >
              {joining ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>
                    {info.is_member
                      ? "Open Group"
                      : info.signed_in
                      ? "Join Group"
                      : "Sign in to Join Group"}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
