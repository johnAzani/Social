import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { sweepGroupGames, type GroupGameRow } from "@/lib/group-games";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupGames();
  } catch {
    // best-effort
  }

  const db = await getDb();
  const game = await db.get<GroupGameRow>("SELECT * FROM group_games WHERE id = ?", id);
  if (!game) return NextResponse.json({ error: "Quiz not found" }, { status: 404 });

  const member = await db.get(
    "SELECT 1 as ok FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    game.conversation_id,
    user.id
  );
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (game.status !== "scheduled" && game.status !== "live") {
    return NextResponse.json({ error: "This quiz has already ended" }, { status: 409 });
  }

  const existing = await db.get(
    "SELECT joined_at FROM group_game_players WHERE game_id = ? AND user_id = ?",
    id,
    user.id
  );
  if (existing) return NextResponse.json({ ok: true, joined: true, already: true });

  await db.run(
    "INSERT INTO group_game_players (game_id, user_id, joined_at, score, answers, finished_at) VALUES (?, ?, ?, 0, '{}', 0)",
    id,
    user.id,
    Date.now()
  );
  return NextResponse.json({ ok: true, joined: true, already: false }, { status: 201 });
}
