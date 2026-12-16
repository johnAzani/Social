"use client";

import React, { useCallback, useEffect, useState } from "react";
import { X, BarChart3, Check, Link2 } from "lucide-react";

type PollState = {
  poll: {
    id: string;
    title: string;
    creator_username: string;
    options: string[];
    allow_multiple: number;
    status: string;
    start_time: number;
    end_time: number;
    counts: number[];
    voter_count: number;
    my_votes: number[];
  };
};

function fmtClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(s)}`;
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export default function PollModal({
  pollId,
  dark,
  onClose,
  showToast,
}: {
  pollId: string;
  dark: boolean;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const [state, setState] = useState<PollState | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState<number>(() => Date.now());
  const [selection, setSelection] = useState<number[] | null>(null);
  const [saving, setSaving] = useState(false);

  const copyLink = async () => {
    const url = `${window.location.origin}/poll/${pollId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Poll link copied — paste it anywhere 🔗");
    } catch {
      showToast(url);
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/group-polls/${pollId}`, { cache: "no-store" });
      if (!res.ok) {
        setError("Poll not found");
        return;
      }
      const data = (await res.json()) as PollState;
      setState(data);
      setError("");
    } catch {
      // offline — keep last state
    }
  }, [pollId]);

  useEffect(() => {
    void load();
    const t = window.setInterval(load, 3000);
    return () => window.clearInterval(t);
  }, [load]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const g = state?.poll || null;
  const isLive = g?.status === "live";
  const isScheduled = g?.status === "scheduled";
  const isOver = g?.status === "closed" || g?.status === "cancelled";
  const voted = Boolean(g && g.my_votes.length > 0);
  const showResults = Boolean(g && (voted || isOver));
  const editing = isLive && (selection !== null || !voted);

  const castVote = async () => {
    if (!g) return;
    const picks = selection ?? g.my_votes;
    setSaving(true);
    try {
      const res = await fetch(`/api/group-polls/${g.id}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ option_indexes: picks }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not save your vote");
        return;
      }
      setSelection(null);
      showToast("Vote saved 📊");
      void load();
    } catch {
      showToast("Network error — vote not saved");
    } finally {
      setSaving(false);
    }
  };

  const toggleOption = (i: number) => {
    if (!g) return;
    const base = selection ?? g.my_votes;
    if (!Number(g.allow_multiple)) {
      setSelection([i]);
      return;
    }
    setSelection(base.includes(i) ? base.filter((x) => x !== i) : [...base, i]);
  };

  const totalVotes = g ? (g.counts || []).reduce((a, b) => a + b, 0) : 0;
  let best = 0;
  if (g) for (let i = 1; i < (g.counts || []).length; i++) if ((g.counts?.[i] || 0) > (g.counts?.[best] || 0)) best = i;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={(e) => {
      e.stopPropagation();
      if (e.target === e.currentTarget) onClose();
    }}>
      <div
        className={`w-full max-w-sm rounded-2xl border p-4 space-y-3 shadow-2xl max-h-[85vh] overflow-y-auto ${
          dark ? "bg-zinc-900 border-zinc-800" : "bg-white border-zinc-200"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] uppercase font-bold tracking-[0.2em] text-sky-400 flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5" />
              {isScheduled ? "Poll scheduled" : isLive ? "Voting open" : g?.status === "cancelled" ? "Poll cancelled" : "Poll closed"}
            </div>
            <h3 className={`text-sm font-bold mt-1 break-words ${dark ? "text-zinc-100" : "text-zinc-900"}`}>{g?.title || "Loading poll…"}</h3>
            {g && (
              <p className={`text-[10px] mt-0.5 ${dark ? "text-zinc-500" : "text-zinc-500"}`}>
                by @{g.creator_username}
                {Number(g.allow_multiple) ? " · multiple choices allowed" : " · one choice"}
              </p>
            )}
          </div>
          <button type="button" onClick={() => void copyLink()} className={`p-1 rounded-lg ${dark ? "text-zinc-400 hover:text-zinc-200" : "text-zinc-500 hover:text-zinc-700"}`} aria-label="Copy poll link" title="Copy link">
            <Link2 className="w-4 h-4" />
          </button>
          <button type="button" onClick={onClose} className={`p-1 rounded-lg ${dark ? "text-zinc-400 hover:text-zinc-200" : "text-zinc-500 hover:text-zinc-700"}`} aria-label="Close poll">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <p className="text-[11px] font-semibold text-rose-400">{error}</p>}

        {g && isScheduled && (
          <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-3 text-center">
            <div className="text-[10px] uppercase font-bold tracking-[0.2em] text-sky-300">Voting opens in</div>
            <div className="text-4xl font-black tabular-nums tracking-tight mt-1">{fmtClock(g.start_time - now)}</div>
            <div className={`text-[10px] mt-1 ${dark ? "text-zinc-400" : "text-zinc-500"}`}>
              {new Date(g.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            </div>
          </div>
        )}

        {g && isLive && g.end_time > 0 && (
          <div className={`text-[10px] text-center font-semibold ${dark ? "text-zinc-400" : "text-zinc-500"}`}>
            ⏳ Voting closes in {fmtClock(g.end_time - now)}
          </div>
        )}

        {g && (
          <div className="space-y-1.5">
            {g.options.map((opt, i) => {
              const count = g.counts?.[i] || 0;
              const pct = g.voter_count > 0 ? Math.round((count / g.voter_count) * 100) : 0;
              const mine = g.my_votes.includes(i);
              const picked = (selection ?? (editing ? g.my_votes : [])).includes(i);
              const selectable = isLive && editing;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={!selectable}
                  onClick={() => toggleOption(i)}
                  className={`relative w-full text-left rounded-xl border px-3 py-2.5 overflow-hidden transition ${
                    selectable
                      ? picked
                        ? "border-sky-400 bg-sky-600/20"
                        : dark
                          ? "border-zinc-700 hover:border-zinc-500"
                          : "border-zinc-300 hover:border-zinc-400"
                      : showResults
                        ? i === best && count > 0
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : dark
                            ? "border-zinc-800"
                            : "border-zinc-200"
                        : dark
                          ? "border-zinc-800"
                          : "border-zinc-200"
                  } ${selectable ? "active:scale-[0.99]" : ""}`}
                >
                  {showResults && (
                    <span
                      className={`absolute inset-y-0 left-0 ${i === best && count > 0 ? "bg-emerald-500/15" : "bg-sky-500/10"}`}
                      style={{ width: `${pct}%` }}
                    />
                  )}
                  <span className="relative flex items-center justify-between gap-2">
                    <span className={`text-[12px] font-semibold break-words ${dark ? "text-zinc-100" : "text-zinc-900"}`}>
                      {selectable && (
                        <span
                          className={`inline-flex w-3.5 h-3.5 mr-1.5 border align-middle ${picked ? "bg-sky-400 border-sky-400" : "border-zinc-500"}`}
                          style={{ borderRadius: Number(g.allow_multiple) ? 5 : 999 }}
                        />
                      )}
                      {mine && !selectable && <Check className="inline w-3.5 h-3.5 mr-1 text-sky-400" />}
                      {opt}
                    </span>
                    {showResults && (
                      <span className="text-[11px] font-black tabular-nums shrink-0">
                        {pct}% · {count}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {g && (
          <div className={`text-[10px] text-center ${dark ? "text-zinc-500" : "text-zinc-500"}`}>
            {g.voter_count} member{g.voter_count === 1 ? "" : "s"} voted{showResults ? ` · ${totalVotes} vote${totalVotes === 1 ? "" : "s"} cast` : " · results appear after you vote"}
          </div>
        )}

        {g && isLive && editing && (
          <div className="flex gap-2">
            {voted && (
              <button
                type="button"
                onClick={() => {
                  setSelection([]);
                  void (async () => {
                    setSaving(true);
                    try {
                      await fetch(`/api/group-polls/${g.id}/vote`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ option_indexes: [] }),
                      });
                      setSelection(null);
                      showToast("Vote withdrawn");
                      void load();
                    } catch {
                      showToast("Check your connection and try again");
                    } finally {
                      setSaving(false);
                    }
                  })();
                }}
                className="flex-1 py-2.5 rounded-xl border border-zinc-700 text-[11px] font-bold text-zinc-300"
              >
                Withdraw
              </button>
            )}
            <button
              type="button"
              disabled={saving || (selection ?? g.my_votes).length === 0}
              onClick={() => void castVote()}
              className="flex-1 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-extrabold uppercase tracking-wide disabled:opacity-50"
            >
              {voted ? "Change vote" : "Cast vote"}
            </button>
          </div>
        )}

        {g && isLive && voted && !editing && selection === null && (
          <button
            type="button"
            onClick={() => setSelection(g.my_votes)}
            className="w-full py-2 rounded-xl border border-zinc-700 text-[11px] font-bold text-zinc-300"
          >
            Change my vote
          </button>
        )}
      </div>
    </div>
  );
}
