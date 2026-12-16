"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  X,
  Brain,
  Trophy,
  Zap,
  Hourglass,
  CheckCircle2,
  XCircle,
  ChevronLeft,
  ChevronRight,
  Users,
  Crown,
  ListChecks,
  Link2,
} from "lucide-react";
import type { User } from "./types";

interface PublicQuestion {
  i: number;
  q: string;
  options: string[];
  answer?: number;
}
interface PlayerRow {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  score: number;
  answered: number;
  joined_at: number;
  finished_at: number;
}
interface GameState {
  game: {
    id: string;
    title: string;
    mode: string;
    status: string;
    start_time: number;
    started_at: number;
    ended_at: number;
    per_question_seconds: number;
    duration_seconds: number;
    total_questions: number;
    game_end_at: number;
    current_question: number | null;
    question_end_at: number | null;
    questions: PublicQuestion[];
    winner: { username: string; display_name: string; avatar_url: string } | null;
    can_manage: boolean;
  };
  players: PlayerRow[];
  me: {
    joined: boolean;
    score: number;
    answers: Record<string, { a: number; correct: boolean }>;
    finished_at: number;
  };
  server_now: number;
}

const OPTION_LETTERS = ["A", "B", "C", "D"];
const OPTION_STYLES = [
  "from-rose-500 to-red-600",
  "from-sky-500 to-blue-600",
  "from-amber-400 to-orange-500",
  "from-emerald-500 to-teal-600",
];

