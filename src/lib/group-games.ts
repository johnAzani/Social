import { getDb } from "./db";
import { createNotification } from "./auth";

export interface GameQuestion {
  q: string;
  options: string[];
  answer: number;
}

export interface GroupGameRow {
  id: string;
  conversation_id: string;
  created_by: string;
  title: string;
  mode: string; // 'live' | 'self_paced'
  questions: string;
  start_time: number;
  per_question_seconds: number;
  duration_seconds: number;
  reminder_minutes: number;
  status: string; // 'scheduled' | 'live' | 'ended' | 'cancelled'
  reminded_at: number;
  started_at: number;
  ended_at: number;
  winner_id: string;
  created_at: number;
}

export function parseQuestions(raw: string): GameQuestion[] {
  try {
    const arr = JSON.parse(raw || "[]");
    if (!Array.isArray(arr)) return [];
    return arr.map((q) => ({
      q: String(q?.q || ""),
      options: Array.isArray(q?.options) ? q.options.map((o: unknown) => String(o)) : [],
      answer: Number(q?.answer ?? -1),
    }));
  } catch {
    return [];
  }
}

export function liveQuestionIndex(game: GroupGameRow, now: number): number {
  const qCount = Math.max(1, parseQuestions(game.questions).length);
  if (!game.started_at) return 0;
  const per = Math.max(1, Number(game.per_question_seconds) || 15) * 1000;
  return Math.min(qCount - 1, Math.max(0, Math.floor((now - game.started_at) / per)));
}

export function questionRevealAt(game: GroupGameRow, questionIndex: number): number {
  const per = Math.max(1, Number(game.per_question_seconds) || 15) * 1000;
  const started = Number(game.started_at || game.start_time);
  return started + (questionIndex + 1) * per;
}

export function gameEndsAt(game: GroupGameRow): number {
  const qCount = Math.max(1, parseQuestions(game.questions).length);
  const started = Number(game.started_at || game.start_time);
  if (game.mode === "live") {
    return started + qCount * Math.max(1, Number(game.per_question_seconds) || 15) * 1000 + 5000;
  }
  return started + Math.max(60, Number(game.duration_seconds) || 600) * 1000;
}

/** Kahoot-style scoring for live mode: 100 base + up to 100 speed bonus. */
export function liveAnswerPoints(game: GroupGameRow, questionIndex: number, answeredAt: number): number {
  const per = Math.max(1, Number(game.per_question_seconds) || 15) * 1000;
  const started = Number(game.started_at || game.start_time);
  const elapsed = Math.max(0, answeredAt - started - questionIndex * per);
  const ratio = Math.min(1, elapsed / per);
  return 100 + Math.round(100 * (1 - ratio));
}

export async function finalizeGame(game: GroupGameRow & { conv_title?: string }, now = Date.now()): Promise<void> {
  const db = await getDb();
  const players = await db.all<{ user_id: string; score: number; finished_at: number }>(
    "SELECT user_id, score, finished_at FROM group_game_players WHERE game_id = ?",
    game.id
  );
  players.sort(
    (a, b) => b.score - a.score || (a.finished_at || Number.MAX_SAFE_INTEGER) - (b.finished_at || Number.MAX_SAFE_INTEGER)
  );
  const winner = players.find((p) => p.score > 0)?.user_id || "";
  await db.run("UPDATE group_games SET status = 'ended', ended_at = ?, winner_id = ? WHERE id = ? AND status = 'live'", now, winner, game.id);
  // Only the sweep that stamped this exact end time announces — avoids double-notification races
  const stamped = await db.get<{ ended_at: number }>("SELECT ended_at FROM group_games WHERE id = ?", game.id);
  if (!stamped || Number(stamped.ended_at) !== now) return;

  const members = await db.all<{ user_id: string }>("SELECT user_id FROM conversation_members WHERE conversation_id = ?", game.conversation_id);
  const winnerRow = winner
    ? await db.get<{ username: string; display_name: string }>("SELECT username, display_name FROM users WHERE id = ?", winner)
    : null;
  for (const m of members) {
    const myIdx = players.findIndex((p) => p.user_id === m.user_id);
    const my = myIdx >= 0 ? players[myIdx] : null;
    const placement = my ? ` You scored ${my.score} pts (#${myIdx + 1}).` : " You didn't join.";
    await createNotification({
      userId: m.user_id,
      type: "group_game_end",
      entityId: game.id,
      message: winnerRow
        ? `🏁 Quiz "${game.title}" ended — @${winnerRow.username} wins!${placement}`
        : `🏁 Quiz "${game.title}" ended — nobody scored.${placement}`,
    });
  }
}

/**
 * Advances due games: sends pre-start reminders, flips scheduled → live at start_time
 * and finalizes live games whose window elapsed. Idempotent; called from polling endpoints.
 */
export async function sweepGroupGames(): Promise<void> {
  const db = await getDb();
  const now = Date.now();

  // 1) Pre-game reminder (e.g. 10 minutes before start)
  const dueReminders = await db.all<GroupGameRow & { conv_title: string }>(
    `SELECT g.*, COALESCE(c.title, '') as conv_title
     FROM group_games g JOIN conversations c ON c.id = g.conversation_id
     WHERE g.status = 'scheduled' AND g.reminded_at = 0
       AND g.start_time <= ? + (g.reminder_minutes * 60000)`,
    now
  );
  for (const g of dueReminders) {
    const members = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ?",
      g.conversation_id
    );
    const mins = Math.max(0, Math.round((Number(g.start_time) - now) / 60000));
    const where = g.conv_title || "your group";
    for (const m of members) {
      await createNotification({
        userId: m.user_id,
        type: "group_game_reminder",
        entityId: g.id,
        message:
          mins <= 1
            ? `🧠 Quiz "${g.title}" is starting now in "${where}"! Open the group and tap Join.`
            : `🧠 Quiz "${g.title}" starts in ${mins} min in "${where}" — get ready!`,
      });
    }
    await db.run("UPDATE group_games SET reminded_at = ? WHERE id = ?", now, g.id);
  }

  // 2) Game start
  const dueStarts = await db.all<GroupGameRow & { conv_title: string }>(
    `SELECT g.*, COALESCE(c.title, '') as conv_title
     FROM group_games g JOIN conversations c ON c.id = g.conversation_id
     WHERE g.status = 'scheduled' AND g.started_at = 0 AND g.start_time <= ?`,
    now
  );
  for (const g of dueStarts) {
    await db.run(
      "UPDATE group_games SET status = 'live', started_at = ? WHERE id = ? AND status = 'scheduled' AND started_at = 0",
      now,
      g.id
    );
    const stamped = await db.get<{ started_at: number }>("SELECT started_at FROM group_games WHERE id = ?", g.id);
    if (!stamped || Number(stamped.started_at) !== now) continue;
    const members = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ?",
      g.conversation_id
    );
    const where = g.conv_title || "your group";
    for (const m of members) {
      await createNotification({
        userId: m.user_id,
        type: "group_game_start",
        entityId: g.id,
        message: `🏆 Quiz "${g.title}" is LIVE in "${where}" — open the group and tap Join!`,
      });
    }
  }

  // 3) Game end
  const liveGames = await db.all<GroupGameRow & { conv_title: string }>(
    `SELECT g.*, COALESCE(c.title, '') as conv_title
     FROM group_games g JOIN conversations c ON c.id = g.conversation_id
     WHERE g.status = 'live'`
  );
  for (const g of liveGames) {
    if (now >= gameEndsAt(g)) await finalizeGame(g, now);
  }
}
