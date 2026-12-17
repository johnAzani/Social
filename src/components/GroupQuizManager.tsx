"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Brain, Plus, Trash2, Loader2, Zap, Hourglass, Trophy, XCircle, ChevronDown, ChevronUp, Link2 } from "lucide-react";
import { useConfirm } from "./ConfirmSheet";

type GameRow = {
  id: string;
  title: string;
  mode: string;
  status: string;
  start_time: number;
  started_at: number;
  ended_at: number;
  per_question_seconds: number;
  duration_seconds: number;
  reminder_minutes: number;
  questions_count: number;
  player_count: number;
  winner_username: string;
  my_joined: boolean;
  my_score: number;
  creator_username: string;
};

export type QuizPlayInfo = Pick<
  GameRow,
  | "id"
  | "title"
  | "mode"
  | "status"
  | "start_time"
  | "ended_at"
  | "questions_count"
  | "player_count"
  | "winner_username"
  | "my_joined"
  | "my_score"
>;

type DraftQuestion = { q: string; options: string[]; answer: number };

const emptyQuestion = (): DraftQuestion => ({ q: "", options: ["", "", "", ""], answer: 0 });

function defaultStartValue(offsetMinutes = 30): string {
  const d = new Date(Date.now() + offsetMinutes * 60_000);
  d.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function statusChip(g: GameRow) {
  if (g.status === "live") return { text: "LIVE NOW", cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
  if (g.status === "scheduled") return { text: "Scheduled", cls: "bg-violet-500/15 text-violet-300 border-violet-500/40" };
  if (g.status === "cancelled") return { text: "Cancelled", cls: "bg-zinc-700/40 text-zinc-400 border-zinc-600/50" };
  return { text: "Ended", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" };
}

export default function GroupQuizManager({
  conversationId,
  isAdmin,
  dark,
  subtle,
  inputBg,
  showToast,
  onPlayGame,
}: {
  conversationId: string;
  isAdmin: boolean;
  dark: boolean;
  subtle: string;
  inputBg: string;
  showToast: (msg: string) => void;
  onPlayGame?: (game: QuizPlayInfo) => void;
}) {
  // Destructive actions in this sheet ask first (ConfirmSheet.tsx).
  const confirm = useConfirm();

  const [games, setGames] = useState<GameRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);

  // Form state
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"live" | "self_paced">("live");
  const [startValue, setStartValue] = useState(defaultStartValue(30));
  const [perQuestion, setPerQuestion] = useState(15);
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [reminderMinutes, setReminderMinutes] = useState(10);
  const [questions, setQuestions] = useState<DraftQuestion[]>([emptyQuestion()]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const loadGames = useCallback(async () => {
    try {
      const res = await fetch(`/api/group-games?conversation_id=${encodeURIComponent(conversationId)}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setGames(Array.isArray(d.games) ? d.games : []);
      }
    } catch {
      // offline
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void loadGames();
    const t = window.setInterval(loadGames, 8000);
    return () => window.clearInterval(t);
  }, [loadGames]);

  const resetForm = () => {
    setTitle("");
    setMode("live");
    setStartValue(defaultStartValue(30));
    setPerQuestion(15);
    setDurationMinutes(10);
    setReminderMinutes(10);
    setQuestions([emptyQuestion()]);
    setFormError("");
  };

  const updateQuestion = (idx: number, patch: Partial<DraftQuestion>) => {
    setQuestions((qs) => qs.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };
  const updateOption = (qIdx: number, oIdx: number, value: string) => {
    setQuestions((qs) => qs.map((q, i) => (i === qIdx ? { ...q, options: q.options.map((o, j) => (j === oIdx ? value : o)) } : q)));
  };

  const submit = async () => {
    setFormError("");
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      setFormError("Quiz title must be at least 3 characters");
      return;
    }
    const startMs = new Date(startValue).getTime();
    if (!Number.isFinite(startMs) || startMs < Date.now() - 30_000) {
      setFormError("Pick a start time in the future");
      return;
    }
    const cleanQuestions = questions.map((q, i) => {
      const qText = q.q.trim();
      const options = q.options.map((o) => o.trim());
      if (qText.length < 3) return { error: `Question ${i + 1} needs at least 3 characters` } as const;
      if (options.some((o) => !o)) return { error: `Question ${i + 1}: fill in all 4 options` } as const;
      if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return { error: `Question ${i + 1}: options must be different` } as const;
      return { q: qText, options, answer: q.answer } as const;
    });
    const bad = cleanQuestions.find((q) => "error" in q) as { error: string } | undefined;
    if (bad) {
      setFormError(bad.error);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/group-games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversation_id: conversationId,
          title: trimmedTitle,
          mode,
          start_time: startMs,
          per_question_seconds: perQuestion,
          duration_seconds: durationMinutes * 60,
          reminder_minutes: reminderMinutes,
          questions: cleanQuestions.map(({ q, options, answer }) => ({ q, options, answer })),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(d.error || "Could not schedule the quiz");
        return;
      }
      showToast("Quiz scheduled! The group gets a heads-up before it starts 🧠");
      resetForm();
      setFormOpen(false);
      void loadGames();
    } catch {
      setFormError("Network error — quiz not scheduled");
    } finally {
      setSaving(false);
    }
  };

  const act = async (gameId: string, action: "cancel" | "end") => {
    // Ending announces results; cancelling throws the game away. Only the
    // irreversible one asks.
    if (action === "cancel") {
      const ok = await confirm({
        title: "Cancel this quiz?",
        body: "Scores are discarded and members are told it is off. This cannot be undone.",
        confirmLabel: "Cancel quiz",
        cancelLabel: "Keep it",
        tone: "danger",
      });
      if (!ok) return;
    }
    const res = await fetch(`/api/group-games/${gameId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(d.error || `Could not ${action} quiz`);
      return;
    }
    showToast(action === "cancel" ? "Quiz cancelled — members were notified" : "Quiz ended — results announced");
    void loadGames();
  };

  const copyLink = async (gameId: string) => {
    const url = `${window.location.origin}/quiz/${gameId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Quiz link copied — paste it anywhere 🔗");
    } catch {
      showToast(url);
    }
  };

  const border = "border-zinc-200 dark:border-[#222e35]";

  return (
    <div className={`px-5 pt-4 pb-2 border-t ${border}`}>
      <div className="flex items-center justify-between gap-2">
        <div className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${subtle}`}>
          <Brain className="w-4 h-4 text-violet-400" /> Group Quiz Games
          {games.length > 0 && <span className="text-[9px] normal-case tracking-normal opacity-70">· {games.length}</span>}
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setFormOpen((v) => !v)}
            className="flex items-center gap-1 text-[11px] font-bold text-violet-300 bg-violet-600/20 border border-violet-500/40 rounded-lg px-2.5 py-1.5 active:scale-95 transition"
          >
            {formOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} New Quiz
          </button>
        )}
      </div>
      <p className={`text-[10px] mt-1 ${subtle}`}>
        {isAdmin ? "Schedule a multiple-choice quiz for the group. Everyone gets a heads-up before it starts — and again when it goes live." : "Your group admins can schedule quiz games here."}
      </p>

      {/* Create form */}
      {formOpen && isAdmin && (
        <div className={`mt-2 rounded-2xl border ${border} ${inputBg} p-3 space-y-2.5`}>
          {formError && <p className="text-[11px] font-semibold text-rose-400">{formError}</p>}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            placeholder="Quiz title — e.g. Friday Football Trivia"
            className="w-full rounded-xl bg-black/20 border border-white/10 px-3 py-2 text-xs font-semibold outline-none placeholder:text-zinc-500"
          />

          {/* Mode picker */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode("live")}
              className={`rounded-xl border p-2 text-left transition ${mode === "live" ? "border-violet-400 bg-violet-600/25 ring-1 ring-violet-400" : "border-zinc-700"}`}
            >
              <Zap className="w-4 h-4 text-amber-400 mb-1" />
              <p className="text-[10px] font-extrabold uppercase tracking-wide">Live showdown</p>
              <p className="text-[9px] leading-snug opacity-80 mt-0.5">Synced question for everyone; faster correct answers score more</p>
            </button>
            <button
              type="button"
              onClick={() => setMode("self_paced")}
              className={`rounded-xl border p-2 text-left transition ${mode === "self_paced" ? "border-violet-400 bg-violet-600/25 ring-1 ring-violet-400" : "border-zinc-700"}`}
            >
              <Hourglass className="w-4 h-4 text-sky-400 mb-1" />
              <p className="text-[10px] font-extrabold uppercase tracking-wide">Chill trivia</p>
              <p className="text-[9px] leading-snug opacity-80 mt-0.5">Everyone answers at their own pace before the timer runs out</p>
            </button>
          </div>

          {/* Schedule + timing */}
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Starts</span>
              <input
                type="datetime-local"
                value={startValue}
                onChange={(e) => setStartValue(e.target.value)}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
              />
            </label>
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Remind group</span>
              <select value={reminderMinutes} onChange={(e) => setReminderMinutes(Number(e.target.value))} className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]">
                <option value={0}>No reminder</option>
                <option value={5}>5 min before</option>
                <option value={10}>10 min before</option>
                <option value={30}>30 min before</option>
                <option value={60}>1 hour before</option>
                <option value={1440}>1 day before</option>
              </select>
            </label>
            {mode === "live" ? (
              <label className="block col-span-2">
                <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Seconds per question · {perQuestion}s</span>
                <input type="range" min={5} max={60} step={5} value={perQuestion} onChange={(e) => setPerQuestion(Number(e.target.value))} className="mt-1 w-full accent-violet-500" />
              </label>
            ) : (
              <label className="block col-span-2">
                <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Time to finish · {durationMinutes} min</span>
                <input type="range" min={2} max={60} step={2} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} className="mt-1 w-full accent-violet-500" />
              </label>
            )}
          </div>

          {/* Questions */}
          <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
            {questions.map((q, qi) => (
              <div key={qi} className="rounded-xl border border-white/10 p-2 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-[9px] font-black text-violet-300 w-5 shrink-0">Q{qi + 1}</span>
                  <input
                    value={q.q}
                    onChange={(e) => updateQuestion(qi, { q: e.target.value })}
                    maxLength={300}
                    placeholder="Question text…"
                    className="flex-1 rounded-lg bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none placeholder:text-zinc-500"
                  />
                  {questions.length > 1 && (
                    <button type="button" onClick={() => setQuestions((qs) => qs.filter((_, i) => i !== qi))} className="p-1 text-rose-400" aria-label="Remove question">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {q.options.map((opt, oi) => (
                  <div key={oi} className="flex items-center gap-1.5 pl-7">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={q.answer === oi}
                      aria-label={`Mark option ${String.fromCharCode(65 + oi)} as correct`}
                      onClick={() => updateQuestion(qi, { answer: oi })}
                      className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${q.answer === oi ? "border-emerald-400 bg-emerald-400" : "border-zinc-600"}`}
                    >
                      {q.answer === oi && <span className="w-1.5 h-1.5 rounded-full bg-black" />}
                    </button>
                    <input
                      value={opt}
                      onChange={(e) => updateOption(qi, oi, e.target.value)}
                      maxLength={120}
                      placeholder={`Option ${String.fromCharCode(65 + oi)}${q.answer === oi ? " (correct)" : ""}`}
                      className={`flex-1 rounded-lg bg-black/20 border px-2 py-1.5 text-[11px] outline-none placeholder:text-zinc-500 ${q.answer === oi ? "border-emerald-500/50" : "border-white/10"}`}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
          {questions.length < 15 && (
            <button type="button" onClick={() => setQuestions((qs) => [...qs, emptyQuestion()])} className="w-full py-1.5 rounded-lg border border-dashed border-violet-500/40 text-violet-300 text-[11px] font-bold flex items-center justify-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Add question
            </button>
          )}

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => { setFormOpen(false); resetForm(); }} className="flex-1 py-2 rounded-xl border border-zinc-700 text-[11px] font-bold text-zinc-300">
              Cancel
            </button>
            <button type="button" disabled={saving} onClick={() => void submit()} className="flex-1 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-extrabold uppercase tracking-wide disabled:opacity-50 flex items-center justify-center gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Schedule quiz
            </button>
          </div>
        </div>
      )}

      {/* Existing games */}
      {!loading && games.length > 0 && (
        <div className="mt-2 space-y-1">
          {games.slice(0, 6).map((g) => {
            const chip = statusChip(g);
            return (
              <div key={g.id} className="flex items-center gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-2.5 py-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${g.status === "live" ? "bg-emerald-400 animate-pulse" : g.status === "scheduled" ? "bg-violet-400" : g.status === "ended" ? "bg-amber-400" : "bg-zinc-600"}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-[11px] font-bold truncate">{g.title}</p>
                    <span className={`text-[8px] font-extrabold uppercase tracking-wide border rounded-full px-1.5 py-0.5 ${chip.cls}`}>{chip.text}</span>
                  </div>
                  <p className={`text-[9px] ${subtle} truncate`}>
                    {g.mode === "live" ? "⚡ Live" : "🐢 Chill"} · {g.questions_count}Q · {g.player_count} playing ·{" "}
                    {g.status === "scheduled"
                      ? new Date(g.start_time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                      : g.status === "ended" && g.winner_username
                        ? `🏆 @${g.winner_username} won`
                        : g.status === "cancelled"
                          ? "cancelled"
                          : "play from here or the chat banner"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copyLink(g.id)}
                  className="p-1.5 text-zinc-400 hover:text-zinc-200 shrink-0"
                  aria-label="Copy quiz link"
                  title="Copy link"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
                {onPlayGame && g.status === "live" && (
                  <button
                    type="button"
                    onClick={() => onPlayGame(g)}
                    className="text-[10px] font-extrabold uppercase tracking-wide text-black bg-emerald-400 hover:bg-emerald-300 px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition"
                  >
                    Play
                  </button>
                )}
                {onPlayGame && g.status === "scheduled" && (
                  <button
                    type="button"
                    onClick={() => onPlayGame(g)}
                    className="text-[10px] font-bold text-violet-300 border border-violet-500/50 px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition"
                  >
                    {g.my_joined ? "View" : "I'm in"}
                  </button>
                )}
                {onPlayGame && g.status === "ended" && (
                  <button
                    type="button"
                    onClick={() => onPlayGame(g)}
                    className="text-[10px] font-bold text-amber-300 border border-amber-500/40 px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition"
                  >
                    Results
                  </button>
                )}
                {isAdmin && g.status === "scheduled" && (
                  <button type="button" onClick={() => void act(g.id, "cancel")} className="text-[10px] font-bold text-rose-400 px-2 py-1 rounded-lg hover:bg-rose-500/10 shrink-0">
                    Cancel
                  </button>
                )}
                {isAdmin && g.status === "live" && (
                  <button type="button" onClick={() => void act(g.id, "end")} className="text-[10px] font-bold text-amber-400 px-2 py-1 rounded-lg hover:bg-amber-500/10 shrink-0">
                    End now
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {loading && <p className={`text-[10px] py-2 ${subtle}`}>Loading quizzes…</p>}
    </div>
  );
}