function fmtClock(ms: number): string {
  if (ms <= 0) return "0:00";
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function AvatarCircle({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" | "lg" }) {
  const sz = size === "sm" ? "w-7 h-7 text-[10px]" : size === "lg" ? "w-16 h-16 text-lg" : "w-10 h-10 text-xs";
  if (url) return <img src={url} alt={name} className={`${sz} rounded-full object-cover bg-zinc-800`} />;
  return (
    <div className={`${sz} rounded-full bg-gradient-to-br from-violet-500 to-purple-700 text-white font-bold flex items-center justify-center`}>
      {(name || "?").slice(0, 2).toUpperCase()}
    </div>
  );
}

export default function QuizGameModal({
  gameId,
  me,
  dark,
  onClose,
  showToast,
}: {
  gameId: string;
  me: User | null;
  dark: boolean;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const [state, setState] = useState<GameState | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState<number>(() => Date.now());
  const [viewIdx, setViewIdx] = useState(0);
  const [answering, setAnswering] = useState(false);
  const [flash, setFlash] = useState<{ correct: boolean; points: number } | null>(null);

  const copyLink = async () => {
    const url = `${window.location.origin}/quiz/${gameId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Quiz link copied — paste it anywhere 🔗");
    } catch {
      showToast(url);
    }
  };
  const flashTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/group-games/${gameId}`, { cache: "no-store" });
      if (res.status === 401) {
        setError("Sign in required");
        return;
      }
      if (!res.ok) {
        setError("Quiz not found");
        return;
      }
      const data = (await res.json()) as GameState;
      setState(data);
      setError("");
    } catch {
      // offline — keep last state
    }
  }, [gameId]);

  // Poll: fast while live, slow otherwise
  useEffect(() => {
    void load();
    const t = window.setInterval(load, state?.game.status === "live" ? 1500 : 4000);
    return () => window.clearInterval(t);
  }, [load, state?.game.status]);

  // Local ticking clock for countdown bars
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);

  // Reset flash when the visible question changes
  const visibleKey = state?.game.mode === "live" ? state?.game.current_question : viewIdx;
  useEffect(() => {
    setFlash(null);
  }, [visibleKey]);

  useEffect(() => {
    return () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, []);

  const joinGame = async () => {
    try {
      const res = await fetch(`/api/group-games/${gameId}/join`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not join the quiz");
        return;
      }
      showToast("You're in! Good luck 🍀");
      void load();
    } catch {
      showToast("Network error — could not join");
    }
  };

  const answer = async (questionIndex: number, option: number) => {
    if (answering) return;
    setAnswering(true);
    try {
      const res = await fetch(`/api/group-games/${gameId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "answer", questionIndex, option }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not submit answer");
        void load();
        return;
      }
      setFlash({ correct: Boolean(d.correct), points: Number(d.points || 0) });
      flashTimer.current = window.setTimeout(() => setFlash(null), 1600);
      void load();
    } catch {
      showToast("Network error — answer not submitted");
    } finally {
      setAnswering(false);
    }
  };

  const card = "bg-white border-zinc-200 text-zinc-900 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-100";
  const subtle = "text-zinc-500 dark:text-zinc-400";

  const g = state?.game;
  const players = state?.players ?? [];
  const myAnswers = state?.me.answers ?? {};
  const myScore = state?.me.score ?? 0;
  const total = g?.total_questions ?? 0;

  const isLive = g?.status === "live";
  const isEnded = g?.status === "ended" || g?.status === "cancelled";
  const isScheduled = g?.status === "scheduled";

  const currentLiveIdx = g?.mode === "live" ? g?.current_question ?? 0 : viewIdx;
  const shownQuestion = g?.questions?.[currentLiveIdx];

  const questionWindowMs = (g?.per_question_seconds || 15) * 1000;
  const liveQuestionEnd = g?.question_end_at ?? null;
  const liveTimeLeft = liveQuestionEnd ? Math.max(0, liveQuestionEnd - now) : null;
  const overallTimeLeft = isLive && g?.mode === "self_paced" ? Math.max(0, g.game_end_at - now) : null;
  const lobbyCountdown = isScheduled && g ? Math.max(0, g.start_time - now) : 0;

  const answeredCount = Object.keys(myAnswers).length;
  const iAnsweredShown = shownQuestion ? Boolean(myAnswers[String(shownQuestion.i)]) : false;
  const iFinishedAll = total > 0 && answeredCount >= total;

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Group quiz"
      onClick={(e) => e.stopPropagation()}
    >
      <div className={`w-full sm:max-w-md max-h-[94vh] sm:rounded-2xl rounded-t-2xl border shadow-2xl flex flex-col overflow-hidden ${card}`}>
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/5 bg-gradient-to-r from-violet-600/20 via-purple-600/10 to-transparent">
          <div className="flex items-center gap-2 min-w-0">
            <Brain className="w-5 h-5 text-violet-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold truncate leading-tight">{g?.title || "Group Quiz"}</h2>
              <p className={`text-[10px] ${subtle}`}>
                {g?.mode === "self_paced" ? "🐢 Chill mode — answer at your pace" : "⚡ Live showdown — faster = more points"}
                {total > 0 ? ` · ${total} question${total === 1 ? "" : "s"}` : ""}
              </p>
            </div>
          </div>
          <button onClick={() => void copyLink()} aria-label="Copy quiz link" title="Copy link" className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-zinc-100">
            <Link2 className="w-4 h-4" />
          </button>
          <button onClick={onClose} aria-label="Close quiz" className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-zinc-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {error && <p className="text-xs text-rose-400 text-center py-6">{error}</p>}

          {!error && !g && (
            <div className="flex flex-col items-center py-10 gap-3">
              <Hourglass className="w-8 h-8 text-violet-400 animate-spin" style={{ animationDuration: "2.4s" }} />
              <p className={`text-xs ${subtle}`}>Loading quiz…</p>
            </div>
          )}

          {/* NOT JOINED */}
          {g && !state?.me.joined && !isEnded && (
            <div className="flex flex-col items-center text-center gap-4 py-6">
              <Brain className="w-16 h-16 text-violet-400" strokeWidth={1.4} />
              <div>
                <p className="font-extrabold text-lg leading-tight">{g.title}</p>
                <p className={`text-xs mt-1 ${subtle}`}>
                  {isScheduled
                    ? `Starts ${new Date(g.start_time).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}`
                    : "LIVE — join right now!"}
                </p>
                <p className={`text-[11px] mt-2 ${subtle}`}>{players.length} already in · {total} questions · winner takes the glory 🏆</p>
              </div>
              <button onClick={() => void joinGame()} className="px-8 py-3 rounded-2xl bg-gradient-to-r from-violet-600 to-purple-600 text-white font-extrabold tracking-wide shadow-lg shadow-violet-900/40 active:scale-95 transition">
                {isScheduled ? "I'M IN — JOIN" : "JOIN THE QUIZ"}
              </button>
            </div>
          )}

          {/* LOBBY (scheduled + joined) */}
          {g && state?.me.joined && isScheduled && (
            <div className="flex flex-col items-center text-center gap-4 py-4">
              <div className="text-[10px] uppercase font-bold tracking-[0.2em] text-violet-300">Waiting room</div>
              <div className="text-5xl font-black tabular-nums tracking-tight">{fmtClock(lobbyCountdown)}</div>
              <p className={`text-xs ${subtle}`}>until the quiz starts</p>
              <div className="flex -space-x-2 my-1">
                {players.slice(0, 8).map((p) => (
                  <div key={p.user_id} className="ring-2 ring-zinc-900 rounded-full">
                    <AvatarCircle name={p.display_name} url={p.avatar_url} size="sm" />
                  </div>
                ))}
                {players.length > 8 && (
                  <div className="w-7 h-7 rounded-full bg-zinc-700 text-[10px] font-bold flex items-center justify-center ring-2 ring-zinc-900">+{players.length - 8}</div>
                )}
              </div>
              <p className="text-[11px] text-violet-300 font-semibold">{players.length} player{players.length === 1 ? "" : "s"} in · you're in ✓</p>
              <p className={`text-[10px] leading-relaxed max-w-[260px] ${subtle}`}>
                {g.mode === "self_paced"
                  ? "Chill mode: once it starts you answer at your own pace before the timer runs out."
                  : "Live mode: everyone gets the same question at the same moment. Faster correct answers score more."}
              </p>
            </div>
          )}

          {/* LIVE — question screen */}
          {g && state?.me.joined && isLive && shownQuestion && (
            <div className="space-y-3">
              {/* Progress + my score */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-violet-300">
                  Question {currentLiveIdx + 1}/{total}
                </span>
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-300">Score · {myScore}</span>
              </div>

              {/* Timer */}
              {g.mode === "live" && liveTimeLeft !== null && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-bold">
                    <span className="text-zinc-400 uppercase">Time</span>
                    <span className={liveTimeLeft < 4000 ? "text-rose-400" : "text-zinc-300"}>{fmtClock(liveTimeLeft)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${liveTimeLeft < 4000 ? "bg-gradient-to-r from-rose-500 to-red-500" : "bg-gradient-to-r from-violet-500 to-fuchsia-500"}`}
                      style={{ width: `${Math.max(0, Math.min(100, (liveTimeLeft / questionWindowMs) * 100))}%` }}
                    />
                  </div>
                </div>
              )}
              {overallTimeLeft !== null && (
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="text-zinc-400 uppercase">Quiz ends</span>
                  <span className={overallTimeLeft < 30000 ? "text-rose-400" : "text-zinc-300"}>{fmtClock(overallTimeLeft)}</span>
                </div>
              )}

              {/* Question */}
              <div className="rounded-2xl border border-violet-500/20 bg-violet-500/5 p-3 text-center">
                <p className="text-sm font-bold leading-snug">{shownQuestion.q}</p>
              </div>

              {/* Options */}
              <div className="grid grid-cols-1 gap-2">
                {shownQuestion.options.map((opt, oi) => {
                  const mineSel = myAnswers[String(shownQuestion.i)]?.a === oi;
                  const revealed = shownQuestion.answer !== undefined;
                  const isCorrectOption = revealed && shownQuestion.answer === oi;
                  const myCorrect = myAnswers[String(shownQuestion.i)]?.correct;
                  const timeUp = g.mode === "live" && liveTimeLeft !== null && liveTimeLeft <= 0;
                  const locked = iAnsweredShown || timeUp || flash !== null;

                  let cls = `relative flex items-center gap-2 w-full rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-white bg-gradient-to-r ${OPTION_STYLES[oi]} shadow active:scale-[0.98] transition`;
                  if (revealed) {
                    if (isCorrectOption) cls = "relative flex items-center gap-2 w-full rounded-xl px-3 py-2.5 text-left text-xs font-bold text-white bg-gradient-to-r from-emerald-500 to-green-600 ring-2 ring-emerald-300";
                    else if (mineSel) cls = "relative flex items-center gap-2 w-full rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-white bg-gradient-to-r from-zinc-600 to-zinc-700 line-through opacity-80";
                    else cls = "relative flex items-center gap-2 w-full rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-zinc-300 bg-zinc-800";
                  } else if (mineSel) {
                    cls = `relative flex items-center gap-2 w-full rounded-xl px-3 py-2.5 text-left text-xs font-bold text-white bg-gradient-to-r ${OPTION_STYLES[oi]} ring-2 ring-white/70`;
                  } else if (locked) {
                    cls = `relative flex items-center gap-2 w-full rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-zinc-400 bg-zinc-800 opacity-70`;
                  }

                  return (
                    <button
                      key={oi}
                      disabled={locked}
                      onClick={() => void answer(shownQuestion.i, oi)}
                      className={cls}
                    >
                      <span className="w-6 h-6 rounded-lg bg-black/25 flex items-center justify-center text-[10px] font-black shrink-0">{OPTION_LETTERS[oi]}</span>
                      <span className="min-w-0 flex-1">{opt}</span>
                      {revealed && isCorrectOption && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                      {mineSel && !revealed && <span className="text-[9px] font-black uppercase tracking-wide shrink-0 opacity-90">Your pick</span>}
                    </button>
                  );
                })}
              </div>

              {/* Flash feedback */}
              {flash && (
                <div className={`flex items-center justify-center gap-2 rounded-xl py-2 text-sm font-extrabold ${flash.correct ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>
                  {flash.correct ? <CheckCircle2 className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
                  {flash.correct ? `Correct! +${flash.points} pts` : "Wrong answer"}
                </div>
              )}

              {/* Live: waiting state / next nav */}
              {g.mode === "live" && iAnsweredShown && !flash && (
                <p className={`text-center text-[10px] ${subtle}`}>Locked in ✓ — waiting for the next question…</p>
              )}
              {g.mode === "live" && iFinishedAll && (
                <p className="text-center text-[11px] font-bold text-emerald-300">All questions answered — waiting for the quiz to end!</p>
              )}
              {g.mode === "self_paced" && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button onClick={() => setViewIdx((i) => Math.max(0, i - 1))} disabled={viewIdx === 0} className="p-2 rounded-lg border border-zinc-700 disabled:opacity-30" aria-label="Previous question">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="flex gap-1.5 flex-wrap justify-center">
                    {g.questions.map((q) => (
                      <button
                        key={q.i}
                        onClick={() => setViewIdx(q.i)}
                        className={`w-7 h-7 rounded-lg text-[10px] font-bold border transition ${
                          q.i === viewIdx
                            ? "border-violet-400 bg-violet-600 text-white"
                            : myAnswers[String(q.i)]
                              ? myAnswers[String(q.i)].correct
                                ? "border-emerald-600 bg-emerald-900/40 text-emerald-300"
                                : "border-rose-600 bg-rose-900/40 text-rose-300"
                              : "border-zinc-700 text-zinc-400"
                        }`}
                      >
                        {q.i + 1}
                      </button>
                    ))}
                  </div>
                  <button onClick={() => setViewIdx((i) => Math.min(total - 1, i + 1))} disabled={viewIdx >= total - 1} className="p-2 rounded-lg border border-zinc-700 disabled:opacity-30" aria-label="Next question">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ENDED — podium + review */}
          {g && isEnded && (
            <div className="space-y-4">
              {g.status === "cancelled" ? (
                <div className="text-center py-4">
                  <XCircle className="w-10 h-10 text-rose-400 mx-auto mb-2" />
                  <p className="font-bold">This quiz was cancelled</p>
                </div>
              ) : (
                <>
                  <div className="text-center">
                    <Trophy className="w-10 h-10 text-amber-400 mx-auto mb-1" />
                    <p className="text-[10px] uppercase tracking-[0.2em] text-amber-400 font-extrabold">Quiz complete</p>
                    <p className="text-sm font-bold mt-0.5">{g.winner ? `🏆 @${g.winner.username} wins!` : "No scores this round"}</p>
                  </div>
                  {/* Podium */}
                  <div className="flex items-end justify-center gap-3">
                    {[players[1], players[0], players[2]].filter(Boolean).map((p) => {
                      const rank = players.indexOf(p) + 1;
                      const first = rank === 1;
                      return (
                        <div key={p.user_id} className={`flex flex-col items-center gap-1 ${first ? "-translate-y-2" : ""}`}>
                          {first && <Crown className="w-5 h-5 text-amber-400" />}
                          <AvatarCircle name={p.display_name} url={p.avatar_url} size={first ? "lg" : "md"} />
                          <p className="text-[10px] font-bold max-w-[72px] truncate">{p.display_name}</p>
                          <p className="text-[9px] text-amber-300 font-extrabold">{p.score} pts</p>
                          <div className={`w-12 rounded-t-lg ${first ? "h-14 bg-amber-500/30" : rank === 2 ? "h-10 bg-zinc-500/30" : "h-7 bg-orange-800/40"} flex items-start justify-center pt-1 text-[10px] font-black text-zinc-300`}>
                            {rank}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {state?.me.joined && (
                    <p className="text-center text-[11px] font-semibold text-violet-300">
                      You scored {myScore} pts{players.length > 0 ? ` · #${players.findIndex((p) => p.username === me?.username) + 1 || players.length + 1} of ${players.length}` : ""}
                    </p>
                  )}
                  {/* Review answers */}
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] uppercase font-extrabold tracking-widest text-zinc-400 mb-1.5">
                      <ListChecks className="w-3.5 h-3.5" /> Answer review
                    </div>
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {g.questions.map((q) => (
                        <div key={q.i} className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-2">
                          <p className="text-[11px] font-bold">{q.i + 1}. {q.q}</p>
                          <div className="grid grid-cols-1 gap-1 mt-1">
                            {q.options.map((opt, oi) => {
                              const isCorrect = q.answer === oi;
                              const mineSel = myAnswers[String(q.i)]?.a === oi;
                              return (
                                <div
                                  key={oi}
                                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] ${
                                    isCorrect ? "bg-emerald-600/20 text-emerald-300 border border-emerald-600/40" : mineSel ? "bg-rose-600/10 text-rose-300 border border-rose-700/40" : "text-zinc-400"
                                  }`}
                                >
                                  <span className="font-black">{OPTION_LETTERS[oi]}</span> {opt}
                                  {isCorrect && <span className="ml-auto">✓</span>}
                                  {mineSel && <span className="ml-auto text-[8px] uppercase">you</span>}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Live standings strip */}
          {g && isLive && players.length > 0 && (
            <div>
              <div className={`flex items-center gap-1.5 text-[9px] uppercase font-extrabold tracking-widest mb-1 ${subtle}`}>
                <Users className="w-3 h-3" /> Live standings
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {players.map((p, idx) => (
                  <div key={p.user_id} className="flex flex-col items-center shrink-0 w-14">
                    <div className="relative">
                      <AvatarCircle name={p.display_name} url={p.avatar_url} size="sm" />
                      <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-zinc-800 border border-zinc-700 text-[8px] font-black flex items-center justify-center">{idx + 1}</span>
                    </div>
                    <p className="text-[8px] font-bold mt-1 max-w-[52px] truncate">{p.display_name.split(" ")[0]}</p>
                    <p className="text-[8px] text-amber-300 font-extrabold">{p.score}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2 border-t border-white/5 flex items-center justify-between text-[9px] text-zinc-500">
          <span className="flex items-center gap-1"><Zap className="w-3 h-3 text-amber-400" /> Answers are final once locked</span>
          <span>{players.length} joined</span>
        </div>
      </div>
    </div>
  );
}
