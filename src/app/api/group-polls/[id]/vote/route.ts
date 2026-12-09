import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { sweepGroupPolls, parsePollOptions, type GroupPollRow } from "@/lib/group-polls";

type Ctx = { params: Promise<{ id: string }> };

// POST — cast or change your vote. Body: { option_indexes: number[] }.
// An empty array withdraws your vote. Single-choice polls accept exactly one.
export async function POST(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupPolls();
  } catch {
    // best-effort
  }

  const db = await getDb();
  const poll = await db.get<GroupPollRow>("SELECT * FROM group_polls WHERE id = ?", id);
  if (!poll) return NextResponse.json({ error: "Poll not found" }, { status: 404 });

  const member = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    poll.conversation_id,
    user.id
  );
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (poll.status !== "live") {
    return NextResponse.json(
      { error: poll.status === "scheduled" ? "This poll hasn't started yet" : "This poll is no longer accepting votes" },
      { status: 409 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { option_indexes?: unknown };
  const raw: unknown[] = Array.isArray(body?.option_indexes) ? body.option_indexes : [];
  const optionCount = parsePollOptions(poll.options).length;
  const picked: number[] = Array.from(
    new Set<number>(
      raw
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0 && n < optionCount)
    )
  );
  if (!Number(poll.allow_multiple) && picked.length > 1) {
    return NextResponse.json({ error: "This poll allows only one choice" }, { status: 400 });
  }

  const now = Date.now();
  await db.run("DELETE FROM group_poll_votes WHERE poll_id = ? AND user_id = ?", id, user.id);
  for (const idx of picked) {
    await db.run(
      "INSERT OR IGNORE INTO group_poll_votes (poll_id, user_id, option_index, voted_at) VALUES (?, ?, ?, ?)",
      id,
      user.id,
      idx,
      now
    );
  }

  return NextResponse.json({ ok: true, my_votes: picked });
}
