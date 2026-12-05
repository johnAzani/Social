import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { sweepGroupGames, parseQuestions, type GroupGameRow } from "@/lib/group-games";

async function requireMembership(db: Awaited<ReturnType<typeof getDb>>, conversationId: string, userId: string) {
  return db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    conversationId,
    userId
  );
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const conversationId = url.searchParams.get("conversation_id") || "";
  if (!conversationId) return NextResponse.json({ error: "Missing conversation_id" }, { status: 400 });

  // Advance due games so banners/statuses are fresh
  try {
    await sweepGroupGames();
  } catch {
    // best-effort
  }

  const db = await getDb();
  const member = await requireMembership(db, conversationId, user.id);
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const games = await db.all<
    GroupGameRow & { player_count: number; creator_username: string; winner_username: string }
  >(
    `SELECT g.*,
            (SELECT COUNT(*) FROM group_game_players p WHERE p.game_id = g.id) as player_count,
            COALESCE((SELECT username FROM users WHERE id = g.created_by), '') as creator_username,
            COALESCE((SELECT username FROM users WHERE id = g.winner_id), '') as winner_username
     FROM group_games g
     WHERE g.conversation_id = ?
     ORDER BY CASE g.status WHEN 'live' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,
              CASE WHEN g.status = 'scheduled' THEN g.start_time ELSE -g.start_time END ASC,
              g.created_at DESC
     LIMIT 20`,
    conversationId
  );

  const myRows = games.length
    ? await db.all<{ game_id: string; score: number; joined_at: number }>(
        `SELECT game_id, score, joined_at FROM group_game_players WHERE user_id = ? AND game_id IN (${games.map(() => "?").join(",")})`,
        user.id,
        ...games.map((g) => g.id)
      )
    : [];
  const myMap = new Map(myRows.map((r) => [r.game_id, r]));

  const payload = games.map((g) => {
    const questions = parseQuestions(g.questions);
    const mine = myMap.get(g.id);
    return {
      id: g.id,
      conversation_id: g.conversation_id,
      created_by: g.created_by,
      creator_username: g.creator_username,
      title: g.title,
      mode: g.mode,
      status: g.status,
      start_time: Number(g.start_time),
      started_at: Number(g.started_at || 0),
      ended_at: Number(g.ended_at || 0),
      per_question_seconds: Number(g.per_question_seconds),
      duration_seconds: Number(g.duration_seconds),
      reminder_minutes: Number(g.reminder_minutes),
      questions_count: questions.length,
      player_count: Number(g.player_count || 0),
      winner_username: g.winner_username || "",
      my_joined: Boolean(mine),
      my_score: mine ? Number(mine.score) : 0,
    };
  });

  return NextResponse.json({ games: payload });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const conversationId = String(body.conversation_id || "");
  if (!conversationId) return NextResponse.json({ error: "Missing conversation_id" }, { status: 400 });

  const db = await getDb();
  const conv = await db.get<{ is_group: number; created_by: string; title: string }>(
    "SELECT COALESCE(is_group, 0) as is_group, COALESCE(created_by, '') as created_by, COALESCE(title, '') as title FROM conversations WHERE id = ?",
    conversationId
  );
  if (!conv || Number(conv.is_group) !== 1) {
    return NextResponse.json({ error: "Quizzes can only be scheduled in group chats" }, { status: 400 });
  }
  const member = await requireMembership(db, conversationId, user.id);
  const isGroupAdmin = Boolean(member && Number(member.is_admin) === 1) || conv.created_by === user.id;
  if (!isGroupAdmin) {
    return NextResponse.json({ error: "Only group admins can schedule quiz games" }, { status: 403 });
  }

  // --- Validate input ---
  const title = String(body.title || "").trim().slice(0, 80);
  if (title.length < 3) return NextResponse.json({ error: "Quiz title must be at least 3 characters" }, { status: 400 });

  const mode = String(body.mode || "live");
  if (mode !== "live" && mode !== "self_paced") {
    return NextResponse.json({ error: "Quiz mode must be 'live' or 'self_paced'" }, { status: 400 });
  }

  const now = Date.now();
  const startTime = Number(body.start_time);
  if (!Number.isFinite(startTime) || startTime < now - 30_000) {
    return NextResponse.json({ error: "Start time must be in the future" }, { status: 400 });
  }
  if (startTime > now + 90 * 24 * 60 * 60 * 1000) {
    return NextResponse.json({ error: "Start time cannot be more than 90 days away" }, { status: 400 });
  }

  const perQuestion = Math.min(60, Math.max(5, Number(body.per_question_seconds) || 15));
  const durationSeconds = Math.min(180 * 60, Math.max(60, Number(body.duration_seconds) || 600));
  const reminderMinutes = Math.min(24 * 60, Math.max(0, Number(body.reminder_minutes ?? 10)));

  const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  if (rawQuestions.length < 1 || rawQuestions.length > 15) {
    return NextResponse.json({ error: "A quiz needs between 1 and 15 questions" }, { status: 400 });
  }
  const questions: { q: string; options: string[]; answer: number }[] = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const raw = rawQuestions[i] || {};
    const q = String(raw.q || "").trim().slice(0, 300);
    if (q.length < 3) return NextResponse.json({ error: `Question ${i + 1} is too short` }, { status: 400 });
    const options = (Array.isArray(raw.options) ? raw.options : []).map((o: unknown) => String(o || "").trim().slice(0, 120));
    if (options.length !== 4 || options.some((o: string) => !o)) {
      return NextResponse.json({ error: `Question ${i + 1} needs exactly 4 non-empty options` }, { status: 400 });
    }
    if (new Set(options.map((o: string) => o.toLowerCase())).size !== 4) {
      return NextResponse.json({ error: `Question ${i + 1} options must be distinct` }, { status: 400 });
    }
    const answer = Number(raw.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer > 3) {
      return NextResponse.json({ error: `Question ${i + 1} must mark which option is correct` }, { status: 400 });
    }
    questions.push({ q, options, answer });
  }

  const id = newId("game");
  await db.run(
    `INSERT INTO group_games (id, conversation_id, created_by, title, mode, questions, start_time,
                              per_question_seconds, duration_seconds, reminder_minutes,
                              status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
    id,
    conversationId,
    user.id,
    title,
    mode,
    JSON.stringify(questions),
    Math.floor(startTime),
    perQuestion,
    durationSeconds,
    reminderMinutes,
    now
  );

  return NextResponse.json({ ok: true, id }, { status: 201 });
}
