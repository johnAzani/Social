"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BarChart3, Brain, Ticket, Loader2, ArrowRight, Users } from "lucide-react";

export type ShareKind = "poll" | "quiz" | "event";

type ShareInfo = {
  type: ShareKind;
  id: string;
  title: string;
  status: string;
  group_title: string;
  join_code: string;
  conversation_id: string;
  signed_in: boolean;
  is_member: boolean;
  creator_username: string;
  start_time: number;
  end_time?: number;
  options?: string[];
  allow_multiple?: number;
  voter_count?: number;
  mode?: string;
  questions_count?: number;
  player_count?: number;
  description?: string;
  location?: string;
  price_cents?: number;
  total_tickets?: number;
  tickets_sold?: number;
  sales_open?: boolean;
};

const KIND_META: Record<ShareKind, { emoji: string; label: string; Icon: typeof Brain; accent: string }> = {
  poll: { emoji: "📊", label: "Group poll", Icon: BarChart3, accent: "text-sky-400" },
  quiz: { emoji: "🧠", label: "Group quiz", Icon: Brain, accent: "text-violet-400" },
  event: { emoji: "🎟️", label: "Group event", Icon: Ticket, accent: "text-amber-400" },
};

function statusLabel(info: ShareInfo): string {
  if (info.type === "event") {
    if (info.sales_open) return "Tickets on sale";
    if (info.status === "scheduled") return "Event scheduled";
    if (info.status === "cancelled") return "Cancelled";
    return "Event ended";
  }
  if (info.status === "live") return info.type === "poll" ? "Voting open" : "Live now";
  if (info.status === "scheduled") return "Scheduled";
  if (info.status === "cancelled") return "Cancelled";
  return info.type === "poll" ? "Closed" : "Ended";
}

/**
 * Public landing page for a copied share link (poll / quiz / event).
 * Shows a safe preview and routes people into the app: members straight to
 * the chat, non-members to the group invite link when one exists.
 */
export default function ShareLanding({ kind, id }: { kind: ShareKind; id: string }) {
  const router = useRouter();
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    fetch(`/api/public/shares?type=${kind}&id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "This link is invalid or expired");
        setInfo(d as ShareInfo);
      })
      .catch((err: Error) => setError(err.message || "This link is invalid or expired"))
      .finally(() => setLoading(false));
  }, [kind, id]);

  const meta = KIND_META[kind];

  const openInApp = () => {
    router.push(`/?${kind}=${encodeURIComponent(id)}`);
  };

  const joinAndOpen = async () => {
    if (!info?.join_code) return;
    if (!info.signed_in) {
      router.push(`/invite/${encodeURIComponent(info.join_code)}`);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/conversations/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite_code: info.join_code }),
      });
      if (res.status === 401) {
        router.push(`/invite/${encodeURIComponent(info.join_code)}`);
        return;
      }
      if (res.ok) openInApp();
      else router.push(`/invite/${encodeURIComponent(info.join_code)}`);
    } catch {
      // A dropped connection used to reject straight out of the tap handler
      // into unhandledrejection, leaving the button spinning with no answer.
      setError("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#0b141a] text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900 p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <span className="text-sm font-black tracking-tight">
            Elsku<span className="text-emerald-400">.</span>
          </span>
          <span className={`text-[10px] font-extrabold uppercase tracking-wider ${meta.accent} flex items-center gap-1.5`}>
            <meta.Icon className="w-3.5 h-3.5" /> {meta.label}
          </span>
        </div>

        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-zinc-400 text-xs">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        )}

        {error && (
          <div className="py-8 text-center text-xs text-rose-400 font-semibold">{error}</div>
        )}

        {info && (
          <>
            <div>
              <div className="text-3xl">{meta.emoji}</div>
              <h1 className="text-lg font-bold mt-2 break-words">{info.title}</h1>
              <p className="text-[11px] text-zinc-400 mt-1 flex items-center gap-1.5">
                <Users className="w-3 h-3" /> {info.group_title} · by @{info.creator_username}
              </p>
              <span className="inline-block mt-2 text-[9px] font-extrabold uppercase tracking-wide border border-zinc-700 rounded-full px-2 py-0.5 text-zinc-300">
                {statusLabel(info)}
              </span>
            </div>

            <div className="text-[11px] text-zinc-400 space-y-1">
              {info.start_time > 0 && (
                <div>
                  🗓 {new Date(info.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                </div>
              )}
              {info.type === "poll" && (
                <>
                  <div>{info.options?.length || 0} options · {info.voter_count || 0} voted{Number(info.allow_multiple) ? " · multiple choices" : ""}</div>
                  <ul className="pt-1 space-y-1">
                    {(info.options || []).slice(0, 6).map((o, i) => (
                      <li key={i} className="rounded-lg border border-zinc-800 bg-zinc-950/50 px-2.5 py-1.5 truncate">{o}</li>
                    ))}
                  </ul>
                </>
              )}
              {info.type === "quiz" && (
                <div>{info.mode === "live" ? "⚡ Live showdown" : "🐢 Chill trivia"} · {info.questions_count} questions · {info.player_count} playing</div>
              )}
              {info.type === "event" && (
                <>
                  {info.location && <div className="truncate">📍 {info.location}</div>}
                  <div>
                    {(info.price_cents || 0) > 0 ? `$${((info.price_cents || 0) / 100).toFixed(2)} per ticket` : "Free entry"} · {info.tickets_sold}/{(info.total_tickets || 0) > 0 ? info.total_tickets : "∞"} sold
                  </div>
                  {info.description && <div className="pt-1 whitespace-pre-wrap break-words text-zinc-300">{info.description}</div>}
                </>
              )}
            </div>

            <div className="space-y-2 pt-1">
              {info.is_member ? (
                <button
                  type="button"
                  onClick={openInApp}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold uppercase tracking-wide flex items-center justify-center gap-2"
                >
                  Open in Elsku <ArrowRight className="w-4 h-4" />
                </button>
              ) : info.join_code ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void joinAndOpen()}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold uppercase tracking-wide disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />} Join the group & open
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openInApp}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold uppercase tracking-wide"
                >
                  {info.signed_in ? "Open in Elsku" : "Sign in to Elsku"}
                </button>
              )}
              {!info.is_member && !info.join_code && (
                <p className="text-[10px] text-center text-zinc-500">
                  This group has no invite link — ask a group admin for one to take part.
                </p>
              )}
              <p className="text-[10px] text-center text-zinc-500">
                Shared from Elsku — polls, quizzes and event tickets inside group chats.
              </p>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
