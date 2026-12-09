import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { sweepGroupPolls, parsePollOptions, pollTally, type GroupPollRow } from "@/lib/group-polls";

type Ctx = { params: Promise<{ id: string }> };

async function loadPoll(id: string) {
  const db = await getDb();
  const poll = await db.get<GroupPollRow & { creator_username: string }>(
    `SELECT p.*, COALESCE((SELECT username FROM users WHERE id = p.created_by), '') as creator_username
     FROM group_polls p WHERE p.id = ?`,
    id
  );
  return { db, poll };
}

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupPolls();
  } catch {
    // best-effort
  }

  const { db, poll } = await loadPoll(id);
  if (!poll) return NextResponse.json({ error: "Poll not found" }, { status: 404 });

  const member = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    poll.conversation_id,
    user.id
  );
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const options = parsePollOptions(poll.options);
  const { counts, voter_count } = await pollTally(db, poll.id, options.length);
  const mine = await db.all<{ option_index: number }>(
    "SELECT option_index FROM group_poll_votes WHERE poll_id = ? AND user_id = ? ORDER BY option_index ASC",
    poll.id,
    user.id
  );

  return NextResponse.json({
    poll: {
      id: poll.id,
      conversation_id: poll.conversation_id,
      created_by: poll.created_by,
      creator_username: poll.creator_username,
      title: poll.title,
      options,
      allow_multiple: Number(poll.allow_multiple || 0),
      status: poll.status,
      start_time: Number(poll.start_time),
      end_time: Number(poll.end_time || 0),
      created_at: Number(poll.created_at),
      counts,
      voter_count,
      my_votes: mine.map((r) => Number(r.option_index)),
    },
  });
}

// PATCH — admin lifecycle actions: start_now | close | cancel
export async function PATCH(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const { db, poll } = await loadPoll(id);
  if (!poll) return NextResponse.json({ error: "Poll not found" }, { status: 404 });

  const member = await db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    poll.conversation_id,
    user.id
  );
  const conv = await db.get<{ created_by: string }>(
    "SELECT COALESCE(created_by, '') as created_by FROM conversations WHERE id = ?",
    poll.conversation_id
  );
  const isGroupAdmin = Boolean(member && Number(member.is_admin) === 1) || conv?.created_by === user.id;
  if (!isGroupAdmin) {
    return NextResponse.json({ error: "Only group admins can manage polls" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "");
  const now = Date.now();

  if (action === "start_now") {
    if (poll.status !== "scheduled") return NextResponse.json({ error: "Only scheduled polls can be started" }, { status: 400 });
    await db.run("UPDATE group_polls SET status = 'live', start_time = ?, announced_at = ? WHERE id = ?", now, now, id);
    return NextResponse.json({ ok: true, status: "live" });
  }

  if (action === "close") {
    if (poll.status !== "live") return NextResponse.json({ error: "Only live polls can be closed" }, { status: 400 });
    await db.run("UPDATE group_polls SET status = 'closed', end_time = ? WHERE id = ?", now, id);
    return NextResponse.json({ ok: true, status: "closed" });
  }

  if (action === "cancel") {
    if (poll.status === "closed" || poll.status === "cancelled") {
      return NextResponse.json({ error: "This poll is already finished" }, { status: 400 });
    }
    await db.run("UPDATE group_polls SET status = 'cancelled' WHERE id = ?", id);
    return NextResponse.json({ ok: true, status: "cancelled" });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
