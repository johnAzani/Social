"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BarChart3, Plus, Trash2, Loader2, ChevronDown, ChevronUp, XCircle, CheckCircle2, Link2 } from "lucide-react";
import { useConfirm } from "./ConfirmSheet";

export type PollRow = {
  id: string;
  conversation_id: string;
  created_by: string;
  creator_username: string;
  title: string;
  options: string[];
  allow_multiple: number;
  status: string;
  start_time: number;
  end_time: number;
  created_at: number;
  counts: number[];
  voter_count: number;
  my_votes: number[];
};

export type PollPlayInfo = Pick<
  PollRow,
  | "id"
  | "title"
  | "status"
  | "start_time"
  | "end_time"
  | "options"
  | "counts"
  | "voter_count"
  | "my_votes"
  | "allow_multiple"
  | "creator_username"
>;

function statusChip(g: PollRow) {
  if (g.status === "live") return { text: "VOTING OPEN", cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
  if (g.status === "scheduled") return { text: "Scheduled", cls: "bg-sky-500/15 text-sky-300 border-sky-500/40" };
  if (g.status === "cancelled") return { text: "Cancelled", cls: "bg-zinc-700/40 text-zinc-400 border-zinc-600/50" };
  return { text: "Closed", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" };
}

function defaultStartValue(offsetMinutes = 30): string {
  const d = new Date(Date.now() + offsetMinutes * 60_000);
  d.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const END_CHOICES = [
  { label: "Until I close it", seconds: 0 },
  { label: "10 minutes", seconds: 600 },
  { label: "1 hour", seconds: 3600 },
  { label: "24 hours", seconds: 86400 },
  { label: "7 days", seconds: 604800 },
];

export default function GroupPollManager({
  conversationId,
  isAdmin,
  subtle,
  inputBg,
  showToast,
  onPlayPoll,
}: {
  conversationId: string;
  isAdmin: boolean;
  dark: boolean;
  subtle: string;
  inputBg: string;
  showToast: (msg: string) => void;
  onPlayPoll?: (poll: PollPlayInfo) => void;
}) {
  // Destructive actions in this sheet ask first (ConfirmSheet.tsx).
  const confirm = useConfirm();

  const [polls, setPolls] = useState<PollRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [startNow, setStartNow] = useState(false);
  const [startValue, setStartValue] = useState(defaultStartValue(30));
  const [endChoice, setEndChoice] = useState(0);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const loadPolls = useCallback(async () => {
    try {
      const res = await fetch(`/api/group-polls?conversation_id=${encodeURIComponent(conversationId)}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setPolls((d.polls || []) as PollRow[]);
      }
    } catch {
      // offline
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void loadPolls();
    const t = window.setInterval(loadPolls, 8000);
    return () => window.clearInterval(t);
  }, [loadPolls]);

  const resetForm = () => {
    setTitle("");
    setOptions(["", ""]);
    setAllowMultiple(false);
    setStartNow(false);
    setStartValue(defaultStartValue(30));
    setEndChoice(0);
    setFormError("");
  };

  const submit = async () => {
    setFormError("");
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      setFormError("Poll question must be at least 3 characters");
      return;
    }
    const clean = options.map((o) => o.trim()).filter(Boolean);
    if (clean.length < 2) {
      setFormError("Add at least 2 options");
      return;
    }
    if (!startNow) {
      const startMs = new Date(startValue).getTime();
      if (!Number.isFinite(startMs) || startMs < Date.now() - 30_000) {
        setFormError("Pick a start time in the future (or choose “Start now”)");
        return;
      }
    }
    setSaving(true);
    try {
      const startMs = startNow ? 0 : new Date(startValue).getTime();
      const res = await fetch("/api/group-polls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversation_id: conversationId,
          title: trimmedTitle,
          options: clean,
          allow_multiple: allowMultiple,
          start_time: startMs,
          duration_seconds: END_CHOICES[endChoice]?.seconds || 0,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(d.error || "Could not create the poll");
        return;
      }
      showToast(d.status === "scheduled" ? "Poll scheduled! The group is notified when voting opens 📊" : "Poll is live — the group can vote now 📊");
      resetForm();
      setFormOpen(false);
      void loadPolls();
    } catch {
      setFormError("Network error — poll not saved");
    } finally {
      setSaving(false);
    }
  };

  const act = async (pollId: string, action: "start_now" | "close" | "cancel") => {
    // Only cancelling is irreversible — starting and closing are the poll doing
    // its job. Asking about those too would be friction dressed as safety.
    if (action === "cancel") {
      const ok = await confirm({
        title: "Cancel this poll?",
        body: "Votes are discarded and members are told it is off. This cannot be undone.",
        confirmLabel: "Cancel poll",
        cancelLabel: "Keep it",
        tone: "danger",
      });
      if (!ok) return;
    }
    const res = await fetch(`/api/group-polls/${pollId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(d.error || `Could not ${action.replace("_", " ")} poll`);
      return;
    }
    showToast(
      action === "start_now"
        ? "Poll is live — members were notified"
        : action === "close"
          ? "Poll closed — results announced"
          : "Poll cancelled"
    );
    void loadPolls();
  };

  const copyLink = async (pollId: string) => {
    const url = `${window.location.origin}/poll/${pollId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Poll link copied — paste it anywhere 🔗");
    } catch {
      showToast(url);
    }
  };

  const border = "border-zinc-200 dark:border-[#222e35]";

  return (
    <div className={`px-5 pt-4 pb-2 border-t ${border}`}>
      <div className="flex items-center justify-between gap-2">
        <div className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${subtle}`}>
          <BarChart3 className="w-4 h-4 text-sky-400" /> Group Polls
          {polls.length > 0 && <span className="text-[9px] normal-case tracking-normal opacity-70">· {polls.length}</span>}
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setFormOpen((v) => !v)}
            className="flex items-center gap-1 text-[11px] font-bold text-sky-300 bg-sky-600/20 border border-sky-500/40 rounded-lg px-2.5 py-1.5 active:scale-95 transition"
          >
            {formOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} New Poll
          </button>
        )}
      </div>
      <p className={`text-[10px] mt-1 ${subtle}`}>
        {isAdmin
          ? "Create a poll now or schedule it for later — the group is notified the moment voting opens."
          : "Your group admins can create and schedule polls here."}
      </p>

      {formOpen && isAdmin && (
        <div className={`mt-2 rounded-2xl border ${border} ${inputBg} p-3 space-y-2.5`}>
          {formError && <p className="text-[11px] font-semibold text-rose-400">{formError}</p>}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            placeholder="Ask the group… e.g. Where should the meetup be?"
            className="w-full rounded-xl bg-black/20 border border-white/10 px-3 py-2 text-xs font-semibold outline-none placeholder:text-zinc-500"
          />

          <div className="space-y-1.5">
            {options.map((opt, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <span className="text-[9px] font-black text-sky-300 w-5 shrink-0">{i + 1}</span>
                <input
                  value={opt}
                  onChange={(e) => setOptions((os) => os.map((o, j) => (j === i ? e.target.value : o)))}
                  maxLength={120}
                  placeholder={`Option ${i + 1}`}
                  className="flex-1 rounded-lg bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none placeholder:text-zinc-500"
                />
                {options.length > 2 && (
                  <button type="button" onClick={() => setOptions((os) => os.filter((_, j) => j !== i))} className="p-1 text-rose-400" aria-label="Remove option">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
            {options.length < 12 && (
              <button type="button" onClick={() => setOptions((os) => [...os, ""])} className="w-full py-1.5 rounded-lg border border-dashed border-sky-500/40 text-sky-300 text-[11px] font-bold flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Add option
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setAllowMultiple((v) => !v)}
            className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] font-bold transition ${allowMultiple ? "border-sky-400 bg-sky-600/25 text-sky-200" : "border-zinc-700 text-zinc-300"}`}
          >
            {allowMultiple ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
            {allowMultiple ? "Members may pick several options" : "One choice per member"}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Starts</span>
              <button
                type="button"
                onClick={() => setStartNow((v) => !v)}
                className={`w-full rounded-xl border px-2 py-1.5 text-[11px] font-bold transition ${startNow ? "border-emerald-400 bg-emerald-600/25 text-emerald-200" : "border-zinc-700 text-zinc-300"}`}
              >
                {startNow ? "⚡ Starting now" : "⏰ Schedule…"}
              </button>
              {!startNow && (
                <input
                  type="datetime-local"
                  value={startValue}
                  onChange={(e) => setStartValue(e.target.value)}
                  className="w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
                />
              )}
            </div>
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Voting closes</span>
              <select
                value={endChoice}
                onChange={(e) => setEndChoice(Number(e.target.value))}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
              >
                {END_CHOICES.map((c, i) => (
                  <option key={c.seconds} value={i}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => { setFormOpen(false); resetForm(); }} className="flex-1 py-2 rounded-xl border border-zinc-700 text-[11px] font-bold text-zinc-300">
              Cancel
            </button>
            <button type="button" disabled={saving} onClick={() => void submit()} className="flex-1 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-extrabold uppercase tracking-wide disabled:opacity-50 flex items-center justify-center gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {startNow ? "Create poll" : "Schedule poll"}
            </button>
          </div>
        </div>
      )}

      {!loading && polls.length > 0 && (
        <div className="mt-2 space-y-1">
          {polls.slice(0, 6).map((p) => {
            const chip = statusChip(p);
            let best = 0;
            for (let i = 1; i < p.counts.length; i++) if ((p.counts[i] || 0) > (p.counts[best] || 0)) best = i;
            return (
              <div key={p.id} className="flex items-center gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-2.5 py-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${p.status === "live" ? "bg-emerald-400 animate-pulse" : p.status === "scheduled" ? "bg-sky-400" : p.status === "closed" ? "bg-amber-400" : "bg-zinc-600"}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-[11px] font-bold truncate">{p.title}</p>
                    <span className={`text-[8px] font-extrabold uppercase tracking-wide border rounded-full px-1.5 py-0.5 ${chip.cls}`}>{chip.text}</span>
                  </div>
                  <p className={`text-[9px] ${subtle} truncate`}>
                    {p.options.length} options · {p.voter_count} voted
                    {p.status === "scheduled"
                      ? ` · ${new Date(p.start_time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                      : p.status === "closed" && p.voter_count > 0
                        ? ` · 🏆 “${p.options[best]}”`
                        : p.status === "cancelled"
                          ? " · cancelled"
                          : p.my_votes.length > 0
                            ? " · you voted ✓"
                            : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copyLink(p.id)}
                  className="p-1.5 text-zinc-400 hover:text-zinc-200 shrink-0"
                  aria-label="Copy poll link"
                  title="Copy link"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
                {onPlayPoll && p.status === "live" && (
                  <button type="button" onClick={() => onPlayPoll(p)} className="text-[10px] font-extrabold uppercase tracking-wide text-black bg-emerald-400 hover:bg-emerald-300 px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition">
                    {p.my_votes.length > 0 ? "Results" : "Vote"}
                  </button>
                )}
                {onPlayPoll && p.status === "scheduled" && (
                  <button type="button" onClick={() => onPlayPoll(p)} className="text-[10px] font-bold text-sky-300 border border-sky-500/50 px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition">
                    View
                  </button>
                )}
                {onPlayPoll && (p.status === "closed" || p.status === "cancelled") && (
                  <button type="button" onClick={() => onPlayPoll(p)} className="text-[10px] font-bold text-amber-300 border border-amber-500/40 px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition">
                    Results
                  </button>
                )}
                {isAdmin && p.status === "scheduled" && (
                  <>
                    <button type="button" onClick={() => void act(p.id, "start_now")} className="text-[10px] font-bold text-emerald-400 px-2 py-1 rounded-lg hover:bg-emerald-500/10 shrink-0">
                      Start
                    </button>
                    <button type="button" onClick={() => void act(p.id, "cancel")} className="text-[10px] font-bold text-rose-400 px-2 py-1 rounded-lg hover:bg-rose-500/10 shrink-0">
                      Cancel
                    </button>
                  </>
                )}
                {isAdmin && p.status === "live" && (
                  <button type="button" onClick={() => void act(p.id, "close")} className="text-[10px] font-bold text-amber-400 px-2 py-1 rounded-lg hover:bg-amber-500/10 shrink-0">
                    Close
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {loading && <p className={`text-[10px] py-2 ${subtle}`}>Loading polls…</p>}
    </div>
  );
}
