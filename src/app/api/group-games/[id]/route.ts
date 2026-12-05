import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import {
  sweepGroupGames,
  finalizeGame,
  parseQuestions,
  liveQuestionIndex,
  questionRevealAt,
  gameEndsAt,
  liveAnswerPoints,
  type GroupGameRow,
} from "@/lib/group-games";

type Ctx = { params: Promise<{ id: string }> };

async function loadGameWithContext(id: string) {
  const db = await getDb();
  const game = await db.get<GroupGameRow & { conv_title: string; conv_created_by: string }>(
    `SELECT g.*, COALESCE(c.title, '') as conv_title, COALESCE(c.created_by, '') as conv_created_by
     FROM group_games g JOIN conversations c ON c.id = g.conversation_id
     WHERE g.id = ?`,
    id
  );
  return { db, game };
}

async function canManage(db: Awaited<ReturnType<typeof getDb>>, game: GroupGameRow & { conv_created_by: string }, userId: string, userRole?: string) {
  if (game.created_by === userId || game.conv_created_by === userId || userRole === "admin") return true;
  const mem = await db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    game.conversation_id,
    userId
  );
  return Number(mem?.is_admin || 0) === 1;
}

async function isMember(db: Awaited<ReturnType<typeof getDb>>, conversationId: string, userId: string) {
  return Boolean(
    await db.get("SELECT 1 as ok FROM conversation_members WHERE conversation_id = ? AND user_id = ?", conversationId, userId)
  );
}

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupGames();
  } catch {
    // best-effort
  }

  const { db, game } = await loadGameWithContext(id);
  if (!game) return NextResponse.json({ error: "Quiz not found" }, { status: 404 });
  if (!(await isMember(db, game.conversation_id, user.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const now = Date.now();
  const questions = parseQuestions(game.questions);
  const ended = game.status === "ended" || game.status === "cancelled";

  const players = await db.all<{
    user_id: string;
    score: number;
    joined_at: number;
    finished_at: number;
    answers: string;
    username: string;
    display_name: string;
    avatar_url: string;
  }>(
    `SELECT p.user_id, p.score, p.joined_at, p.finished_at, p.answers,
            u.username, u.display_name, COALESCE(u.avatar_url, '') as avatar_url
     FROM group_game_players p JOIN users u ON u.id = p.user_id
     WHERE p.game_id = ?
     ORDER BY p.score DESC, CASE WHEN p.finished_at = 0 THEN 9223372036854775807 ELSE p.finished_at END ASC`,
    id
  );

  const myRow = players.find((p) => p.user_id === user.id) || null;
  let myAnswers: Record<string, { a: number; at: number }> = {};
  try {
    myAnswers = myRow ? JSON.parse(myRow.answers || "{}") : {};
  } catch {
    myAnswers = {};
  }

  // Reveal correct answers: fully when ended/cancelled, or per-question once its time window passed (live mode)
  const revealAll = ended;
  const publicQuestions = questions.map((q, i) => {
    const revealed = revealAll || (game.status === "live" && game.mode === "live" && now >= questionRevealAt(game, i));
    return {
      i,
      q: q.q,
      options: q.options,
      ...(revealed ? { answer: q.answer } : {}),
    };
  });

  // Per-question correctness for MY answers (so the UI can show right/wrong immediately, without leaking the key)
  const myResults: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(myAnswers)) {
    const q = questions[Number(key)];
    if (q) myResults[key] = Number(val.a) === q.answer;
  }

  const winnerRow = game.winner_id
    ? await db.get<{ username: string; display_name: string; avatar_url: string }>(
        "SELECT username, display_name, COALESCE(avatar_url, '') as avatar_url FROM users WHERE id = ?",
        game.winner_id
      )
    : null;

  const per = Math.max(1, Number(game.per_question_seconds) || 15);
  const payload = {
    game: {
      id: game.id,
      conversation_id: game.conversation_id,
      created_by: game.created_by,
      title: game.title,
      mode: game.mode,
      status: game.status,
      start_time: Number(game.start_time),
      started_at: Number(game.started_at || 0),
      ended_at: Number(game.ended_at || 0),
      per_question_seconds: per,
      duration_seconds: Number(game.duration_seconds),
      reminder_minutes: Number(game.reminder_minutes),
      total_questions: questions.length,
      game_end_at: gameEndsAt(game),
      current_question: game.status === "live" && game.mode === "live" ? liveQuestionIndex(game, now) : null,
      question_end_at:
        game.status === "live" && game.mode === "live"
          ? Number(game.started_at || 0) + (liveQuestionIndex(game, now) + 1) * per * 1000
          : null,
      questions: publicQuestions,
      winner: winnerRow ? { username: winnerRow.username, display_name: winnerRow.display_name, avatar_url: winnerRow.avatar_url } : null,
      can_manage: await canManage(db, game, user.id, user.role),
    },
    players: players.map((p) => {
      let answeredCount = 0;
      try {
        answeredCount = Object.keys(JSON.parse(p.answers || "{}")).length;
      } catch {
        answeredCount = 0;
      }
      return {
        user_id: p.user_id,
        username: p.username,
        display_name: p.display_name,
        avatar_url: p.avatar_url,
        score: Number(p.score),
        answered: answeredCount,
        joined_at: Number(p.joined_at),
        finished_at: Number(p.finished_at || 0),
      };
    }),
    me: {
      joined: Boolean(myRow),
      score: myRow ? Number(myRow.score) : 0,
      answers: Object.fromEntries(Object.entries(myAnswers).map(([k, v]) => [k, { a: v.a, correct: myResults[k] ?? false }])),
      finished_at: myRow ? Number(myRow.finished_at || 0) : 0,
    },
    server_now: now,
  };

  return NextResponse.json(payload);
}

export async function PATCH(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupGames();
  } catch {
    // best-effort
  }

  const { db, game } = await loadGameWithContext(id);
  if (!game) return NextResponse.json({ error: "Quiz not found" }, { status: 404 });
  if (!(await isMember(db, game.conversation_id, user.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const now = Date.now();

  if (action === "answer") {
    if (game.status !== "live") {
      return NextResponse.json({ error: "This quiz is not live right now" }, { status: 409 });
    }
    const questions = parseQuestions(game.questions);
    const qi = Number(body.questionIndex);
    const option = Number(body.option);
    if (!Number.isInteger(qi) || qi < 0 || qi >= questions.length) {
      return NextResponse.json({ error: "Invalid question index" }, { status: 400 });
    }
    if (!Number.isInteger(option) || option < 0 || option > 3) {
      return NextResponse.json({ error: "Invalid option" }, { status: 400 });
    }
    const q = questions[qi];
    const correct = option === q.answer;

    const player = await db.get<{ score: number; answers: string; joined_at: number; finished_at: number }>(
      "SELECT score, answers, joined_at, finished_at FROM group_game_players WHERE game_id = ? AND user_id = ?",
      id,
      user.id
    );
    if (!player) {
      return NextResponse.json({ error: "Join the quiz before answering" }, { status: 409 });
    }
    let answers: Record<string, { a: number; at: number }> = {};
    try {
      answers = JSON.parse(player.answers || "{}");
    } catch {
      answers = {};
    }
    const key = String(qi);
    if (answers[key]) {
      return NextResponse.json({ error: "You already answered this question" }, { status: 409 });
    }

    let points = 0;
    if (game.mode === "live") {
      const current = liveQuestionIndex(game, now);
      if (qi !== current) {
        return NextResponse.json({ error: "That question is not open right now" }, { status: 409 });
      }
      const per = Math.max(1, Number(game.per_question_seconds) || 15) * 1000;
      const windowEnd = Number(game.started_at || 0) + (qi + 1) * per;
      if (now >= windowEnd) {
        return NextResponse.json({ error: "Time is up for this question" }, { status: 409 });
      }
      points = correct ? liveAnswerPoints(game, qi, now) : 0;
    } else {
      points = correct ? 100 : 0;
    }

    answers[key] = { a: option, at: now };
    const newScore = Number(player.score) + points;
    const answeredAll = Object.keys(answers).length >= questions.length;
    const finishedAt = answeredAll ? now : Number(player.finished_at || 0);
    await db.run(
      "UPDATE group_game_players SET answers = ?, score = ?, finished_at = ? WHERE game_id = ? AND user_id = ?",
      JSON.stringify(answers),
      newScore,
      finishedAt,
      id,
      user.id
    );
    return NextResponse.json({ ok: true, correct, points, score: newScore, answered: Object.keys(answers).length, finished: answeredAll });
  }

  if (action === "cancel") {
    if (!(await canManage(db, game, user.id, user.role))) {
      return NextResponse.json({ error: "Only the quiz creator or a group admin can cancel it" }, { status: 403 });
    }
    if (game.status !== "scheduled") {
      return NextResponse.json({ error: "Only a scheduled quiz can be cancelled" }, { status: 409 });
    }
    await db.run("UPDATE group_games SET status = 'cancelled', ended_at = ? WHERE id = ?", now, id);
    const members = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ?",
      game.conversation_id
    );
    try {
      const { createNotification } = await import("@/lib/auth");
      for (const m of members) {
        await createNotification({
          userId: m.user_id,
          type: "group_game_cancelled",
          entityId: id,
          message: `🚫 Quiz "${game.title}" in "${game.conv_title || "your group"}" was cancelled`,
        });
      }
    } catch {
      // best-effort
    }
    await logAudit(user.id, "group_game.cancelled", "group_game", id);
    return NextResponse.json({ ok: true });
  }

  if (action === "end") {
    if (!(await canManage(db, game, user.id, user.role))) {
      return NextResponse.json({ error: "Only the quiz creator or a group admin can end it" }, { status: 403 });
    }
    if (game.status !== "live") {
      return NextResponse.json({ error: "Only a live quiz can be ended" }, { status: 409 });
    }
    await finalizeGame(game, now);
    await logAudit(user.id, "group_game.ended_early", "group_game", id);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
